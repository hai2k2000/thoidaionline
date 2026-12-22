# Trợ lý AI (Thời Đại Work): quy tắc bắt buộc

Áp dụng cho mọi thay đổi liên quan Trợ lý AI và mọi agent AI gắn vào hệ thống này.

1. **Mặc định chỉ chat, không đọc tệp.** Trợ lý chỉ đọc Word, Excel, ảnh hoặc PDF khi Admin bật đúng loại tệp đó trong mục Cài đặt AI ở trang `/ai-assistant-admin` (cột `ai_assistant_settings.allowed_file_types`, mặc định rỗng).
   - Máy chủ chặn tệp chưa được bật trong `POST /api/assistant/chat` (mã `file_not_allowed`).
   - Khung chat ẩn nút đính kèm khi chưa bật loại nào.
   - Không thêm cách đọc tệp nào khác (công cụ, URL, kéo thả) mà bỏ qua cài đặt này.
2. **AI không tự ghi.** Mọi thao tác ghi (giao việc, báo cáo, xin nghỉ, ticket) là phiếu nháp. Người dùng bấm thì mới lưu.
3. **Nhân viên (scope self) chỉ thấy dữ liệu của chính mình.** Không đưa CCCD, địa chỉ, ngày sinh hay số điện thoại vào công cụ.
4. **Bộ nhớ và ticket không lưu thông tin nhạy cảm.** Số giấy tờ, số điện thoại và mật khẩu được chặn hoặc che.
5. **Chi phí:** có hạn mức lượt hỏi mỗi ngày và ngân sách tháng (trang Admin). Câu hỏi ngoài công việc của tòa soạn bị từ chối ngắn gọn.
6. **Không đặt API key trong mã hay trong chat.** Key nằm trong env trên VPS.
7. **Đọc thành tiếng (Google Cloud TTS) tắt mặc định.** Chỉ bật khi đặt `GOOGLE_TTS_API_KEY` trong env (tuỳ chọn `GOOGLE_TTS_VOICE`, giọng `vi-VN-*`). Chưa có khoá thì không hiện nút loa và `POST /api/assistant/speech` trả 503. Mỗi lần đọc ghi số ký tự vào `audit_logs` (entity_type `speech`) để theo dõi chi phí.

Các file chính:
- `src/lib/aiAssistantAgent.ts`: prompt và vòng gọi công cụ.
- `src/lib/aiAssistantTools.ts`: các công cụ.
- `src/lib/aiAssistantPolicy.mjs`: quy tắc và kiểm tra dữ liệu.
- `src/lib/aiAssistantAttachment.ts`: đọc tệp.
- `src/lib/aiAssistantLimits.ts`: hạn mức và cài đặt.
- `src/components/AiAssistantShell.tsx`: khung chat.
- `src/lib/aiAssistantSpeech.mjs`, `src/app/api/assistant/speech/route.ts`: đọc thành tiếng.

## Trợ lý AI trong app điện thoại (Android)

App `mobile/thoidai_work_flutter` mở web trong WebView nên Trợ lý AI hiện như trên web (mặc định dạng bong bóng).
WebView Android không nhận giọng nói được, nên từ bản app 1.0.6 nút micro gọi sang micro của app:
trang thấy `window.__tdNativeSpeech` thì gọi `flutter_inappwebview.callHandler("tdSpeechStart")`
(chữ tạm đổ về qua `window.__tdSpeechPartial`), bấm lại thì gọi `tdSpeechStop`. App cần quyền RECORD_AUDIO;
người dùng tự cho phép khi app hỏi lần đầu. Bản app cũ không có cờ này thì nút micro ẩn như trước.
