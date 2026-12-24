"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import AppNav from "@/components/AppNav";
import { useAuth } from "@/lib/auth";
import { useActionFeedback } from "@/components/ActionFeedbackProvider";
import { responseErrorMessage } from "@/lib/actionFeedback";
import { draftToAssignPayload, isSafeAssistantHref, type AssistantNavigation, type QuickReportDraft, type QuickReportDraftRow, type TaskDraft, type TaskReportDraft, type ProgressDraft, type LeaveDraft } from "@/lib/aiAssistantPolicy.mjs";
import { AI_FILE_EXTENSIONS, AI_FILE_KIND_LABELS, fileAllowed, normalizeFileKinds, type AiFileKind } from "@/lib/aiAssistantPolicy.mjs";
import { pageSuggestions } from "@/lib/aiAssistantPage.mjs";
import { speakableText, speechChunks } from "@/lib/aiVoice.mjs";
import { SUPPORT_TICKET_CATEGORY_LABELS, type SupportTicketCategory, type SupportTicketInput } from "@/lib/supportTickets.mjs";

type Assigner = { id: string; label: string };
type Attachment = { name: string; mediaType: string; data: string; size: number };
const ATTACH_MAX = 8 * 1024 * 1024;
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MEETING_PROMPT = "Đọc tệp đính kèm, tách thành các đầu việc và tạo phiếu giao việc nháp cho từng việc.";

/** Đọc tệp người dùng chọn thành base64; đoán loại theo đuôi khi trình duyệt không báo. */
function readAttachment(file: File, allowed: readonly AiFileKind[]): Promise<Attachment> {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const mediaType = file.type && file.type !== "application/octet-stream" ? file.type
    : ({ pdf: "application/pdf", docx: DOCX_TYPE, xlsx: XLSX_TYPE, txt: "text/plain", md: "text/markdown", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as Record<string, string>)[ext] ?? "";
  return new Promise((resolve, reject) => {
    if (!fileAllowed(mediaType, allowed)) { reject(new Error(allowed.length ? `Trợ lý chỉ được đọc tệp ${allowed.map((kind) => AI_FILE_KIND_LABELS[kind]).join(", ")}.` : "Trợ lý AI hiện chỉ trò chuyện, chưa được đọc tệp.")); return; }
    if (file.size > ATTACH_MAX) { reject(new Error("Tệp lớn hơn 8 MB.")); return; }
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, mediaType, size: file.size, data: String(reader.result).replace(/^data:[^,]*,/, "") });
    reader.onerror = () => reject(new Error("Không đọc được tệp."));
    reader.readAsDataURL(file);
  });
}

type SpeechRecognitionLike = { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; abort: () => void; onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: ((event: { error: string }) => void) | null };
const speechRecognition = () => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
/** App Thời Đại Work (Android): WebView không nhận giọng được nên gọi sang micro của app. */
type NativeSpeechWindow = { __tdNativeSpeech?: boolean; __tdSpeechPartial?: ((text: string) => void) | undefined; flutter_inappwebview?: { callHandler: (name: string, ...args: unknown[]) => Promise<unknown> } };
const nativeSpeech = () => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as NativeSpeechWindow;
  return w.__tdNativeSpeech && typeof w.flutter_inappwebview?.callHandler === "function" ? w : null;
};
type DraftState = TaskDraft & { onBehalfOfId?: string; key: string; status: "draft" | "sending" | "assigned" | "dismissed"; taskId?: string; error?: string };
type QuickState = QuickReportDraft & { key: string; requestId: string; status: "draft" | "sending" | "saved" | "dismissed"; error?: string };
type ReportState = TaskReportDraft & { key: string; status: "draft" | "sending"; error?: string; downloaded?: boolean };
type SimpleState = { key: string; status: "draft" | "sending" | "sent" | "dismissed"; error?: string };
type ProgressState = ProgressDraft & SimpleState;
type LeaveState = LeaveDraft & SimpleState;
type SupportState = SupportTicketInput & SimpleState;
type ChatMessage = { id: string; role: "user" | "assistant"; text: string; progressReports?: ProgressState[]; leaveRequests?: LeaveState[]; supportTickets?: SupportState[]; drafts?: DraftState[]; quickReports?: QuickState[]; taskReports?: ReportState[]; failed?: boolean; navigation?: AssistantNavigation; streaming?: boolean; status?: string };

const QUICK_CATEGORIES: [string, string][] = [["computer", "CNTT / Máy tính"], ["network", "Mạng / Internet"], ["printer_device", "Máy in / Thiết bị"], ["facilities", "Điện / Cơ sở vật chất"], ["official_document", "Công văn"], ["administration", "Hành chính"], ["other", "Khác"]];

const PRIORITY_LABELS = { low: "Thấp", normal: "Bình thường", high: "Cao", urgent: "Khẩn" } as const;
const controlClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
let sequence = 0;
const nextId = () => `m${Date.now()}-${sequence += 1}`;

/** Lịch sử chat giữ theo từng tài khoản, để đăng nhập tài khoản khác trên cùng trình duyệt không thấy chat cũ. */
const STORAGE_PREFIX = "td-ai-assistant-chat-v2:";
const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

function loadStoredMessages(key: string): ChatMessage[] {
  if (typeof window === "undefined") return [];
  try {
    window.sessionStorage.removeItem("td-ai-assistant-chat-v1");
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) as ChatMessage[] : [];
    // A draft that was mid-send when the page changed goes back to draft so it can be resent.
    return Array.isArray(parsed) ? parsed.map((message) => ({ ...message, drafts: message.drafts?.map((draft) => draft.status === "sending" ? { ...draft, status: "draft" as const } : draft), quickReports: message.quickReports?.map((draft) => draft.status === "sending" ? { ...draft, status: "draft" as const } : draft), taskReports: message.taskReports?.map((report) => report.status === "sending" ? { ...report, status: "draft" as const } : report), progressReports: message.progressReports?.map((draft) => draft.status === "sending" ? { ...draft, status: "draft" as const } : draft), leaveRequests: message.leaveRequests?.map((draft) => draft.status === "sending" ? { ...draft, status: "draft" as const } : draft), supportTickets: message.supportTickets?.map((draft) => draft.status === "sending" ? { ...draft, status: "draft" as const } : draft) })) : [];
  } catch {
    return [];
  }
}

export default function AiAssistantShell({ userLabel, address = "anh/chị", isAdmin = false, scope = "leader" }: { userLabel: string; address?: string; isAdmin?: boolean; scope?: "leader" | "self" }) {
  const router = useRouter();
  const { logout } = useAuth();
  return <div className="min-h-screen bg-slate-50 px-3 py-4 text-slate-900 sm:px-4 lg:px-6">
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-3 lg:flex-row lg:gap-4">
      <AppNav currentPath="/assistant" userLabel={userLabel} onLogout={() => { logout(); router.replace("/login"); }} />
      <main className="flex min-w-0 flex-1 flex-col gap-3">
        <AiAssistantChat address={address} isAdmin={isAdmin} scope={scope} />
      </main>
    </div>
  </div>;
}

