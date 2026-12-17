import "server-only";

import { serverSupabase } from "@/lib/serverSupabase";
import { assistantAddress } from "@/lib/aiAssistantPolicy.mjs";

/** Đọc riêng cột giới tính trong hồ sơ nhân sự để trợ lý gọi đúng "anh"/"chị" + tên. */
export async function loadAssistantAddress(userId: string, fullName: string) {
  // Giới tính đặt ở Cài đặt nhân viên (staff_users) được ưu tiên, sau đó tới hồ sơ nhân sự.
  const [staff, profile] = await Promise.all([
    serverSupabase.from("staff_users").select("gender").eq("id", userId).maybeSingle(),
    serverSupabase.from("employee_profiles").select("gender").eq("user_id", userId).maybeSingle(),
  ]);
  const gender = (staff.data as { gender?: string | null } | null)?.gender ?? (profile.data as { gender?: string | null } | null)?.gender ?? null;
  return assistantAddress(fullName, gender);
}
