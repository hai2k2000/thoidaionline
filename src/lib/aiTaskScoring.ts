import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { serverSupabase } from "@/lib/serverSupabase";
import { loadTaskContextForAi } from "@/lib/aiAssistantTools";
import { parseTaskRequirements } from "@/lib/taskRequirements";
import { normalizeScoreSuggestion, type AiScoreSuggestion } from "@/lib/aiTaskScoringPolicy.mjs";

const MODEL = process.env.AI_ASSISTANT_MODEL || "claude-opus-5-5";
let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

const SYSTEM = `Bạn hỗ trợ lãnh đạo Tạp chí Thời Đại chấm điểm hoàn thành công việc. Bạn chỉ GỢI Ý; người duyệt sẽ xem và tự bấm lưu.
Cơ cấu điểm:
1. Mức độ đáp ứng yêu cầu (60 điểm): xét từng yêu cầu đã đạt hay chưa, dựa trên báo cáo tiến độ, bình luận, tệp/kết quả được nhắc tới. Thiếu bằng chứng thì coi là CHƯA đạt và ghi rõ "chưa thấy bằng chứng".
2. Thái độ chuyên nghiệp và năng lực phối hợp (5/10/15/20): báo cáo đều đặn, phản hồi, phối hợp với người liên quan.
3. Tinh thần chủ động, tiên phong và trách nhiệm (5/10/15/20): hoàn thành đúng/trước hạn, chủ động báo vướng mắc; xin gia hạn nhiều lần hay trễ hạn thì trừ.
Chỉ dựa vào dữ liệu được cung cấp, không bịa. Lý do mỗi yêu cầu một câu ngắn. Nhận xét 2–4 câu, lịch sự, cụ thể, viết cho người thực hiện đọc. Tiếng Việt.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["requirements", "requirementScore", "collaborationScore", "initiativeScore", "note", "basis", "confidence"],
  properties: {
    requirements: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "achieved", "reason"],
        properties: { index: { type: "integer" }, achieved: { type: "boolean" }, reason: { type: "string" } },
      },
    },
    requirementScore: { type: "number", description: "0-60; chỉ dùng khi công việc không có danh sách yêu cầu." },
    collaborationScore: { type: "integer", enum: [5, 10, 15, 20] },
    initiativeScore: { type: "integer", enum: [5, 10, 15, 20] },
    note: { type: "string" },
    basis: { type: "string", description: "Tóm tắt bằng chứng đã dựa vào, 1-2 câu." },
    confidence: { type: "string", enum: ["cao", "trung_binh", "thap"] },
  },
} as const;

export type ScoreSuggestionResult =
  | { ok: true; suggestion: AiScoreSuggestion }
  | { ok: false; code: "not_configured" | "not_found" | "refused" | "upstream_error" };

export async function suggestCompletionScore(taskId: string, actorId: string): Promise<ScoreSuggestionResult> {
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, code: "not_configured" };
  const [context, criteria] = await Promise.all([
    loadTaskContextForAi(taskId),
    serverSupabase.from("tasks").select("evaluation_criteria").eq("id", taskId).maybeSingle(),
  ]);
  if (!context || criteria.error || !criteria.data) return { ok: false, code: "not_found" };
  const requirements = parseTaskRequirements((criteria.data as { evaluation_criteria: string | null }).evaluation_criteria);
  const prompt = [
    "Dữ liệu công việc (JSON):",
    context,
    "",
    requirements.length
      ? `Danh sách yêu cầu cần chấm (index bắt đầu từ 0):\n${requirements.map((item, index) => `${index}. ${item}`).join("\n")}`
      : "Công việc không có danh sách yêu cầu chi tiết: trả requirements rỗng và tự đề xuất requirementScore 0-60.",
  ].join("\n");
  try {
    const response = await anthropic().beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    });
    if (response.stop_reason === "refusal") return { ok: false, code: "refused" };
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    const suggestion = normalizeScoreSuggestion(JSON.parse(text), requirements.length);
    await serverSupabase.from("audit_logs").insert({
      actor_id: actorId,
      module: "ai_assistant",
      entity_type: "tasks",
      entity_id: taskId,
      action: "score_suggestion",
      new_data: { requirementScore: suggestion.requirementScore, collaborationScore: suggestion.collaborationScore, initiativeScore: suggestion.initiativeScore, confidence: suggestion.confidence },
    });
    return { ok: true, suggestion };
  } catch {
    return { ok: false, code: "upstream_error" };
  }
}
