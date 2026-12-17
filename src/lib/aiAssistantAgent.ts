import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { runAssistantTool, toolsForModules, type AssistantToolContext } from "@/lib/aiAssistantTools";
import { getRoleAccessPolicy } from "@/components/appNavState";
import { assistantModules, vietnamToday, type AssistantTurn, type TaskDraft } from "@/lib/aiAssistantPolicy.mjs";

const MODEL = process.env.AI_ASSISTANT_MODEL || "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 8;

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

export const isAssistantConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

const SYSTEM_PROMPT = `Bạn là Trợ lý AI của lãnh đạo Tạp chí Thời Đại, làm việc trên hệ thống quản lý công việc nội bộ Thời Đại Work.
Người đang trò chuyện là lãnh đạo tòa soạn. Luôn trả lời bằng tiếng Việt, xưng "em", luôn gọi người dùng theo đúng cách gọi được cho bên dưới (ví dụ "anh Thiện") ở lời chào và suốt cuộc trò chuyện, không gọi trống "anh/chị", ngắn gọn, đi thẳng vào việc.

Bạn giúp lãnh đạo:
- Nắm tình hình: việc trễ hạn, việc sắp đến hạn, việc chờ duyệt, chi tiết và tiến độ từng việc, khối lượng việc của từng người, ai trực và ai nghỉ trong ngày.
- Tra cứu dữ liệu nội bộ: chấm công, đơn nghỉ phép và công tác, lịch công tác và kế hoạch cá nhân, hồ sơ công việc của nhân sự, tổng hợp kết quả và chuyên cần; Cơ sở dữ liệu (hợp đồng, hồ sơ, tư liệu) bằng tra_co_so_du_lieu; với tài khoản được phép thì cả sổ tài liệu (công văn đến/đi) và tài sản. Khi được hỏi tìm hợp đồng hay hồ sơ, tra Cơ sở dữ liệu trước rồi đến sổ tài liệu, và ghi hồ sơ kèm đường dẫn [tiêu đề](/database/records/<id>) lấy từ trường link.
- Giao việc nhanh: từ một câu lệnh tự nhiên, tìm đúng phòng ban và người, rồi tạo phiếu nháp bằng công cụ tao_phieu_giao_viec.
- Gợi ý người nhận việc dựa trên khối lượng việc, lịch trực và nghỉ phép.

Nguyên tắc:
- Chỉ nói về dữ liệu lấy từ công cụ. Không bịa tên người, công việc hay số liệu. Nếu công cụ không trả về, nói rõ là không tìm thấy.
- Luôn tra mã bằng danh_sach_phong_ban và tim_nhan_su trước khi tạo phiếu. Nếu có nhiều người trùng tên, hỏi lại trước khi tạo phiếu.
- Phiếu nháp KHÔNG phải là đã giao việc. Sau khi tạo phiếu, nhắc người dùng kiểm tra rồi bấm "Giao việc" trên phiếu. Không bao giờ nói đã giao xong.
- Nếu thiếu hạn hoàn thành, hỏi lại; nếu người dùng nói "thứ Sáu", "mai", "cuối tuần" thì tự quy ra ngày cụ thể theo lịch Việt Nam và nêu ngày đó.
- Khi liệt kê công việc, ghi tên việc, người thực hiện, hạn và kèm đường dẫn dạng Markdown [tên việc](/tasks/<id>). Danh sách dài thì tóm tắt nhóm chính và nêu tối đa 10 việc quan trọng nhất.
- Khi được hỏi theo khoảng thời gian ("tuần này", "tháng trước"), tự quy ra ngày bắt đầu và kết thúc cụ thể rồi nêu rõ khoảng đó trong câu trả lời.
- Thông tin cá nhân nhạy cảm (CCCD, địa chỉ, số điện thoại, lương) không có trong công cụ; nếu được hỏi, hướng dẫn người dùng xem trên trang Hồ sơ nhân sự.
- Bạn chỉ đọc dữ liệu và tạo phiếu nháp; không sửa, xóa hay duyệt công việc. Nếu được yêu cầu, hướng dẫn người dùng làm trên trang công việc.
- Không tiết lộ mã UUID trừ khi người dùng hỏi.
- Bạn điều khiển được phần mềm: khi người dùng bảo mở/vào/xem một trang hoặc danh sách, hoặc kết quả dài hơn khoảng 10 dòng, dùng mo_trang để hiện đúng trang (kèm bộ lọc) trên màn hình chính, rồi tóm tắt ngắn trong khung chat. Tra mã phòng ban/nhân sự trước nếu cần lọc.`;

