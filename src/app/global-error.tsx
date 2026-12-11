"use client";

// Replaces the root layout when it fails, so it cannot rely on globals.css.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <html lang="vi">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", background: "#f8fafc", color: "#0f172a" }}>
        <title>Thời Đại Work</title>
        <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <section role="alert" style={{ maxWidth: 420, width: "100%", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 24, textAlign: "center" }}>
            <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Hệ thống đang gặp sự cố</h1>
            <p style={{ fontSize: 14, color: "#475569", margin: 0 }}>Bạn thử tải lại trang sau ít phút. Nếu vẫn lỗi, hãy báo quản trị kèm mã lỗi bên dưới.</p>
            {digest ? <p style={{ fontFamily: "monospace", fontSize: 12, color: "#64748b" }}>Mã lỗi: {digest}</p> : null}
            <button type="button" onClick={() => retry()} style={{ marginTop: 16, minHeight: 44, padding: "8px 16px", border: 0, borderRadius: 8, background: "#c2410c", color: "#fff", fontWeight: 600, cursor: "pointer" }}>Thử lại</button>
          </section>
        </main>
      </body>
    </html>
  );
}
