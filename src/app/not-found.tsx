import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700">Thời Đại Work</p>
        <h1 className="mt-2 text-xl font-bold text-slate-950">Không tìm thấy trang</h1>
        <p className="mt-2 text-sm text-slate-600">Đường dẫn có thể đã thay đổi, hoặc nội dung này không còn nữa.</p>
        <div className="mt-5 flex justify-center">
          <Link href="/" className="inline-flex min-h-11 items-center rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-800">Về trang chủ</Link>
        </div>
      </section>
    </main>
  );
}
