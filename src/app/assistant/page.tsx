import { redirect } from "next/navigation";
import AiAssistantShell from "@/components/AiAssistantShell";
import { getSessionUser } from "@/lib/serverSession";
import { canUseAiAssistant } from "@/lib/aiAssistantPolicy.mjs";
import { loadAssistantAddress } from "@/lib/aiAssistantAddress";

export default async function AssistantPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canUseAiAssistant(user.role_code)) redirect("/tasks");
  const address = await loadAssistantAddress(user.id, user.full_name);
  return <AiAssistantShell userLabel={user.full_name} address={address} isAdmin={user.role_code === "admin"} />;
}
