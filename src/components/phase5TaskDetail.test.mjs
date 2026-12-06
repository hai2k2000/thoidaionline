import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("Phase 5 task detail is server-scoped and keeps secondary content in the right sidebar", () => {
  const page = read("../app/tasks/[id]/page.tsx");
  const shell = read("../components/TaskDetailShell.tsx");
  assert.match(page, /getSessionUser/);
  assert.match(page, /taskRepository\.detail/);
  assert.match(page, /canTaskAction/);
  assert.doesNotMatch(page, /"use client"/);
  assert.doesNotMatch(page, /@\/lib\/supabase/);
  const sections = ["Thông tin chung", "Tổng quan", "Yêu cầu công việc", "Chấm điểm hoàn thành", "Trao đổi", "Đính kèm", "Lịch sử"];
  for (const section of sections) assert.ok(shell.includes(section), `${section} must remain reachable`);
  assert.doesNotMatch(shell, /role="tablist"|task-panel-progress|task-panel-history/);
  assert.match(shell, /<section aria-label="Tổng quan"/);
  assert.match(shell, /<Section title="Yêu cầu công việc">/);
  assert.match(shell, /<Section title="Chấm điểm hoàn thành">/);
  assert.match(shell, /<summary className="[^"]*\bsticky [^"]*">Lịch sử/);
});

test("structured progress and workflow controls never use progress percent", () => {
  const shell = read("../components/TaskDetailShell.tsx");
  assert.match(shell, /reportedOn/);
  assert.match(shell, /reportStatus/);
  assert.match(shell, /progressText/);
  assert.match(shell, /blockers/);
  assert.doesNotMatch(shell, /progress_percent|newProgress|type="range"/);
  assert.match(shell, /pending_review/);
  assert.match(shell, /Trả lại/);
  assert.match(shell, /Hủy/);
});

test("Phase 5 routes are thin same-origin task handlers", () => {
  for (const path of [
    "../app/api/tasks/[id]/progress-reports/route.ts",
    "../app/api/tasks/[id]/submit-completion/route.ts",
    "../app/api/tasks/[id]/review-completion/route.ts",
    "../app/api/tasks/[id]/cancel-assigned/route.ts",
    "../app/api/tasks/[id]/deadline-assigned/route.ts",
    "../app/api/tasks/[id]/attachments/route.ts",
    "../app/api/tasks/[id]/attachments/[attachmentId]/route.ts",
  ]) {
    const route = read(path);
    assert.match(route, /taskHandlers/);
    assert.doesNotMatch(route, /@\/lib\/supabase/);
  }
});

test("private attachments stream through the server task route", () => {
  const wiring = read("../lib/taskHandlers.ts");
  const factory = read("../lib/taskHandlerFactory.ts");
  const repository = read("../lib/taskRepository.ts");
  const shell = read("../components/TaskDetailShell.tsx");
  assert.match(wiring, /serverSupabase\.storage\.from\("task-private"\)/);
  assert.match(wiring, /privateAttachments\.download\(path/);
  assert.doesNotMatch(wiring, /createSignedUrl/);
  assert.doesNotMatch(factory, /createSignedUrl/);
  assert.doesNotMatch(wiring, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(wiring + factory, /signPrivateAttachment/);
  assert.match(factory, /deps\.downloadPrivateAttachment\(metadata\.storage_path/);
  assert.match(factory, /import \{ taskAttachmentHeaders, taskAttachmentRange \} from "\.\/taskAttachmentResponse\.mjs"/);
  assert.match(factory, /const headers = taskAttachmentHeaders\(metadata, /);
  assert.match(factory, /new Response\(data\.stream\(\), \{ status: range \? 206 : 200, headers \}\)/);
  assert.match(factory, /await deps\.removePrivateAttachment\(storagePath\)/);
  assert.match(repository, /\.eq\("task_id", taskId\)\.eq\("id", attachmentId\)\.is\("deleted_at", null\)\.maybeSingle\(\)/);
  assert.match(shell, /window\.open\(`\/api\/tasks\/\$\{task\.id\}\/attachments\/\$\{id\}\?disposition=attachment`/);
});

test("Phase 5 migration is additive, audited and creates a private bucket", () => {
  const migration = read("../../supabase/migrations/20260817070000_phase5_task_detail_workflow.sql");
  assert.doesNotMatch(migration, /\b(?:drop|truncate|delete\s+from)\b/i);
  assert.match(migration, /task_progress_reports/);
  assert.match(migration, /task_status_events/);
  assert.match(migration, /task_deadline_history/);
  assert.match(migration, /task_attachments/);
  assert.match(migration, /audit_logs/);
  assert.match(migration, /'task-private'/);
  assert.match(migration, /public=false/);
  assert.match(migration, /from public,anon,authenticated/);
});
