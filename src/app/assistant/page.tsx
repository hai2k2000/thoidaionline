import { redirect } from "next/navigation";
import AiAssistantShell from "@/components/AiAssistantShell";
import { getSessionUser } from "@/lib/serverSession";
import { assistantScope } from "@/lib/aiAssistantPolicy.mjs";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { loadAssistantAddress } from "@/lib/aiAssistantAddress";

export default async function AssistantPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!await userCanUseAiAssistant(user)) redirect("/tasks");
  const address = await loadAssistantAddress(user.id, user.full_name);
  return <AiAssistantShell userLabel={user.full_name} address={address} isAdmin={user.role_code === "admin"} scope={assistantScope(user.role_code)} />;
}