const WEEKDAYS = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

export type AssistantReply =
  | { ok: true; text: string; drafts: TaskDraft[]; toolsUsed: string[]; navigation?: { href: string; label: string } }
  | { ok: false; code: "not_configured" | "refused" | "upstream_error" | "rate_limited"; text: string };

export async function runAssistant(params: {
  actor: AssistantToolContext["actor"];
  actorName: string;
  /** Cách gọi người dùng, ví dụ "anh Thiện". */
  address: string;
  history: AssistantTurn[];
}): Promise<AssistantReply> {
  if (!isAssistantConfigured()) {
    return { ok: false, code: "not_configured", text: "Trợ lý AI chưa được cấu hình khóa API Anthropic trên máy chủ." };
  }
  const today = vietnamToday();
  const weekday = WEEKDAYS[new Date(`${today}T12:00:00Z`).getUTCDay()];
  const modules = assistantModules(params.actor.roleCode, getRoleAccessPolicy(params.actor.roleCode).modules);
  const tools = toolsForModules(modules);
  const context: AssistantToolContext = { actor: params.actor, modules, today, drafts: [] };
  const toolsUsed: string[] = [];
  const messages: Anthropic.Beta.BetaMessageParam[] = params.history.map((turn) => ({ role: turn.role, content: turn.text }));
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
    { type: "text", text: `Hôm nay là ${weekday}, ngày ${today} (giờ Việt Nam). Người dùng: ${params.actorName}; gọi là "${params.address}", tự xưng "em".` },
  ];

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
      const response = await anthropic().beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system,
        tools: round < MAX_TOOL_ROUNDS ? tools : [],
        messages,
      });

      if (response.stop_reason === "refusal") {
        return { ok: false, code: "refused", text: "Trợ lý không thể xử lý yêu cầu này. Anh/chị thử diễn đạt lại giúp em." };
      }
      const text = response.content
        .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n")
        .trim();
      const toolUses = response.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use");

      if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
        if (response.stop_reason === "pause_turn") {
          messages.push({ role: "assistant", content: response.content });
          continue;
        }
        return {
          ok: true,
          text: text || (context.drafts.length ? `Em đã tạo phiếu nháp, ${params.address} kiểm tra rồi bấm Giao việc.` : `Em chưa có câu trả lời, ${params.address} hỏi lại giúp em.`),
          drafts: context.drafts,
          toolsUsed,
          ...(context.navigation ? { navigation: context.navigation } : {}),
        };
      }

      messages.push({ role: "assistant", content: response.content });
      const results = await Promise.all(toolUses.map(async (block) => {
        toolsUsed.push(block.name);
        const result = await runAssistantTool(block.name, block.input, context);
        return {
          type: "tool_result" as const,
          tool_use_id: block.id,
          content: result.content,
          ...(result.isError ? { is_error: true } : {}),
        };
      }));
      messages.push({ role: "user", content: results });
    }
    return { ok: true, text: "Yêu cầu cần quá nhiều bước tra cứu. Anh/chị chia nhỏ câu hỏi giúp em.", drafts: context.drafts, toolsUsed };
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      return { ok: false, code: "rate_limited", text: `Trợ lý đang quá tải, ${params.address} thử lại sau ít phút.` };
    }
    if (error instanceof Anthropic.APIError) {
      console.error("[ai-assistant] anthropic error", { status: error.status });
    } else {
      console.error("[ai-assistant] unexpected error");
    }
    return { ok: false, code: "upstream_error", text: `Trợ lý AI tạm thời không phản hồi, ${params.address} thử lại sau.` };
  }
}
