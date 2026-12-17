import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

/** Tệp người dùng đính kèm vào câu hỏi: công văn, biên bản họp, ảnh chụp văn bản. */
export type AssistantAttachment = { name: string; mediaType: string; data: string };

export const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const TEXT_TYPES = ["text/plain", "text/markdown"];
export const ATTACHMENT_TYPES = ["application/pdf", DOCX, ...IMAGE_TYPES, ...TEXT_TYPES];
const MAX_TEXT_CHARS = 60_000;

/** Kiểm tra tệp gửi lên; trả null nếu không có, "invalid" nếu sai loại hoặc quá lớn. */
export function parseAttachment(raw: unknown): AssistantAttachment | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return "invalid";
  const { name, mediaType, data } = raw as Record<string, unknown>;
  if (typeof name !== "string" || typeof mediaType !== "string" || typeof data !== "string") return "invalid";
  if (!ATTACHMENT_TYPES.includes(mediaType)) return "invalid";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return "invalid";
  if (Math.floor((data.length * 3) / 4) > ATTACHMENT_MAX_BYTES) return "invalid";
  return { name: name.replace(/[\r\n]+/g, " ").slice(0, 200), mediaType, data };
}

/** Chuyển tệp thành khối nội dung gửi kèm câu hỏi cho mô hình. */
export async function attachmentBlocks(file: AssistantAttachment): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const label: Anthropic.Beta.BetaTextBlockParam = { type: "text", text: `Tệp đính kèm: ${file.name}` };
  if (file.mediaType === "application/pdf") {
    return [label, { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data }, title: file.name }];
  }
  if ((IMAGE_TYPES as readonly string[]).includes(file.mediaType)) {
    return [label, { type: "image", source: { type: "base64", media_type: file.mediaType as (typeof IMAGE_TYPES)[number], data: file.data } }];
  }
  const buffer = Buffer.from(file.data, "base64");
  let text: string;
  if (file.mediaType === DOCX) {
    const mammoth = (await import("mammoth")).default;
    text = (await mammoth.extractRawText({ buffer })).value;
  } else {
    text = buffer.toString("utf8");
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT_CHARS);
  return [{ type: "text", text: `Nội dung tệp đính kèm "${file.name}":\n<tep_dinh_kem>\n${text || "(tệp không có chữ)"}\n</tep_dinh_kem>` }];
}
