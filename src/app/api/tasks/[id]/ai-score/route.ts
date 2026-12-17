import { taskHandlers } from "@/lib/taskHandlers";

type Context = { params: Promise<{ id: string }> };

export const maxDuration = 120;

export async function POST(request: Request, context: Context) {
  return taskHandlers.suggestCompletionScore(request, (await context.params).id);
}
