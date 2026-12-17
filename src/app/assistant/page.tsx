import { redirect } from "next/navigation";
import AiAssistantShell from "@/components/AiAssistantShell";
import { getSessionUser } from "@/lib/serverSession";
import { canUseAiAssistant } from "@/lib/aiAssistantPolicy.mjs";

export default async function AssistantPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canUseAiAssistant(user.role_code)) redirect("/tasks");
  return <AiAssistantShell userLabel={user.full_name} isAdmin={user.role_code === "admin"} />;
}
