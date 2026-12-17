import { contentDisposition } from "@/lib/contentDisposition.mjs";
import { apiError, readJsonObject, requireMutationActor } from "@/lib/serverApi";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { normalizeWeeklyReportContent } from "@/lib/aiAssistantPolicy.mjs";
import { serverSupabase } from "@/lib/serverSupabase";
import { exportPersonalWeeklyReportDocx, personalWeeklyReportDocxFilename } from "@/lib/personalWeeklyReportDocx";
import type { PersonalWeeklyReportLoad } from "@/lib/personalWeeklyReportRepository";

export const dynamic = "force-dynamic";

/**
 * Xuất file Word "Kế hoạch công tác tuần" từ bản nháp trợ lý soạn (người dùng đã xem/sửa).
 * Không ghi vào hệ thống; họ tên, phòng, chức danh lấy từ tài khoản đang đăng nhập.
 */
export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!userCanUseAiAssistant(actor)) return apiError("forbidden", 403);
  const body = await readJsonObject(request);
  const result = normalizeWeeklyReportContent(body);
  if (!result.ok) return apiError("invalid_request", 400);
  const { content } = result;
  const { data } = await serverSupabase.from("staff_users")
    .select("full_name,job_titles(name),departments!staff_users_department_id_fkey(name)")
    .eq("id", actor.id).maybeSingle();
  const profile = (data ?? {}) as { full_name?: string; job_titles?: { name?: string } | null; departments?: { name?: string } | null };
  const fullName = profile.full_name ?? actor.full_name;
  const viewModel = {
    period: { current: content.period, next: content.nextPeriod },
    employee: {
      full_name: fullName,
      department_name: profile.departments?.name ?? "",
      job_title_name: profile.job_titles?.name ?? "",
      external_work: content.externalWork,
      leave: content.leave,
    },
    currentRows: content.currentRows.map((row) => ({ title: row.title, resultText: row.result, resultNote: row.note })),
    nextRows: content.nextRows.map((row) => ({ title: row.title })),
    proposals: [],
    difficulties: content.difficulties,
  } as unknown as PersonalWeeklyReportLoad;
  const buffer = await exportPersonalWeeklyReportDocx(viewModel);
  await serverSupabase.from("audit_logs").insert({
    actor_id: actor.id,
    module: "ai_assistant",
    entity_type: "weekly_report",
    action: "export_docx",
    new_data: { period: content.period, rows: content.currentRows.length, next: content.nextRows.length },
  });
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": contentDisposition(personalWeeklyReportDocxFilename(fullName, content.period)),
      "Cache-Control": "private, no-store",
    },
  });
}
