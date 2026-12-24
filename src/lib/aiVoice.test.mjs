import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TTS_VOICE, speakableText, speechChunks, ttsCostUsd, validateSpeechText, voiceConfig } from "./aiVoice.mjs";

test("voiceConfig: cần khoá, giọng hợp lệ, tắt được", () => {
  assert.equal(voiceConfig({}).enabled, false);
  assert.deepEqual(voiceConfig({ GOOGLE_TTS_API_KEY: "k" }), { enabled: true, voice: DEFAULT_TTS_VOICE, dailyChars: 30000, speakingRate: 1.05 });
  assert.equal(voiceConfig({ GOOGLE_TTS_API_KEY: "k", AI_TTS_ENABLED: "0" }).enabled, false);
  assert.equal(voiceConfig({ GOOGLE_TTS_API_KEY: "k", AI_TTS_VOICE: "vi-VN-Chirp3-HD-Charon" }).voice, "vi-VN-Chirp3-HD-Charon");
  assert.equal(voiceConfig({ GOOGLE_TTS_API_KEY: "k", AI_TTS_VOICE: "en-US-x" }).voice, DEFAULT_TTS_VOICE);
  assert.equal(voiceConfig({ GOOGLE_TTS_API_KEY: "k", AI_TTS_DAILY_CHARS: "5000", AI_TTS_SPEAKING_RATE: "1.2" }).dailyChars, 5000);
});

test("speakableText bỏ markdown, link, bảng", () => {
  const md = "## Tình hình\n- Việc **Phỏng vấn ông X** trễ 2 ngày\n- Xem [chi tiết](/tasks/1) tại https://thoidai.online/x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nCòn `3` việc.";
  assert.equal(speakableText(md), "Tình hình. Việc Phỏng vấn ông X trễ 2 ngày. Xem chi tiết tại. Còn 3 việc.");
});

test("speechChunks: đoạn đầu ngắn, không cắt giữa câu, câu quá dài thì cắt ở khoảng trắng", () => {
  const text = "Chào anh. Hôm nay có ba việc trễ hạn. Việc đầu là bài phỏng vấn. Việc thứ hai là ảnh bìa số mới. Việc thứ ba là duyệt bài tòa soạn.";
  const chunks = speechChunks(text, 80);
  assert.ok(chunks[0].length <= 80);
  assert.equal(chunks.join(" "), text);
  assert.ok(chunks.every((chunk) => /[.!?…]$/.test(chunk)));
  const long = speechChunks("a ".repeat(200).trim(), 50);
  assert.ok(long.every((chunk) => chunk.length <= 50));
  assert.deepEqual(speechChunks(""), []);
});

test("validateSpeechText và chi phí", () => {
  assert.equal(validateSpeechText("  xin   chào "), "xin chào");
  assert.equal(validateSpeechText(""), null);
  assert.equal(validateSpeechText(5), null);
  assert.equal(validateSpeechText("x".repeat(601)), null);
  assert.equal(ttsCostUsd(1000), 0.03);
});
