// Đọc câu trả lời của Trợ lý AI thành tiếng bằng Google Cloud Text-to-Speech.
// Tắt khi chưa đặt GOOGLE_TTS_API_KEY trong env: khi đó không hiện nút loa và trợ lý dùng như cũ.

/** Google giới hạn 5000 byte mỗi lần; tiếng Việt UTF-8 tới 3 byte/ký tự nên cắt ở 1500 ký tự. */
export const SPEECH_MAX_CHARS = 1500;

/** Bỏ ký hiệu Markdown để máy đọc không đọc dấu *, #, đường dẫn. */
export function speechPlainText(markdown) {
  if (typeof markdown !== "string") return "";
  let text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, " ")
    .replace(/^.*\|.*$/gm, (row) => row.split("|").map((cell) => cell.trim()).filter(Boolean).join(", "))
    .replace(/[*_`~>]+/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  if (text.length > SPEECH_MAX_CHARS) {
    const cut = text.slice(0, SPEECH_MAX_CHARS);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    text = end > SPEECH_MAX_CHARS / 2 ? cut.slice(0, end + 1) : cut;
  }
  return text.trim();
}

/** Thân yêu cầu gửi tới texttospeech.googleapis.com/v1/text:synthesize. */
export function googleTtsBody(text, voiceName) {
  const name = typeof voiceName === "string" && /^vi-VN-[A-Za-z0-9-]+$/.test(voiceName) ? voiceName : null;
  return {
    input: { text },
    voice: name ? { languageCode: "vi-VN", name } : { languageCode: "vi-VN", ssmlGender: "FEMALE" },
    audioConfig: { audioEncoding: "MP3", speakingRate: 1.05 },
  };
}
