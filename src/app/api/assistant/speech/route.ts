import { apiError, apiJson, requireMutationActor } from "@/lib/serverApi";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { googleTtsBody, speechPlainText } from "@/lib/aiAssistantSpeech.mjs";
import { serverSupabase } from "@/lib/serverSupabase";

export const maxDuration = 30;

/** Đọc một câu trả lời của trợ lý thành tiếng (MP3, base64). Tắt khi chưa có GOOGLE_TTS_API_KEY. */
export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!await userCanUseAiAssistant(actor)) return apiError("forbidden", 403);

  const apiKey = process.env.GOOGLE_TTS_API_KEY;
  if (!apiKey) return apiJson({ ok: false, code: "not_configured", text: "Chưa bật đọc thành tiếng." }, 503);

  const body = await request.json().catch(() => null) as { text?: unknown } | null;
  const text = speechPlainText(body?.text);
  if (!text) return apiError("invalid_request", 400);

  let audio: string | null = null;
  try {
    const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(googleTtsBody(text, process.env.GOOGLE_TTS_VOICE)),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (response.ok) {
      const data = await response.json() as { audioContent?: unknown };
      if (typeof data.audioContent === "string" && data.audioContent) audio = data.audioContent;
    } else {
      console.error("[ai-speech] google tts error", { status: response.status });
    }
  } catch {
    console.error("[ai-speech] google tts unreachable");
  }

  // Ghi số ký tự để Admin theo dõi chi phí đọc (Google tính theo ký tự).
  await serverSupabase.from("audit_logs").insert({
    actor_id: actor.id,
    module: "ai_assistant",
    entity_type: "speech",
    action: audio ? "speak" : "error:upstream",
    new_data: { chars: text.length },
  }).then(({ error }) => {
    if (error) console.error("[ai-speech] audit insert failed", { code: error.code });
  });

  if (!audio) return apiJson({ ok: false, code: "upstream_error", text: "Chưa đọc được, thử lại sau." }, 502);
  return apiJson({ ok: true, audio });
}
