import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { AI_FILE_KINDS, AI_FILE_MEDIA_TYPES } from "@/lib/aiAssistantPolicy.mjs";

/** Tệp người dùng đính kèm vào câu hỏi: công văn, biên bản họp, ảnh chụp văn bản. */
export type AssistantAttachment = { name: string; mediaType: string; data: string };

export const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Mọi loại tệp trợ lý biết đọc; loại nào được dùng do Admin bật (fileAllowed). */
export const ATTACHMENT_TYPES: readonly string[] = AI_FILE_KINDS.flatMap((kind) => AI_FILE_MEDIA_TYPES[kind]);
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
  } else if (file.mediaType === XLSX) {
    text = await spreadsheetText(buffer);
  } else {
    text = buffer.toString("utf8");
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT_CHARS);
  return [{ type: "text", text: `Nội dung tệp đính kèm "${file.name}":\n<tep_dinh_kem>\n${text || "(tệp không có chữ)"}\n</tep_dinh_kem>` }];
}

/** Excel: mỗi trang tính thành bảng chữ (cột cách bằng tab), tối đa 2.000 dòng mỗi trang. */
async function spreadsheetText(buffer: Buffer) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const parts: string[] = [];
  workbook.eachSheet((sheet) => {
    const lines: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, index) => {
      if (index > 2000) return;
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      lines.push(values.map((value) => cellText(value)).join("\t"));
    });
    parts.push(`## Trang tính: ${sheet.name}\n${lines.join("\n")}`);
  });
  return parts.join("\n\n");
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const cell = value as { text?: unknown; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text).join("");
    if (cell.result !== undefined) return cellText(cell.result);
    if (cell.text !== undefined) return String(cell.text);
    return "";
  }
  return String(value).replace(/[\t\n]+/g, " ");
}
