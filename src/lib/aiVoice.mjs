// Trợ lý AI trả lời bằng giọng (Google Chirp 3 HD). Phần thuần: làm sạch chữ, chia câu, cấu hình, chi phí.

export const DEFAULT_TTS_VOICE = "vi-VN-Chirp3-HD-Aoede";
/** Giá Chirp 3 HD: 30 USD / 1 triệu ký tự (chưa trừ 1 triệu ký tự miễn phí mỗi tháng, nên ước tính dư). */
export const TTS_USD_PER_CHAR = 30 / 1_000_000;
export const TTS_MAX_CHARS_PER_REQUEST = 600;
export const DEFAULT_TTS_DAILY_CHARS = 30_000;

/** Bật khi máy chủ có khoá GOOGLE_TTS_API_KEY; AI_TTS_ENABLED=0 để tắt hẳn. */
export function voiceConfig(env = {}) {
  const key = String(env.GOOGLE_TTS_API_KEY ?? "").trim();
  const name = String(env.AI_TTS_VOICE ?? "").trim();
  const daily = Number.parseInt(String(env.AI_TTS_DAILY_CHARS ?? ""), 10);
  const rate = Number.parseFloat(String(env.AI_TTS_SPEAKING_RATE ?? ""));
  return {
    enabled: key.length > 0 && env.AI_TTS_ENABLED !== "0",
    voice: /^vi-VN-[A-Za-z0-9-]{3,60}$/.test(name) ? name : DEFAULT_TTS_VOICE,
    dailyChars: Number.isFinite(daily) && daily > 0 ? daily : DEFAULT_TTS_DAILY_CHARS,
    speakingRate: Number.isFinite(rate) && rate >= 0.5 && rate <= 2 ? rate : 1.05,
  };
}

/** Bỏ markdown, đường link, mã, bảng để đọc thành lời tự nhiên. */
export function speakableText(markdown) {
  let text = String(markdown ?? "");
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/https?:\/\/\S+/g, " ");
  text = text.split("\n").filter((line) => !/^\s*\|.*\|\s*$/.test(line) && !/^\s*[-:|\s]{3,}\s*$/.test(line)).join("\n");
  text = text.replace(/^\s{0,3}#{1,6}\s*(.*)$/gm, (_, title) => title.trim() && !/[.!?…:;]$/.test(title.trim()) ? `${title.trim()}.` : title);
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*(?:[-*+•]|\d+[.)])\s+(.*)$/gm, (_, item) => /[.!?…:;]$/.test(item.trim()) ? item : `${item}.`);
  text = text.replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, "$2");
  text = text.replace(/[*_#>|~]/g, " ");
  text = text.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").replace(/\s+([.,!?…:;])/g, "$1").replace(/([.!?…])\.+/g, "$1").trim();
  return text;
}

/** Chia thành đoạn ngắn theo câu để đọc nối tiếp: câu đầu phát ngay, không chờ cả bài. */
export function speechChunks(text, max = 240) {
  const clean = String(text ?? "").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]+["”')\]]*\s*|[^.!?…]+$/g) ?? [clean];
  const chunks = [];
  let current = "";
  const push = () => { if (current.trim()) chunks.push(current.trim()); current = ""; };
  for (const raw of sentences) {
    let sentence = raw.trim();
    while (sentence.length > max) {
      const cut = sentence.lastIndexOf(" ", max);
      const at = cut > max / 2 ? cut : max;
      push();
      chunks.push(sentence.slice(0, at).trim());
      sentence = sentence.slice(at).trim();
    }
    // Đoạn đầu ngắn để bắt đầu đọc sớm; các đoạn sau gom lại cho ít lượt gọi.
    const limit = chunks.length === 0 ? Math.min(max, 140) : max;
    if (current && `${current} ${sentence}`.length > limit) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

/** Kiểm chữ gửi lên máy chủ đọc. */
export function validateSpeechText(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || text.length > TTS_MAX_CHARS_PER_REQUEST) return null;
  return text;
}

export const ttsCostUsd = (chars) => Math.round(Math.max(0, Number(chars) || 0) * TTS_USD_PER_CHAR * 1_000_000) / 1_000_000;

/** Lời dặn thêm cho mô hình khi người dùng bật trả lời bằng giọng. */
export const VOICE_PROMPT = "Người dùng đang nghe câu trả lời bằng giọng nói. Trả lời ngắn gọn 1–4 câu, văn nói tự nhiên như đang nói chuyện, không bảng, không gạch đầu dòng dài, không đọc đường link hay mã. Chi tiết dài, số liệu nhiều dòng hoặc việc cần lưu thì để ở phiếu nháp/trên màn hình và nói ngắn là đã để trên màn hình.";