/** Khung chat dùng chung cho trang Trợ lý AI và ô trợ lý ở góc màn hình. Lịch sử giữ trong phiên trình duyệt và lưu trên máy chủ theo tài khoản. */
export function AiAssistantChat({ address = "anh/chị", isAdmin = false, compact = false, intro, scope = "leader" }: { address?: string; isAdmin?: boolean; compact?: boolean; intro?: (ask: (text: string) => void) => ReactNode; scope?: "leader" | "self" }) {
  const { notify } = useActionFeedback();
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const key = user?.id ? storageKey(user.id) : null;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [restored, setRestored] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [assigners, setAssigners] = useState<Assigner[]>([]);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Mặc định chỉ chat: chỉ hiện nút đính kèm khi Admin đã bật ít nhất một loại tệp.
  const [fileKinds, setFileKinds] = useState<AiFileKind[]>([]);
  // Trả lời bằng giọng (Google Chirp): chỉ hiện nút khi máy chủ đã có khoá; bật/tắt lưu trên máy.
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/assistant/chat", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { allowedFileTypes?: unknown; voice?: unknown } | null) => {
        if (cancelled) return;
        setFileKinds(normalizeFileKinds(data?.allowedFileTypes));
        setVoiceAvailable(data?.voice === true);
        try { setVoiceOn(data?.voice === true && window.localStorage.getItem("td-ai-voice") === "1"); } catch { /* bỏ qua */ }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const canAttach = fileKinds.length > 0;
  const fileLabel = fileKinds.map((kind) => AI_FILE_KIND_LABELS[kind]).join(", ");
  const accept = fileKinds.flatMap((kind) => AI_FILE_EXTENSIONS[kind]).join(",");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const spokenBaseRef = useRef("");

  /** Hẹn giờ của micro: tự tắt khi không nghe ra chữ, và chốt chặn khi trình duyệt không báo kết thúc. */
  const micTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micSessionRef = useRef(0);
  const clearMicTimer = () => { if (micTimerRef.current) clearTimeout(micTimerRef.current); micTimerRef.current = null; };

  useEffect(() => {
    // WebView của app cũ (chưa có micro của app) có hàm nhận giọng nhưng không chạy: ẩn nút micro.
    const inOldAppWebView = !nativeSpeech() && /ThoidaiWorkApp|; wv\)/.test(navigator.userAgent);
    setCanListen(Boolean(nativeSpeech() ?? (inOldAppWebView ? null : speechRecognition())));
    return () => { clearMicTimer(); recognitionRef.current?.abort(); const app = nativeSpeech(); if (app) app.__tdSpeechPartial = undefined; };
  }, []);

  const attach = async (file: File | undefined | null) => {
    if (!file) return;
    try { setAttachment(await readAttachment(file, fileKinds)); } catch (error) { notify("error", error instanceof Error ? error.message : "Không đọc được tệp."); }
  };

  /** Nói thay gõ: nhận giọng tiếng Việt của trình duyệt, chữ hiện dần vào ô nhập để sửa trước khi gửi. */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakSessionRef = useRef(0);
  const listenAfterSpeakRef = useRef<() => void>(() => undefined);
  const stopSpeaking = () => {
    speakSessionRef.current += 1;
    const audio = audioRef.current;
    if (audio) { audio.pause(); audio.removeAttribute("src"); }
    setSpeaking(false);
  };
  const audioElement = () => {
    if (!audioRef.current) audioRef.current = new Audio();
    return audioRef.current;
  };
  const fetchSpeech = async (text: string, session: number) => {
    const response = await fetch("/api/assistant/speech", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (speakSessionRef.current !== session) return null;
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("audio")) {
      const data = await response.json().catch(() => null) as { text?: string } | null;
      throw new Error(data?.text ?? "Không đọc được giọng lúc này.");
    }
    return URL.createObjectURL(await response.blob());
  };
  /** Đọc câu trả lời: chia câu, câu đầu phát ngay, tải trước câu sau; đọc xong thì mở micro nghe tiếp. */
  const speak = async (markdown: string) => {
    stopSpeaking();
    const chunks = speechChunks(speakableText(markdown));
    if (!chunks.length) return;
    const session = speakSessionRef.current;
    const audio = audioElement();
    setSpeaking(true);
    let next: Promise<string | null> = fetchSpeech(chunks[0], session);
    try {
      for (let index = 0; index < chunks.length; index += 1) {
        const url = await next;
        if (!url || speakSessionRef.current !== session) return;
        next = index + 1 < chunks.length ? fetchSpeech(chunks[index + 1], session) : Promise.resolve(null);
        next.catch(() => undefined);
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("Không phát được âm thanh."));
          audio.src = url;
          audio.play().catch(reject);
        }).finally(() => URL.revokeObjectURL(url));
        if (speakSessionRef.current !== session) return;
      }
      if (speakSessionRef.current === session) { setSpeaking(false); listenAfterSpeakRef.current(); }
    } catch (error) {
      if (speakSessionRef.current === session) {
        setSpeaking(false);
        notify("error", error instanceof Error ? error.message : "Không đọc được giọng lúc này.");
      }
    }
  };
  const toggleVoice = () => {
    const on = !voiceOn;
    setVoiceOn(on);
    try { window.localStorage.setItem("td-ai-voice", on ? "1" : "0"); } catch { /* bỏ qua */ }
    if (!on) { stopSpeaking(); return; }
    // Mở khoá phát âm thanh ngay trong lúc bấm (Safari/iPhone chỉ cho phát khi có thao tác của người dùng).
    const audio = audioElement();
    audio.muted = true;
    void audio.play().catch(() => undefined).finally(() => { audio.pause(); audio.muted = false; });
  };

  const stopListeningNow = (session: number) => {
    if (micSessionRef.current !== session) return;
    micSessionRef.current += 1;
    clearMicTimer();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    try { recognition?.abort(); } catch { /* đã dừng */ }
    const app = nativeSpeech();
    if (app) { app.__tdSpeechPartial = undefined; void app.flutter_inappwebview?.callHandler("tdSpeechStop").catch(() => undefined); }
    setListening(false);
  };
  /** Không nghe ra chữ nào trong 8 giây thì tự tắt micro, khỏi treo ở "Đang nghe". */
  const armSilenceTimer = (session: number, heard: boolean) => {
    clearMicTimer();
    micTimerRef.current = setTimeout(() => {
      stopListeningNow(session);
      if (!heard) notify("error", "Em chưa nghe thấy gì nên đã tắt micro. Anh bấm micro rồi nói lại nhé.");
    }, heard ? 6000 : 8000);
  };

  const toggleListening = () => {
    if (speaking) stopSpeaking();
    if (listening) {
      // Bấm lại luôn dừng được: xin dừng tử tế, 1,5 giây không xong thì cắt hẳn.
      const session = micSessionRef.current;
      const app = nativeSpeech();
      if (app) void app.flutter_inappwebview?.callHandler("tdSpeechStop").catch(() => undefined);
      else { try { recognitionRef.current?.stop(); } catch { /* bỏ qua */ } }
      clearMicTimer();
      micTimerRef.current = setTimeout(() => stopListeningNow(session), 1500);
      return;
    }
    const session = ++micSessionRef.current;
    const app = nativeSpeech();
    if (app?.flutter_inappwebview) {
      const bridge = app.flutter_inappwebview;
      const base = input ? `${input.trimEnd()} ` : "";
      spokenBaseRef.current = base;
      app.__tdSpeechPartial = (text: string) => {
        if (micSessionRef.current !== session) return;
        setInput(`${base}${text}`.slice(0, 12000));
        armSilenceTimer(session, true);
      };
      setListening(true);
      armSilenceTimer(session, false);
      void bridge.callHandler("tdSpeechStart").then((raw) => {
        if (micSessionRef.current !== session) return;
        const result = (raw ?? {}) as { text?: unknown; error?: unknown };
        if (typeof result.text === "string" && result.text) setInput(`${base}${result.text}`.slice(0, 12000));
        if (result.error === "not-allowed") notify("error", "App chưa được phép dùng micro. Vào Cài đặt điện thoại > Ứng dụng > Thời Đại Work > Quyền để bật Micro.");
        else if (result.error && result.error !== "no-speech" && result.error !== "busy") notify("error", "Không nhận được giọng nói, thử lại giúp em.");
      }).catch(() => { if (micSessionRef.current === session) notify("error", "Không nhận được giọng nói, thử lại giúp em."); })
        .finally(() => { if (micSessionRef.current === session) { micSessionRef.current += 1; clearMicTimer(); setListening(false); app.__tdSpeechPartial = undefined; } });
      return;
    }
    const Recognition = speechRecognition();
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = "vi-VN";
    recognition.continuous = true;
    recognition.interimResults = true;
    spokenBaseRef.current = input ? `${input.trimEnd()} ` : "";
    recognition.onresult = (event) => {
      if (micSessionRef.current !== session) return;
      let finalText = "";
      let interim = "";
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript; else interim += result[0].transcript;
      }
      setInput(`${spokenBaseRef.current}${finalText}${interim}`.slice(0, 12000));
      armSilenceTimer(session, true);
    };
    recognition.onerror = (event) => {
      if (micSessionRef.current !== session) return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") notify("error", "Trình duyệt chưa cho phép dùng micro. Hãy bật quyền micro cho trang này.");
      else if (event.error !== "no-speech" && event.error !== "aborted") notify("error", "Không nhận được giọng nói, thử lại giúp em.");
      stopListeningNow(session);
    };
    recognition.onend = () => { if (micSessionRef.current === session) { micSessionRef.current += 1; clearMicTimer(); setListening(false); recognitionRef.current = null; } };
    recognitionRef.current = recognition;
    try { recognition.start(); setListening(true); armSilenceTimer(session, false); }
    catch { stopListeningNow(session); notify("error", "Không bật được micro trên thiết bị này. Anh gõ giúp em nhé."); }
  };

  // Trò chuyện: đọc xong câu trả lời thì tự mở micro nghe tiếp (nếu có micro).
  useEffect(() => () => { speakSessionRef.current += 1; audioRef.current?.pause(); }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    fetch("/api/tasks/assign", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { assigners?: Assigner[] } | null) => { if (data?.assigners) setAssigners(data.assigners); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isAdmin]);

  const savedRef = useRef<string>("");
  useEffect(() => {
    setRestored(false);
    if (!key) { setMessages([]); return; }
    const local = loadStoredMessages(key);
    let cancelled = false;
    if (local.length) {
      setMessages(local);
      setRestored(true);
    } else {
      // Nothing in this tab yet: pick up the chat saved on the server (another device or an earlier login).
      fetch("/api/assistant/history", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { messages?: ChatMessage[] } | null) => {
          if (cancelled) return;
          const saved = Array.isArray(data?.messages) ? data.messages : [];
          savedRef.current = JSON.stringify(saved);
          setMessages(saved);
        })
        .catch(() => undefined)
        .finally(() => { if (!cancelled) setRestored(true); });
    }
    const sync = (event: StorageEvent) => { if (event.key === key) setMessages(loadStoredMessages(key)); };
    window.addEventListener("storage", sync);
    return () => { cancelled = true; window.removeEventListener("storage", sync); };
  }, [key]);

  useEffect(() => {
    if (!restored || !key) return;
    const recent = messages.filter((item) => !item.streaming).slice(-40);
    try { window.sessionStorage.setItem(key, JSON.stringify(recent)); } catch { /* storage full or blocked */ }
    const body = JSON.stringify(recent);
    if (body === savedRef.current) return;
    const timer = window.setTimeout(() => {
      fetch("/api/assistant/history", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: recent }) })
        .then((response) => { if (response.ok) savedRef.current = body; })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [messages, restored, key]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);

  const send = async (text: string) => {
    const file = attachment;
    const question = text.trim() || (file ? MEETING_PROMPT : "");
    if (!question || busy) return;
    recognitionRef.current?.abort();
    stopSpeaking();
    const userMessage: ChatMessage = { id: nextId(), role: "user", text: file ? `${question}\n\n📎 ${file.name}` : question };
    const history = [...messages.filter((item) => !item.failed && !item.streaming), userMessage];
    // Tin trả lời hiện ngay, chữ chảy dần vào; xong thì thay bằng câu trả lời đầy đủ kèm phiếu nháp.
    const replyId = nextId();
    setMessages((current) => [...current, userMessage, { id: replyId, role: "assistant", text: "", streaming: true, status: "Đang đọc câu hỏi…" }]);
    const patchReply = (patch: (message: ChatMessage) => ChatMessage) => setMessages((current) => current.map((item) => item.id === replyId ? patch(item) : item));
    setInput("");
    setAttachment(null);
    setBusy(true);
    try {
      const response = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stream: true, page: pathname, voice: voiceOn, messages: history.map((item) => ({ role: item.role, text: item.text })), ...(file ? { attachment: { name: file.name, mediaType: file.mediaType, data: file.data } } : {}) }),
      });
      type Payload = { ok?: boolean; text?: string; drafts?: TaskDraft[]; quickReports?: QuickReportDraft[]; taskReports?: TaskReportDraft[]; progressReports?: ProgressDraft[]; leaveRequests?: LeaveDraft[]; supportTickets?: SupportTicketInput[]; navigation?: AssistantNavigation };
      let payload: Payload | null = null;
      if (response.ok && response.body && (response.headers.get("content-type") ?? "").includes("ndjson")) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const handle = (line: string) => {
          if (!line.trim()) return;
          let event: { type?: string; text?: string; delta?: string; reply?: Payload };
          try { event = JSON.parse(line); } catch { return; }
          if (event.type === "text" && event.delta) patchReply((item) => ({ ...item, text: item.text + event.delta, status: undefined }));
          else if (event.type === "status" && event.text) patchReply((item) => ({ ...item, status: event.text }));
          else if (event.type === "reset") patchReply((item) => ({ ...item, text: "" }));
          else if (event.type === "done" && event.reply) payload = event.reply;
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          lines.forEach(handle);
        }
        handle(buffer + decoder.decode());
      } else {
        payload = await response.json().catch(() => null) as Payload | null;
      }
      const final = payload as Payload | null;
      if (!final?.text) throw new Error(response.status === 413 ? "Tệp quá lớn để gửi." : response.status === 403 ? "Tài khoản không có quyền dùng Trợ lý AI." : "Trợ lý AI tạm thời không phản hồi.");
      const finished: ChatMessage = {
        id: replyId,
        role: "assistant",
        text: final.text ?? "",
        failed: final.ok !== true,
        drafts: (final.drafts ?? []).map((draft, index) => ({ ...draft, key: `${nextId()}-${index}`, status: "draft" })),
        progressReports: (final.progressReports ?? []).map((draft, index) => ({ ...draft, key: `${nextId()}-p${index}`, status: "draft" })),
        leaveRequests: (final.leaveRequests ?? []).map((draft, index) => ({ ...draft, key: `${nextId()}-l${index}`, status: "draft" })),
        supportTickets: (final.supportTickets ?? []).map((draft, index) => ({ ...draft, key: `${nextId()}-s${index}`, status: "draft" })),
        taskReports: (final.taskReports ?? []).map((report, index) => ({ ...report, key: `${nextId()}-r${index}`, status: "draft" })),
        quickReports: (final.quickReports ?? []).map((draft, index) => ({ ...draft, key: `${nextId()}-q${index}`, requestId: crypto.randomUUID(), status: "draft" })),
        ...(final.navigation && isSafeAssistantHref(final.navigation.href) ? { navigation: final.navigation } : {}),
      };
      patchReply(() => finished);
      if (voiceOn && final.ok === true && finished.text) void speak(finished.text);
      // Trợ lý điều khiển màn hình chính: mở trang/danh sách đã lọc.
      if (final.navigation && isSafeAssistantHref(final.navigation.href)) router.push(final.navigation.href);
    } catch (error) {
      patchReply(() => ({ id: replyId, role: "assistant", text: error instanceof Error ? error.message : "Có lỗi xảy ra.", failed: true }));
    } finally {
      setBusy(false);
    }
  };

  const updateDraft = (key: string, patch: Partial<DraftState>) => setMessages((current) => current.map((message) => (
    message.drafts?.some((draft) => draft.key === key)
      ? { ...message, drafts: message.drafts.map((draft) => draft.key === key ? { ...draft, ...patch } : draft) }
      : message
  )));

  const assign = async (draft: DraftState) => {
    if (!draft.title.trim() || !draft.requirements.some((item) => item.trim()) || !draft.dueDate || !draft.dueTime) {
      updateDraft(draft.key, { error: "Cần có tên việc, ít nhất một yêu cầu, ngày và giờ hạn." });
      return;
    }
    if (isAdmin && !draft.onBehalfOfId) {
      updateDraft(draft.key, { error: "Tài khoản admin cần chọn Người giao việc (lãnh đạo giao việc này) trước khi giao." });
      return;
    }
    updateDraft(draft.key, { status: "sending", error: undefined });
    try {
      const response = await fetch("/api/tasks/assign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(isAdmin ? { ...draftToAssignPayload(draft), onBehalfOfId: draft.onBehalfOfId } : draftToAssignPayload(draft)),
      });
      if (!response.ok) {
        const base = await responseErrorMessage(response, response.status === 403 ? "Anh/chị không có quyền giao công việc này." : "Không thể tạo công việc.");
        throw new Error(response.status === 400 ? `${base} Người giao việc có thể không được giao cho người hoặc phòng ban này; anh/chị thử chọn lại hoặc dùng trang Giao việc.` : base);
      }
      const result = await response.json() as { task: { id: string } };
      updateDraft(draft.key, { status: "assigned", taskId: result.task.id });
      notify("success", `Đã giao "${draft.title}" cho ${draft.assigneeName}.`);
    } catch (error) {
      const text = error instanceof Error ? error.message : "Có lỗi xảy ra.";
      updateDraft(draft.key, { status: "draft", error: text });
      notify("error", text);
    }
  };

  /** Giao lần lượt mọi phiếu còn nháp trong một câu trả lời; phiếu nào lỗi thì giữ lại để sửa. */
  const assignAll = async (drafts: DraftState[]) => {
    for (const draft of drafts.filter((item) => item.status === "draft")) await assign(draft);
  };

  const updateQuick = (key: string, patch: Partial<QuickState>) => setMessages((current) => current.map((message) => (
    message.quickReports?.some((draft) => draft.key === key)
      ? { ...message, quickReports: message.quickReports.map((draft) => draft.key === key ? { ...draft, ...patch } : draft) }
      : message
  )));

  /** Chỉ lưu khi người dùng bấm Lưu: gửi đúng API của trang Báo việc phát sinh. */
  const saveQuick = async (draft: QuickState) => {
    if (draft.rows.some((row) => !row.title.trim() || !row.startDate || (row.status === "done" && !row.completionDate))) {
      updateQuick(draft.key, { error: "Mỗi việc cần nội dung, ngày bắt đầu và ngày hoàn thành (nếu đã xong)." });
      return;
    }
    updateQuick(draft.key, { status: "sending", error: undefined });
    try {
      const response = await fetch("/api/tasks/quick-report", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ requestId: draft.requestId, rows: draft.rows.map((row) => ({ ...row, completionDate: row.status === "done" ? row.completionDate : null })) }),
      });
      if (!response.ok) throw new Error(await responseErrorMessage(response, response.status === 403 ? "Tài khoản chưa được quyền báo việc phát sinh." : "Không lưu được việc phát sinh."));
      updateQuick(draft.key, { status: "saved" });
      notify("success", `Đã lưu ${draft.rows.length} việc phát sinh.`);
      router.refresh();
    } catch (error) {
      const text = error instanceof Error ? error.message : "Có lỗi xảy ra.";
      updateQuick(draft.key, { status: "draft", error: text });
      notify("error", text);
    }
  };

  const updateSimple = <K extends "progressReports" | "leaveRequests" | "supportTickets">(field: K, key: string, patch: Partial<ProgressState & LeaveState & SupportState>) => setMessages((current) => current.map((message) => {
    const list = message[field] as SimpleState[] | undefined;
    return list?.some((item) => item.key === key) ? { ...message, [field]: list.map((item) => item.key === key ? { ...item, ...patch } : item) } : message;
  }));

  /** Gửi phiếu nháp khi người dùng bấm: đúng API của trang chi tiết việc / Nghỉ phép. */
  const sendSimple = async (field: "progressReports" | "leaveRequests" | "supportTickets", draft: ProgressState | LeaveState | SupportState, path: string, body: object, success: string) => {
    updateSimple(field, draft.key, { status: "sending", error: undefined });
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await responseErrorMessage(response, response.status === 403 ? "Tài khoản không có quyền thực hiện việc này." : "Không gửi được."));
      updateSimple(field, draft.key, { status: "sent" });
      notify("success", success);
      router.refresh();
    } catch (error) {
      const text = error instanceof Error ? error.message : "Có lỗi xảy ra.";
      updateSimple(field, draft.key, { status: "draft", error: text });
      notify("error", text);
    }
  };

  /** Lỗi khi hỏi trợ lý: hiện phiếu nháp gửi Admin ngay dưới tin lỗi, người dùng sửa rồi bấm Gửi Admin. */
  const reportFailure = (messageId: string) => setMessages((current) => {
    const index = current.findIndex((item) => item.id === messageId);
    const failedMessage = current[index];
    if (!failedMessage || failedMessage.supportTickets?.length) return current;
    const question = [...current.slice(0, index)].reverse().find((item) => item.role === "user")?.text ?? "";
    const draft: SupportState = {
      key: `${nextId()}-s`,
      status: "draft",
      title: "Trợ lý AI báo lỗi khi trả lời",
      description: `Câu hỏi: ${question.slice(0, 1500)}\nThông báo lỗi: ${failedMessage.text.slice(0, 500)}`,
      category: "loi",
      context: null,
      page: null,
    };
    return current.map((item) => item.id === messageId ? { ...item, supportTickets: [draft] } : item);
  });

  const updateReport = (key: string, patch: Partial<ReportState>) => setMessages((current) => current.map((message) => (
    message.taskReports?.some((report) => report.key === key)
      ? { ...message, taskReports: message.taskReports.map((report) => report.key === key ? { ...report, ...patch } : report) }
      : message
  )));

  /** Gọi đúng API của nút Xuất báo cáo (Quản lý công việc); máy chủ lọc theo quyền xem của người dùng. */
  const downloadReport = async (report: ReportState) => {
    updateReport(report.key, { status: "sending", error: undefined });
    try {
      const filters: Record<string, string> = report.tasks.length || scope !== "self" ? { scope: "all" } : { scope: "mine" };
      if (report.personId) filters.personId = report.personId;
      const response = await fetch("/api/tasks/report/docx", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filters,
          from: report.period.from,
          to: report.period.to,
          ...(report.tasks.length ? { ids: report.tasks.map((task) => task.id) } : {}),
          nextWeekPlan: { ...report.planPeriod, items: report.plan },
        }),
      });
      if (!response.ok) throw new Error(await responseErrorMessage(response, "Không xuất được báo cáo."));
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition) ?? /filename="?([^";]+)"?/i.exec(disposition);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match ? decodeURIComponent(match[1]) : "Bao_cao_cong_viec.docx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      updateReport(report.key, { status: "draft", downloaded: true });
      notify("success", "Đã tải file Word báo cáo công việc.");
    } catch (error) {
      const text = error instanceof Error ? error.message : "Có lỗi xảy ra.";
      updateReport(report.key, { status: "draft", error: text });
      notify("error", text);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void send(input); };

  return <div className={`flex min-h-0 flex-1 flex-col ${compact ? "gap-2" : "gap-3"}`}>
        {compact ? <div className="flex justify-end gap-1.5">{messages.length ? <button type="button" disabled={busy} onClick={() => setMessages([])} className="rounded-lg border px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cuộc trò chuyện mới</button> : null}</div> : <header className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-white p-4 shadow-sm">
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">TRỢ LÝ AI</h1>
            <p className="mt-1 text-sm text-slate-600">Hỏi tình hình công việc, lịch trực, nghỉ phép hoặc nhờ soạn phiếu giao việc. Việc chỉ được giao khi {address} bấm Giao việc.</p>
          </div>
          <div className="flex flex-wrap gap-2">{messages.length ? <button type="button" disabled={busy} onClick={() => setMessages([])} className="rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cuộc trò chuyện mới</button> : null}</div>
        </header>}


        <section aria-live="polite" className={compact ? "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1" : "flex min-h-[50vh] flex-1 flex-col gap-3 rounded-2xl border bg-white p-3 shadow-sm sm:p-4"}>
          {messages.length === 0 && intro ? intro((text) => void send(text)) : messages.length === 0 ? <div className="m-auto max-w-xl text-center">
            <p className="font-semibold text-slate-800">Chào {address}, em có thể giúp gì cho {address} hôm nay?</p>
            <p className="mt-1 text-sm text-slate-500">{scope === "self" ? "Ví dụ: “Việc nào của tôi trễ hạn?”" : "Ví dụ: “Giao Lan viết bài phỏng vấn ông X, hạn thứ Sáu, ưu tiên cao”."}</p>
            <div className={`mt-4 grid gap-2 ${compact ? "" : "sm:grid-cols-2"}`}>{pageSuggestions(pathname, scope).map((item) => <button key={item} type="button" onClick={() => void send(item)} className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-left text-sm font-medium text-orange-900 hover:bg-orange-100">{item}</button>)}</div>
          </div> : messages.map((message) => <div key={message.id} className={`flex flex-col gap-2 ${message.role === "user" ? "items-end" : "items-start"}`}>
            <div className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed sm:max-w-[80%] ${message.role === "user" ? "bg-orange-700 text-white" : message.failed ? "border border-red-200 bg-red-50 text-red-800" : "bg-slate-100 text-slate-900"}`}>
              {message.role === "user" ? <p className="whitespace-pre-wrap">{message.text}</p> : message.streaming && !message.text ? null : <RichText text={message.text} />}
              {message.streaming && message.status ? <p role="status" className="flex items-center gap-2 text-sm text-slate-500"><span className="h-2 w-2 animate-pulse rounded-full bg-orange-500" />{message.status}</p> : null}
            </div>
            {message.navigation ? <Link href={message.navigation.href} className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800 hover:bg-orange-100"><span aria-hidden="true">↗</span>Đã mở: {message.navigation.label}</Link> : null}
            {message.progressReports?.map((draft) => <ProgressCard key={draft.key} draft={draft} onChange={(patch) => updateSimple("progressReports", draft.key, patch)} onSend={() => void sendSimple("progressReports", draft, `/api/tasks/${draft.taskId}/progress-reports`, { reportedOn: draft.reportedOn, reportStatus: draft.reportStatus, progressText: draft.progressText, blockers: draft.blockers || null }, "Đã gửi báo cáo tiến độ.")} />)}
            {message.leaveRequests?.map((draft) => <LeaveCard key={draft.key} draft={draft} onChange={(patch) => updateSimple("leaveRequests", draft.key, patch)} onSend={() => void sendSimple("leaveRequests", draft, "/api/leave-requests", { startDate: draft.startDate, endDate: draft.endDate, startPeriod: draft.startPeriod, endPeriod: draft.endPeriod, leaveType: draft.leaveType, reason: draft.reason }, "Đã gửi đơn, chờ duyệt.")} />)}
            {message.supportTickets?.map((draft) => <SupportCard key={draft.key} draft={draft} onChange={(patch) => updateSimple("supportTickets", draft.key, patch)} onSend={() => void sendSimple("supportTickets", draft, "/api/support-tickets", { title: draft.title, description: draft.description, category: draft.category, context: draft.context, page: window.location.pathname, source: "ai" }, "Đã gửi ticket cho Admin.")} />)}
            {message.failed && message.role === "assistant" && !message.supportTickets?.length ? <button type="button" onClick={() => reportFailure(message.id)} className="text-xs font-semibold text-red-700 underline hover:text-red-900">Gửi lỗi này cho Admin</button> : null}
            {message.taskReports?.map((report) => <TaskReportCard key={report.key} report={report} onChange={(patch) => updateReport(report.key, patch)} onDownload={() => void downloadReport(report)} />)}
            {message.quickReports?.map((draft) => <QuickReportCard key={draft.key} draft={draft} onChange={(patch) => updateQuick(draft.key, patch)} onSave={() => void saveQuick(draft)} />)}
            {(message.drafts?.filter((draft) => draft.status === "draft").length ?? 0) >= 2 ? <div className="flex w-full max-w-xl flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-sm">
              <span className="text-orange-900">{message.drafts?.filter((draft) => draft.status === "draft").length} phiếu nháp chưa giao. Xem lại từng phiếu trước khi giao.</span>
              <button type="button" disabled={message.drafts?.some((draft) => draft.status === "sending")} onClick={() => void assignAll(message.drafts ?? [])} className="rounded-lg bg-orange-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Giao tất cả</button>
            </div> : null}
            {message.drafts?.map((draft) => <DraftCard key={draft.key} draft={draft} assigners={isAdmin ? assigners : null} onChange={(patch) => updateDraft(draft.key, patch)} onAssign={() => void assign(draft)} />)}
          </div>)}
          {busy && !messages.some((item) => item.streaming) ? <div className="flex items-center gap-2 text-sm text-slate-500"><span className="h-2 w-2 animate-pulse rounded-full bg-orange-500" />Trợ lý đang tra cứu…</div> : null}
          <div ref={bottomRef} />
        </section>

        <form onSubmit={submit} onDragOver={(event) => { if (canAttach && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragOver(true); } }} onDragLeave={() => setDragOver(false)} onDrop={(event) => { if (!event.dataTransfer.files.length) return; if (!canAttach) { event.preventDefault(); notify("error", "Trợ lý AI hiện chỉ trò chuyện, chưa được đọc tệp."); return; } event.preventDefault(); setDragOver(false); void attach(event.dataTransfer.files[0]); }} className={`${compact ? "flex flex-col gap-1.5 border-t pt-2" : "sticky bottom-2 flex flex-col gap-1.5 rounded-2xl border bg-white p-2 shadow-sm"} ${dragOver ? "rounded-xl outline-dashed outline-2 outline-orange-400" : ""}`}>
          {attachment ? <div className="flex items-center gap-2 self-start rounded-lg border border-orange-200 bg-orange-50 px-2 py-1 text-xs text-orange-900">
            <span aria-hidden="true">📎</span><span className="max-w-[220px] truncate font-semibold">{attachment.name}</span><span className="text-orange-700">{Math.max(1, Math.round(attachment.size / 1024))} KB</span>
            <button type="button" onClick={() => setAttachment(null)} aria-label={`Bỏ tệp ${attachment.name}`} className="rounded px-1 font-bold text-orange-800 hover:bg-orange-100">×</button>
          </div> : null}
          {listening ? <p role="status" className="flex items-center gap-1.5 text-xs font-semibold text-red-700"><span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />Đang nghe… nói xong bấm lại nút micro hoặc Gửi.</p> : null}
          <div className="flex gap-2">
            {canAttach ? <input ref={fileRef} type="file" accept={accept} className="hidden" onChange={(event) => { void attach(event.target.files?.[0]); event.target.value = ""; }} /> : null}
            <div className="flex flex-col justify-end gap-1">
              {canAttach ? <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} aria-label={`Đính kèm tệp (${fileLabel})`} title={`Đính kèm tệp (${fileLabel})`} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-orange-700 disabled:opacity-50"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-none stroke-current" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 9.5 9 15a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3L7.6 13a1.2 1.2 0 0 1-1.7-1.7L11 6.2" /></svg></button> : null}
              {voiceAvailable ? <button type="button" onClick={speaking ? stopSpeaking : toggleVoice} aria-pressed={voiceOn} aria-label={speaking ? "Dừng đọc" : voiceOn ? "Tắt trả lời bằng giọng" : "Bật trả lời bằng giọng"} title={speaking ? "Dừng đọc" : voiceOn ? "Đang trả lời bằng giọng (bấm để tắt)" : "Trả lời bằng giọng"} className={`flex h-9 w-9 items-center justify-center rounded-lg ${speaking ? "animate-pulse bg-orange-700 text-white" : voiceOn ? "bg-orange-100 text-orange-700" : "text-slate-500 hover:bg-slate-100 hover:text-orange-700"}`}><svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-none stroke-current" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8v4h3l4 3.5v-11l-4 3.5z" />{voiceOn ? <path d="M13.5 7.5a3.5 3.5 0 0 1 0 5M15.5 5.5a6.3 6.3 0 0 1 0 9" /> : <path d="M14 8l4 4M18 8l-4 4" />}</svg></button> : null}
              {canListen ? <button type="button" onClick={toggleListening} disabled={busy} aria-pressed={listening} aria-label={listening ? "Dừng nghe" : "Nói thay gõ"} title={listening ? "Dừng nghe" : "Nói thay gõ (tiếng Việt)"} className={`flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-50 ${listening ? "bg-red-600 text-white" : "text-slate-500 hover:bg-slate-100 hover:text-orange-700"}`}><svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-none stroke-current" strokeWidth="1.7" strokeLinecap="round"><rect x="7" y="2.5" width="6" height="10" rx="3" /><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" /></svg></button> : null}
            </div>
            <label className="sr-only" htmlFor={compact ? "assistant-dock-input" : "assistant-input"}>Nội dung hỏi trợ lý</label>
            <textarea id={compact ? "assistant-dock-input" : "assistant-input"} value={input} onChange={(event) => setInput(event.target.value)} onPaste={(event) => { const file = canAttach ? Array.from(event.clipboardData.files)[0] : undefined; if (file) { event.preventDefault(); void attach(file); } }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(input); } }} rows={2} maxLength={12000} placeholder={attachment ? "Dặn thêm cho trợ lý, hoặc bấm Gửi để tách thành phiếu giao việc" : scope === "self" ? "Hỏi về việc, chấm công của bạn… (Enter để gửi)" : canAttach ? "Nhập, nói hoặc dán biên bản họp để giao việc… (Enter để gửi)" : "Nhập hoặc nói yêu cầu giao việc, tra cứu… (Enter để gửi)"} className="min-h-[44px] flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-orange-400 focus:outline-none" />
            <button disabled={busy || (!input.trim() && !attachment)} className="self-end rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Gửi</button>
          </div>
        </form>
  </div>;
}

const viDate = (value: string) => value.split("-").reverse().join("/");

const PROGRESS_LABELS: [ProgressDraft["reportStatus"], string][] = [["in_progress", "Đang thực hiện"], ["nearly_done", "Sắp xong"], ["waiting", "Đang chờ"], ["blocked", "Có vướng mắc"]];
const LEAVE_LABELS: [LeaveDraft["leaveType"], string][] = [["annual", "Nghỉ phép năm"], ["sick", "Nghỉ ốm"], ["personal", "Nghỉ việc riêng"], ["unpaid", "Nghỉ không lương"], ["business", "Đi công tác"]];
const PERIOD_LABELS: [LeaveDraft["startPeriod"], string][] = [["full", "Cả ngày"], ["morning", "Buổi sáng"], ["afternoon", "Buổi chiều"]];

function CardShell({ title, status, done, error, sendLabel, onSend, onDismiss, children }: { title: string; status: SimpleState["status"]; done: ReactNode; error?: string; sendLabel: string; onSend: () => void; onDismiss: () => void; children: ReactNode }) {
  if (status === "dismissed") return <p className="text-xs text-slate-500">Đã bỏ phiếu “{title}”.</p>;
  if (status === "sent") return <div className="w-full max-w-xl rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{done}</div>;
  const locked = status === "sending";
  return <div className="w-full max-w-xl rounded-xl border border-orange-200 bg-white p-3 text-sm shadow-sm">
    <p className="mb-2 font-semibold text-orange-900">{title} <span className="font-normal text-slate-500">(nháp, chưa gửi)</span></p>
    <fieldset disabled={locked} className="grid gap-2">{children}</fieldset>
    {error ? <p className="mt-2 text-xs font-semibold text-red-700">{error}</p> : null}
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" disabled={locked} onClick={onSend} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{locked ? "Đang gửi…" : sendLabel}</button>
      <button type="button" disabled={locked} onClick={onDismiss} className="rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700">Bỏ phiếu</button>
    </div>
  </div>;
}

function ProgressCard({ draft, onChange, onSend }: { draft: ProgressState; onChange: (patch: Partial<ProgressState>) => void; onSend: () => void }) {
  const label = "grid gap-1 text-xs font-semibold text-slate-600";
  return <CardShell title={`Báo cáo tiến độ: ${draft.taskTitle || "công việc"}`} status={draft.status} error={draft.error} sendLabel="Gửi báo cáo tiến độ" onSend={onSend} onDismiss={() => onChange({ status: "dismissed" })}
    done={<>Đã gửi báo cáo tiến độ. <Link href={`/tasks/${draft.taskId}`} className="font-semibold underline">Mở công việc</Link></>}>
    <div className="grid grid-cols-2 gap-2">
      <label className={label}>Ngày<input type="date" value={draft.reportedOn} onChange={(event) => onChange({ reportedOn: event.target.value, error: undefined })} className={controlClass} /></label>
      <label className={label}>Tình trạng<select value={draft.reportStatus} onChange={(event) => onChange({ reportStatus: event.target.value as ProgressDraft["reportStatus"], error: undefined })} className={controlClass}>{PROGRESS_LABELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
    </div>
    <label className={label}>Nội dung tiến độ<textarea value={draft.progressText} maxLength={10000} onChange={(event) => onChange({ progressText: event.target.value, error: undefined })} className={`${controlClass} min-h-20`} /></label>
    {draft.reportStatus === "blocked" || draft.blockers ? <label className={label}>Vướng mắc<textarea value={draft.blockers} maxLength={10000} onChange={(event) => onChange({ blockers: event.target.value, error: undefined })} className={`${controlClass} min-h-14`} /></label> : null}
  </CardShell>;
}

function LeaveCard({ draft, onChange, onSend }: { draft: LeaveState; onChange: (patch: Partial<LeaveState>) => void; onSend: () => void }) {
  const label = "grid gap-1 text-xs font-semibold text-slate-600";
  const typeLabel = LEAVE_LABELS.find(([value]) => value === draft.leaveType)?.[1] ?? "Đơn nghỉ";
  return <CardShell title={typeLabel} status={draft.status} error={draft.error} sendLabel="Gửi đơn" onSend={onSend} onDismiss={() => onChange({ status: "dismissed" })}
    done={<>Đã gửi đơn {typeLabel.toLowerCase()} {viDate(draft.startDate)}{draft.endDate !== draft.startDate ? ` – ${viDate(draft.endDate)}` : ""}, đang chờ duyệt. <Link href="/attendance" className="font-semibold underline">Xem ở Chấm công</Link></>}>
    <label className={label}>Loại đơn<select value={draft.leaveType} onChange={(event) => onChange({ leaveType: event.target.value as LeaveDraft["leaveType"], error: undefined })} className={controlClass}>{LEAVE_LABELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
    <div className="grid grid-cols-2 gap-2">
      <label className={label}>Từ ngày<input type="date" value={draft.startDate} onChange={(event) => onChange({ startDate: event.target.value, error: undefined })} className={controlClass} /></label>
      <label className={label}>Buổi<select value={draft.startPeriod} onChange={(event) => onChange({ startPeriod: event.target.value as LeaveDraft["startPeriod"] })} className={controlClass}>{PERIOD_LABELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      <label className={label}>Đến ngày<input type="date" value={draft.endDate} min={draft.startDate} onChange={(event) => onChange({ endDate: event.target.value, error: undefined })} className={controlClass} /></label>
      <label className={label}>Buổi<select value={draft.endPeriod} onChange={(event) => onChange({ endPeriod: event.target.value as LeaveDraft["endPeriod"] })} className={controlClass}>{PERIOD_LABELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
    </div>
    <label className={label}>Lý do<textarea value={draft.reason} maxLength={1000} onChange={(event) => onChange({ reason: event.target.value, error: undefined })} className={`${controlClass} min-h-14`} /></label>
  </CardShell>;
}

const SUPPORT_CATEGORY_OPTIONS = Object.entries(SUPPORT_TICKET_CATEGORY_LABELS) as [SupportTicketCategory, string][];

function SupportCard({ draft, onChange, onSend }: { draft: SupportState; onChange: (patch: Partial<SupportState>) => void; onSend: () => void }) {
  const label = "grid gap-1 text-xs font-semibold text-slate-600";
  return <CardShell title="Gửi Admin xử lý" status={draft.status} error={draft.error} sendLabel="Gửi Admin" onSend={onSend} onDismiss={() => onChange({ status: "dismissed" })}
    done={<>Đã gửi ticket “{draft.title}” cho Admin. <Link href="/support-tickets" className="font-semibold underline">Theo dõi ở trang Ticket hỗ trợ</Link></>}>
    <label className={label}>Tiêu đề<input value={draft.title} maxLength={200} onChange={(event) => onChange({ title: event.target.value, error: undefined })} className={controlClass} /></label>
    <label className={label}>Loại<select value={draft.category} onChange={(event) => onChange({ category: event.target.value as SupportTicketCategory })} className={controlClass}>{SUPPORT_CATEGORY_OPTIONS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
    <label className={label}>Mô tả cho Admin<textarea value={draft.description} maxLength={4000} onChange={(event) => onChange({ description: event.target.value, error: undefined })} className={`${controlClass} min-h-20`} /></label>
  </CardShell>;
}

function TaskReportCard({ report, onChange, onDownload }: { report: ReportState; onChange: (patch: Partial<ReportState>) => void; onDownload: () => void }) {
  const locked = report.status === "sending";
  return <div className="w-full max-w-xl rounded-xl border border-orange-200 bg-white p-3 text-sm shadow-sm">
    <p className="font-semibold text-orange-900">Xuất báo cáo công việc</p>
    <fieldset disabled={locked} className="mt-2 grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Từ ngày<input type="date" value={report.period.from} max={report.period.to} onChange={(event) => onChange({ period: { ...report.period, from: event.target.value } })} className={controlClass} /></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Đến ngày<input type="date" value={report.period.to} min={report.period.from} onChange={(event) => onChange({ period: { ...report.period, to: event.target.value } })} className={controlClass} /></label>
      </div>
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Công việc đưa vào báo cáo</p>
        {report.tasks.length ? <ul className="mt-1 grid gap-1">{report.tasks.map((task) => <li key={task.id} className="flex items-start justify-between gap-2"><span>{task.title || "Công việc"}</span><button type="button" aria-label={`Bỏ ${task.title}`} onClick={() => onChange({ tasks: report.tasks.filter((item) => item.id !== task.id) })} className="rounded px-1.5 text-red-700 hover:bg-red-50">×</button></li>)}</ul> : <p className="mt-1 text-slate-600">Tất cả việc của bạn trong khoảng ngày trên.</p>}
      </div>
      <div className="grid gap-1.5">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Kế hoạch tuần sau ({viDate(report.planPeriod.from)} – {viDate(report.planPeriod.to)})</p>
        {report.plan.map((item, index) => <div key={index} className="flex gap-2"><input aria-label={`Kế hoạch ${index + 1}`} value={item.content} maxLength={1000} onChange={(event) => onChange({ plan: report.plan.map((row, rowIndex) => rowIndex === index ? { ...row, content: event.target.value } : row) })} className={controlClass} /><button type="button" aria-label={`Xoá kế hoạch ${index + 1}`} onClick={() => onChange({ plan: report.plan.filter((_, rowIndex) => rowIndex !== index) })} className="rounded-lg px-2 text-red-700 hover:bg-red-50">×</button></div>)}
        <button type="button" onClick={() => onChange({ plan: [...report.plan, { content: "", assignee: "", dueDate: "" }] })} className="justify-self-start text-xs font-semibold text-orange-800 hover:underline">+ Thêm dòng kế hoạch</button>
      </div>
    </fieldset>
    {report.error ? <p className="mt-2 text-xs font-semibold text-red-700">{report.error}</p> : null}
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" disabled={locked} onClick={onDownload} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{locked ? "Đang tạo file…" : "Tải file Word"}</button>
      {report.downloaded ? <span className="text-xs font-semibold text-emerald-700">Đã tải. Sửa và tải lại nếu cần.</span> : null}
    </div>
  </div>;
}

function QuickReportCard({ draft, onChange, onSave }: { draft: QuickState; onChange: (patch: Partial<QuickState>) => void; onSave: () => void }) {
  if (draft.status === "dismissed") return <p className="text-xs text-slate-500">Đã bỏ phiếu báo việc phát sinh.</p>;
  if (draft.status === "saved") return <div className="w-full max-w-xl rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
    Đã lưu {draft.rows.length} việc phát sinh: {draft.rows.map((row) => `“${row.title}”`).join(", ")}. <Link href="/tasks" className="font-semibold underline">Xem danh sách việc</Link>
  </div>;
  const locked = draft.status === "sending";
  const setRow = (index: number, patch: Partial<QuickReportDraftRow>) => onChange({ rows: draft.rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row), error: undefined });
  return <div className="w-full max-w-xl rounded-xl border border-orange-200 bg-white p-3 text-sm shadow-sm">
    <p className="mb-2 font-semibold text-orange-900">Phiếu nháp: Báo việc phát sinh <span className="font-normal text-slate-500">(chưa lưu)</span></p>
    <div className="grid gap-3">{draft.rows.map((row, index) => <fieldset key={index} disabled={locked} className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
      <label className="grid gap-1 text-xs font-semibold text-slate-600">Nội dung việc<input value={row.title} maxLength={500} onChange={(event) => setRow(index, { title: event.target.value })} className={controlClass} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Nhóm<select value={row.category} onChange={(event) => setRow(index, { category: event.target.value })} className={controlClass}>{QUICK_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Trạng thái<select value={row.status} onChange={(event) => { const status = event.target.value as QuickReportDraftRow["status"]; setRow(index, { status, completionDate: status === "done" ? row.completionDate ?? row.startDate : null }); }} className={controlClass}><option value="done">Hoàn thành</option><option value="in_progress">Đang xử lý</option></select></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Ngày bắt đầu<input type="date" value={row.startDate} onChange={(event) => setRow(index, { startDate: event.target.value })} className={controlClass} /></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Ngày hoàn thành<input type="date" value={row.completionDate ?? ""} disabled={row.status !== "done"} onChange={(event) => setRow(index, { completionDate: event.target.value })} className={`${controlClass} disabled:bg-slate-100`} /></label>
      </div>
      <label className="grid gap-1 text-xs font-semibold text-slate-600">Kết quả / ghi chú<textarea value={row.notes} maxLength={10000} onChange={(event) => setRow(index, { notes: event.target.value })} className={`${controlClass} min-h-16`} /></label>
    </fieldset>)}</div>
    {draft.error ? <p className="mt-2 text-xs font-semibold text-red-700">{draft.error}</p> : null}
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" disabled={locked} onClick={onSave} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{locked ? "Đang lưu…" : "Lưu việc phát sinh"}</button>
      <button type="button" disabled={locked} onClick={() => onChange({ status: "dismissed" })} className="rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700">Bỏ phiếu</button>
    </div>
  </div>;
}

function DraftCard({ draft, assigners, onChange, onAssign }: { draft: DraftState; assigners: Assigner[] | null; onChange: (patch: Partial<DraftState>) => void; onAssign: () => void }) {
  if (draft.status === "dismissed") return <p className="text-xs text-slate-500">Đã bỏ phiếu “{draft.title}”.</p>;
  if (draft.status === "assigned") return <div className="w-full max-w-xl rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
    Đã giao “{draft.title}” cho {draft.assigneeName}. {draft.taskId ? <Link href={`/tasks/${draft.taskId}`} className="font-semibold underline">Mở công việc</Link> : null}
  </div>;
  const locked = draft.status === "sending";
  return <div className="w-full max-w-xl rounded-xl border border-orange-200 bg-white p-3 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">Phiếu giao việc nháp</p>
    <div className="mt-2 grid gap-2">
      <label className="grid gap-1 text-xs font-semibold text-slate-600">Tên công việc<input value={draft.title} disabled={locked} maxLength={500} onChange={(event) => onChange({ title: event.target.value })} className={controlClass} /></label>
      <label className="grid gap-1 text-xs font-semibold text-slate-600">Yêu cầu (mỗi dòng một ý)<textarea value={draft.requirements.join("\n")} disabled={locked} rows={Math.min(6, Math.max(2, draft.requirements.length))} onChange={(event) => onChange({ requirements: event.target.value.split("\n") })} className={controlClass} /></label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Hạn<input type="date" value={draft.dueDate} disabled={locked} onChange={(event) => onChange({ dueDate: event.target.value })} className={controlClass} /></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Giờ<input type="time" value={draft.dueTime} disabled={locked} onChange={(event) => onChange({ dueTime: event.target.value })} className={controlClass} /></label>
        <label className="grid gap-1 text-xs font-semibold text-slate-600">Ưu tiên<select value={draft.priority} disabled={locked} onChange={(event) => onChange({ priority: event.target.value as DraftState["priority"] })} className={controlClass}>{Object.entries(PRIORITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <dl className="grid gap-1 rounded-lg bg-slate-50 p-2 text-sm">
        <Row label="Phòng ban">{draft.departmentName}</Row>
        <Row label="Người thực hiện">{draft.assigneeName}</Row>
        {draft.collaborators.length ? <Row label="Phối hợp">{draft.collaborators.map((item) => item.name).join(", ")}</Row> : null}
        {draft.watchers.length ? <Row label="Theo dõi thêm">{draft.watchers.map((item) => item.name).join(", ")}</Row> : null}
        <Row label="Người duyệt">{assigners ? "Người giao việc được chọn bên dưới" : "Anh/chị (người giao việc)"}</Row>
      </dl>
      {assigners ? <label className="grid gap-1 text-xs font-semibold text-slate-600">Người giao việc (admin nhập thay)<select value={draft.onBehalfOfId ?? ""} disabled={locked} onChange={(event) => onChange({ onBehalfOfId: event.target.value || undefined, error: undefined })} className={controlClass}><option value="">Chọn lãnh đạo giao việc</option>{assigners.map((person) => <option key={person.id} value={person.id}>{person.label}</option>)}</select></label> : null}
      {draft.error ? <p role="alert" className="text-sm text-red-700">{draft.error}</p> : null}
      <div className="flex gap-2">
        <button type="button" disabled={locked} onClick={onAssign} className="flex-1 rounded-lg bg-orange-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{locked ? "Đang giao…" : "Giao việc"}</button>
        <button type="button" disabled={locked} onClick={() => onChange({ status: "dismissed" })} className="rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Bỏ phiếu</button>
      </div>
    </div>
  </div>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex gap-2"><dt className="w-28 shrink-0 text-slate-500">{label}</dt><dd className="font-medium text-slate-900">{children}</dd></div>;
}

/** Minimal, safe Markdown: paragraphs, "-" / "1." lists, **bold** and internal links only. */
function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, index) => <li key={index}>{inline(item)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length} className="ml-5 list-decimal space-y-0.5">{items}</ol> : <ul key={blocks.length} className="ml-5 list-disc space-y-0.5">{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(<p key={blocks.length} className={heading ? "font-semibold" : undefined}>{inline(heading ? heading[1] : line)}</p>);
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    if (match[1]) {
      const href = match[2];
      parts.push(href.startsWith("/") && !href.startsWith("//")
        ? <Link key={parts.length} href={href} className="font-medium text-orange-700 underline">{match[1]}</Link>
        : match[1]);
    } else {
      parts.push(<strong key={parts.length}>{match[3]}</strong>);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
