import { loadAssistantAddress } from "@/lib/aiAssistantAddress";
import { apiError, apiJson, requireMutationActor } from "@/lib/serverApi";
import { newAssistantMeter, runAssistant, type AssistantReply, type AssistantStreamEvent } from "@/lib/aiAssistantAgent";
import { parsePageContext } from "@/lib/aiAssistantPage.mjs";
import { addToMonthCost, alertBudgetIfOver, checkAiLimits, loadAiSettings, monthCostUsd } from "@/lib/aiAssistantLimits";
import { AI_FILE_KIND_LABELS, fileAllowed, normalizeHistory } from "@/lib/aiAssistantPolicy.mjs";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { serverSupabase } from "@/lib/serverSupabase";
import { parseAttachment } from "@/lib/aiAssistantAttachment";
import { getSessionUser } from "@/lib/serverSession";
import { voiceConfig } from "@/lib/aiVoice.mjs";

export const maxDuration = 120;

/** Cách gọi người dùng cho ô trợ lý ở góc màn hình. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError("unauthenticated", 401);
  if (!await userCanUseAiAssistant(user)) return apiError("forbidden", 403);
  const [address, settings] = await Promise.all([loadAssistantAddress(user.id, user.full_name), loadAiSettings()]);
  return apiJson({ address, allowedFileTypes: settings.allowed_file_types, voice: voiceConfig(process.env).enabled });
}

export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!await userCanUseAiAssistant(actor)) return apiError("forbidden", 403);

  const body = await request.json().catch(() => null) as { messages?: unknown; attachment?: unknown; page?: unknown; stream?: unknown; voice?: unknown } | null;
  const history = normalizeHistory(body?.messages);
  if (!history) return apiError("invalid_request", 400);
  const attachment = parseAttachment(body?.attachment);
  if (attachment === "invalid") {
    return apiJson({ ok: false, code: "invalid_attachment", text: "Tệp đính kèm cần là PDF, Word (.docx), Excel (.xlsx), ảnh hoặc văn bản, tối đa 8 MB." }, 400);
  }
  if (attachment) {
    // Mặc định trợ lý chỉ chat: chỉ đọc loại tệp Admin đã bật trong Cài đặt AI.
    const allowed = (await loadAiSettings()).allowed_file_types;
    if (!fileAllowed(attachment.mediaType, allowed)) {
      const text = allowed.length
        ? `Trợ lý chỉ được đọc tệp ${allowed.map((kind) => AI_FILE_KIND_LABELS[kind]).join(", ")}. Loại tệp này cần Admin bật trong Cài đặt AI.`
        : "Trợ lý AI hiện chỉ trò chuyện, chưa được đọc tệp. Admin có thể bật đọc Word, Excel, ảnh hoặc PDF trong Cài đặt AI.";
      return apiJson({ ok: false, code: "file_not_allowed", text }, 403);
    }
  }
  const limit = await checkAiLimits(actor);
  if (!limit.ok) return apiJson({ ok: false, code: limit.code, text: limit.text }, 429);

  const meter = newAssistantMeter();
  const page = parsePageContext(body?.page);
  const address = await loadAssistantAddress(actor.id, actor.full_name);
  const run = (onEvent?: (event: AssistantStreamEvent) => void) => runAssistant({
    actor: {
      id: actor.id,
      departmentId: actor.department_id,
      roleCode: actor.role_code,
      roleLevel: actor.role_level,
      permissions: actor.permissions,
      rbacPermissions: actor.rbacPermissions,
    },
    actorName: actor.full_name,
    address,
    history,
    attachment,
    page,
    voice: body?.voice === true && voiceConfig(process.env).enabled,
    onEvent,
  }, meter);

  const finish = async (reply: AssistantReply) => {
    const question = history[history.length - 1]?.text ?? "";
    await serverSupabase.from("audit_logs").insert({
      actor_id: actor.id,
      module: "ai_assistant",
      entity_type: "chat",
      action: reply.ok ? "answer" : `error:${reply.code}`,
      new_data: {
        question_length: question.length,
        attachment: attachment ? attachment.mediaType : null,
        tools: reply.ok ? reply.toolsUsed : [],
        drafts: reply.ok ? reply.drafts.length : 0,
        model: meter.model,
        calls: meter.calls,
        input_tokens: meter.inputTokens,
        output_tokens: meter.outputTokens,
        cache_read_tokens: meter.cacheReadTokens,
        cache_write_tokens: meter.cacheWriteTokens,
        cost_usd: meter.costUsd,
      },
    }).then(({ error }) => {
      if (error) console.error("[ai-assistant] audit insert failed", { code: error.code });
    });

    if (meter.costUsd > 0) {
      addToMonthCost(meter.costUsd);
      void monthCostUsd().then(alertBudgetIfOver).catch(() => undefined);
    }
  };

  if (body?.stream !== true) {
    const reply = await run();
    await finish(reply);
    return apiJson(reply, reply.ok ? 200 : reply.code === "not_configured" ? 503 : 502);
  }

  // Trả lời theo luồng: mỗi dòng một sự kiện JSON (status, text, reset), dòng cuối là {type:"done", reply}.
  const encoder = new TextEncoder();
  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (value: unknown) => { try { controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`)); } catch { /* client closed */ } };
      write({ type: "status", text: "Đang đọc câu hỏi…" });
      let reply: AssistantReply;
      try {
        reply = await run(write);
      } catch {
        reply = { ok: false, code: "upstream_error", text: "Trợ lý AI tạm thời không phản hồi, thử lại sau." };
      }
      write({ type: "done", reply });
      try { controller.close(); } catch { /* already closed */ }
      await finish(reply);
    },
  });
  return new Response(body$, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
