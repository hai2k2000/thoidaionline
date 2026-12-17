import "server-only";

import { stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import os from "node:os";
import { serverSupabase } from "@/lib/serverSupabase";
import { getReleaseLabel } from "@/lib/releaseBuild.mjs";
import { loadAiSettings, monthCostUsd, vietnamDayStart } from "@/lib/aiAssistantLimits";
import { supportTicketSummary } from "@/lib/supportTicketRepository";

const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;
const hours = (seconds: number) => Math.round(seconds / 360) / 10;

/** Tình trạng phần mềm cho Admin hỏi qua Trợ lý AI. Chỉ đọc số liệu, không thay đổi gì. */
export async function loadSystemStatus() {
  const since24h = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const [release, buildFile, disk, settings, monthCost, tickets, aiToday, aiErrors, activeToday] = await Promise.all([
    getReleaseLabel().catch(() => null),
    stat(join(process.cwd(), ".next", "BUILD_ID")).catch(() => null),
    statfs(process.cwd()).catch(() => null),
    loadAiSettings().catch(() => null),
    monthCostUsd().catch(() => null),
    supportTicketSummary().catch(() => null),
    serverSupabase.from("audit_logs").select("id", { count: "exact", head: true }).eq("module", "ai_assistant").eq("entity_type", "chat").gte("created_at", vietnamDayStart()),
    serverSupabase.from("audit_logs").select("action,created_at").eq("module", "ai_assistant").eq("entity_type", "chat").like("action", "error:%").gte("created_at", since24h).order("created_at", { ascending: false }).limit(50),
    serverSupabase.from("audit_logs").select("actor_id").gte("created_at", vietnamDayStart()).limit(5000),
  ]);
  const errorRows = (aiErrors.data ?? []) as { action: string; created_at: string }[];
  const errorKinds = errorRows.reduce<Record<string, number>>((sum, row) => ({ ...sum, [row.action.slice(6)]: (sum[row.action.slice(6)] ?? 0) + 1 }), {});
  const budget = settings?.monthly_budget_usd ?? null;
  const totalMem = os.totalmem();
  return {
    phan_mem: {
      phien_ban: release,
      cap_nhat_luc: buildFile ? buildFile.mtime.toISOString() : null,
      chay_lien_tuc_gio: hours(process.uptime()),
    },
    may_chu: {
      o_dia_con_trong_gb: disk ? gb(disk.bavail * disk.bsize) : null,
      o_dia_tong_gb: disk ? gb(disk.blocks * disk.bsize) : null,
      ram_con_trong_phan_tram: totalMem ? Math.round((os.freemem() / totalMem) * 100) : null,
      tai_cpu_1_phut: Math.round(os.loadavg()[0] * 100) / 100,
      so_nhan_cpu: os.cpus().length,
      bo_nho_ung_dung_mb: Math.round(process.memoryUsage().rss / 1024 ** 2),
    },
    nguoi_dung: {
      so_nguoi_co_thao_tac_hom_nay: activeToday.error ? null : new Set(((activeToday.data ?? []) as { actor_id: string | null }[]).map((row) => row.actor_id).filter(Boolean)).size,
    },
    tro_ly_ai: {
      luot_hoi_hom_nay: aiToday.error ? null : aiToday.count ?? 0,
      loi_24_gio: errorRows.length,
      loai_loi_24_gio: errorKinds,
      chi_phi_thang_usd: monthCost === null ? null : Math.round(monthCost * 100) / 100,
      ngan_sach_thang_usd: budget,
      phan_tram_ngan_sach: budget && monthCost !== null ? Math.round((monthCost / budget) * 100) : null,
    },
    ticket_ho_tro: tickets ?? "Chưa có bảng ticket trên máy chủ (chưa chạy migration).",
    ghi_chu: "Số liệu đọc lúc hỏi. Máy chủ = máy đang chạy ứng dụng. Lỗi Trợ lý AI lấy từ nhật ký; lỗi khác của máy chủ xem trong log dịch vụ.",
  };
}
