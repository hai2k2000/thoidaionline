import assert from "node:assert/strict";
import test from "node:test";
import { SPEECH_MAX_CHARS, googleTtsBody, speechPlainText } from "./aiAssistantSpeech.mjs";

test("speechPlainText bỏ Markdown, giữ chữ của đường dẫn", () => {
  const text = speechPlainText("## Việc trễ hạn\n- **[Bài phỏng vấn](/tasks/1)**: hạn `20/12`\n- Xem https://thoidai.online/tasks");
  assert.equal(text, "Việc trễ hạn\nBài phỏng vấn: hạn 20/12\nXem");
});

test("speechPlainText đọc bảng thành câu, bỏ dòng kẻ", () => {
  const text = speechPlainText("| Việc | Hạn |\n|---|---|\n| Bài A | 22/12 |");
  assert.ok(!text.includes("|") && !text.includes("---"));
  assert.match(text, /Bài A, 22\/12/);
});

test("speechPlainText cắt ở cuối câu khi quá dài", () => {
  const long = "Câu này dài vừa phải. ".repeat(200);
  const text = speechPlainText(long);
  assert.ok(text.length <= SPEECH_MAX_CHARS);
  assert.ok(text.endsWith("."));
  assert.equal(speechPlainText(null), "");
});

test("googleTtsBody chỉ nhận tên giọng tiếng Việt hợp lệ", () => {
  assert.deepEqual(googleTtsBody("Chào anh", "vi-VN-Wavenet-A").voice, { languageCode: "vi-VN", name: "vi-VN-Wavenet-A" });
  assert.deepEqual(googleTtsBody("Chào anh", "en-US-x\"").voice, { languageCode: "vi-VN", ssmlGender: "FEMALE" });
  assert.equal(googleTtsBody("Chào anh").audioConfig.audioEncoding, "MP3");
});
