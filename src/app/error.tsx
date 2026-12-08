"use client";

import Link from "next/link";

// Shown when a page throws while rendering. Server errors arrive with a
// generic message and a digest that matches the server log line written by
// onRequestError in src/instrumentation.ts.
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4 py-10">
      <section role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700">Thời Đại Work</p>
        <h1 className="mt-2 text-xl font-bold text-slate-950">Trang này đang gặp sự cố</h1>
        <p className="mt-2 text-sm text-slate-600">Dữ liệu của bạn không bị ảnh hưởng. Bạn thử tải lại trang; nếu vẫn lỗi, hãy báo quản trị kèm mã lỗi bên dưới.</p>
        {digest ? <p className="mt-3 font-mono text-xs text-slate-500">Mã lỗi: {digest}</p> : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => retry()} className="min-h-11 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-800">Thử lại</button>
          <Link href="/" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Về trang chủ</Link>
        </div>
      </section>
    </main>
  );
}
