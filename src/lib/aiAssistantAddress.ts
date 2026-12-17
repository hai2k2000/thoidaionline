import "server-only";

import { serverSupabase } from "@/lib/serverSupabase";
import { assistantAddress } from "@/lib/aiAssistantPolicy.mjs";

/** Đọc riêng cột giới tính trong hồ sơ nhân sự để trợ lý gọi đúng "anh"/"chị" + tên. */
export async function loadAssistantAddress(userId: string, fullName: string) {
  const { data } = await serverSupabase.from("employee_profiles").select("gender").eq("user_id", userId).maybeSingle();
  return assistantAddress(fullName, (data as { gender?: string | null } | null)?.gender ?? null);
}
