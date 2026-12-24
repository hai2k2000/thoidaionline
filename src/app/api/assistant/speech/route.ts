import { apiError, apiJson, requireMutationActor } from "@/lib/serverApi";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { addToMonthCost, alertBudgetIfOver, loadAiSettings, monthCostUsd, vietnamDayStart } from "@/lib/aiAssistantLimits";
import { AI_ASSISTANT_ROLES, blockedByBudget } from "@/lib/aiAssistantPolicy.mjs";
import { ttsCostUsd, validateSpeechText, voiceConfig } from "@/lib/aiVoice.mjs";
import { serverSupabase } from "@/lib/serverSupabase";

export const maxDuration = 30;

/**
 * Đọc một đoạn trả lời của Trợ lý AI thành giọng (Google Chirp 3 HD), trả về MP3.
 * Khoá GOOGLE_TTS_API_KEY chỉ nằm trên máy chủ; mỗi lần đọc ghi audit_logs (entity_type "speech") để tính chi phí.
 */
export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!await userCanUseAiAssistant(actor)) return apiError("forbidden", 403);
  const config = voiceConfig(process.env);
  if (!config.enabled) return apiJson({ ok: false, code: "not_configured", text: "Chưa bật giọng đọc trên máy chủ." }, 503);

  const body = await request.json().catch(() => null) as { text?: unknown } | null;
  const text = validateSpeechText(body?.text);
  if (!text) return apiError("invalid_request", 400);

  const [settings, monthCost, today] = await Promise.all([
    loadAiSettings(),
    monthCostUsd(),
    serverSupabase.from("audit_logs").select("new_data").eq("module", "ai_assistant").eq("entity_type", "speech")
      .eq("actor_id", actor.id).gte("created_at", vietnamDayStart()).limit(5000),
  ]);
  if (blockedByBudget(settings, monthCost, AI_ASSISTANT_ROLES.includes(actor.role_code))) {
    return apiJson({ ok: false, code: "budget_exceeded", text: "Đã dùng hết ngân sách AI tháng này." }, 429);
  }
  const usedToday = ((today.data ?? []) as { new_data: { chars?: number } | null }[]).reduce((sum, row) => sum + (Number(row.new_data?.chars) || 0), 0);
  if (usedToday + text.length > config.dailyChars) {
    return apiJson({ ok: false, code: "rate_limited", text: "Hôm nay đã đọc hết hạn mức giọng nói, trợ lý chỉ trả lời bằng chữ." }, 429);
  }

  let audio: Buffer;
  try {
    const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GOOGLE_TTS_API_KEY ?? "" },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: "vi-VN", name: config.voice },
        audioConfig: { audioEncoding: "MP3", speakingRate: config.speakingRate },
      }),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error("[ai-speech] google tts failed", { status: response.status });
      return apiJson({ ok: false, code: "upstream_error", text: "Không đọc được giọng lúc này." }, 502);
    }
    const data = await response.json() as { audioContent?: string };
    if (!data.audioContent) throw new Error("empty");
    audio = Buffer.from(data.audioContent, "base64");
  } catch {
    return apiJson({ ok: false, code: "upstream_error", text: "Không đọc được giọng lúc này." }, 502);
  }

  const cost = ttsCostUsd(text.length);
  void serverSupabase.from("audit_logs").insert({
    actor_id: actor.id, module: "ai_assistant", entity_type: "speech", action: "speak",
    new_data: { chars: text.length, voice: config.voice, cost_usd: cost },
  }).then(({ error }) => { if (error) console.error("[ai-speech] audit insert failed", { code: error.code }); });
  addToMonthCost(cost);
  void monthCostUsd().then(alertBudgetIfOver).catch(() => undefined);

  return new Response(new Uint8Array(audio), { headers: { "content-type": "audio/mpeg", "cache-control": "no-store", "content-length": String(audio.length) } });
}
