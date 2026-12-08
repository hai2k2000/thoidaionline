import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapRpcError } from "./rpcErrorMapping.ts";

const migration = readFileSync("supabase/migrations/20261208100000_reviewer_accepts_department_deputy_role.sql", "utf8");
const repository = readFileSync("src/lib/taskRepository.ts", "utf8");

test("reviewer trigger accepts Trưởng/Phó phòng by role, still within the task department", () => {
  assert.match(migration, /create or replace function public\.validate_task_report_recipient\(\)/);
  assert.match(migration, /v_job_title in \('truong_phong','pho_truong_phong'\)\s+or v_role in \('truong_phong','pho_truong_phong'\) then\s+if v_department is distinct from new\.department_id then/);
  assert.match(migration, /'Người duyệt phải là Trưởng hoặc Phó phòng\.' using errcode='42501'/);
});

test("assignment RPC failures keep the database message for error mapping", () => {
  assert.match(repository, /assign: \(actorId, input: AssignedTaskInput\) => assignmentMutation\(\s+"api_assign_task_v2"/);
  assert.match(repository, /await assignmentMutation<TaskAssignmentBatchResult>\(\s+"api_assign_task_batch_v1"/);
  assert.deepEqual(
    mapRpcError({ code: "42501", message: "Người duyệt phải là Trưởng hoặc Phó phòng." }),
    { code: "reviewer_leadership_required", status: 403 },
  );
});
