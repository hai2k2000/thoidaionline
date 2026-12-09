import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, readlinkSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyManifest } from "./verify-artifact-manifest.mjs";

const root = resolve(process.argv[2] || process.cwd());
// The runtime cache is created on first start; it is intentionally not an uploaded build requirement.
for (const path of [
  "scripts/production/push-dispatch-once.mjs",
  "scripts/production/progress-after-done-dryrun.sh",
  "scripts/production/progress-after-done-revert.sql",
  "scripts/production/progress-after-done-post.sql",
  "supabase/tests/progress_after_done_behaviour.sql", "scripts/production/push-notifications-dryrun.sh", "scripts/production/push-notifications-revert.sql", "scripts/production/attendance-view-all-leaders-revert.sql", "scripts/production/push-notifications-post.sql",
  "scripts/production/push-notifications-v2-dryrun.sh", "scripts/production/push-notifications-v2-post.sql", "scripts/production/push-notifications-v2-revert.sql", "supabase/tests/push_notifications_v2_behaviour.sql",
  "src/lib/push/dispatcher.mjs", "src/lib/push/fcm.mjs", "src/lib/push/subscription.mjs", "supabase/tests/push_notifications_behaviour.sql",
  "server.js", ".next/BUILD_ID", ".next/server/app-paths-manifest.json", ".next/static", "public", "start-standalone.mjs", "scripts/production/controlled-deploy-exception.mjs", "scripts/production/produce-rbac-readiness.mjs", "scripts/production/verify-rbac-disposable-restore.sh",
  "scripts/contract-smoke.mjs", "scripts/required-api-contracts.mjs", "scripts/production/browser-path-smoke.mjs", "src/lib/journalismScope.mjs",
  "required-route-manifest.json", "deploy/disk-guard.conf", "RELEASE_BASELINE_COMMIT", "MIGRATION_REFERENCE", ".release-meta", ".artifact-manifest.json", ".artifact-manifest.sha256",
]) assert.ok(existsSync(join(root, path)), `missing artifact path: ${path}`);
const smokeContracts = await import(pathToFileURL(join(root, "scripts", "required-api-contracts.mjs")));
assert.equal(smokeContracts.canUseJournalismForSmoke({ role_code: "admin", department_code: null, rbacPermissions: ["journalism.metadata.update"] }), true, "artifact Journalism allow policy mismatch");
assert.equal(smokeContracts.canUseJournalismForSmoke({ role_code: "admin", department_code: null, rbacPermissions: [] }), false, "artifact Journalism deny policy mismatch");
assert.equal(readFileSync(join(root, "RELEASE_BASELINE_COMMIT"), "utf8").trim(), "e501652e969900b97938acccd8f998df4e5d1873", "artifact baseline mismatch");
assert.deepEqual(readFileSync(join(root, "MIGRATION_REFERENCE"), "utf8").trim().split("\n"), [
  "supabase/migrations/20260924120000_task_approval_gates.sql",
  "supabase/migrations/20260924130000_task_assignment_semantics.sql",
  "supabase/migrations/20260926140000_department_plans_v2.sql",
  "supabase/migrations/20260926150000_department_plan_to_task_v1.sql",
  "supabase/migrations/20260926160000_department_plan_assignment_v2.sql",
  "supabase/migrations/20260925100000_journalism_self_registration.sql",
  "supabase/migrations/20260928140000_tbt_any_assignee.sql",
  "supabase/migrations/20260928140100_tbt_recurrence_without_manager.sql",
  "supabase/migrations/20260929110000_creator_only_task_edit_cancel.sql",
  "supabase/migrations/20261001120000_department_plan_quick_assign_v1.sql",
  "supabase/migrations/20261002130000_department_plan_real_multi_assignment_v2.sql",
  "supabase/migrations/20261003100000_department_period_plan_v2.sql",
  "supabase/migrations/20261003120000_department_plan_duplicate_guard.sql",
  "supabase/migrations/20261004100000_department_plan_saturday_friday.sql",
  "supabase/migrations/20261004110000_department_plan_friday_friday.sql",
  "supabase/migrations/20261015100000_rbac_v2_role_user_overrides.sql",
  "supabase/migrations/20261015110000_rbac_v2_scope_ambiguity_fix.sql",
  "supabase/migrations/20261015120000_quick_report_rpc_payload_compatibility.sql",
  "supabase/migrations/20261016100000_asset_locations.sql",
  "supabase/migrations/20261016110000_asset_locations_expansion.sql",
  "supabase/migrations/20261016120000_quick_report_rpc_payload_compatibility_fix.sql",
  "supabase/migrations/20261016120001_asset_locations_reclaim_liquidation.sql",
  "supabase/migrations/20261016130000_quick_report_completion_date_compatibility.sql",
  "supabase/migrations/20261017100000_database_management_v1_foundation.sql",
  "supabase/migrations/20261017101000_database_management_v1_catalog.sql",
  "supabase/migrations/20261017110000_database_management_v1_cp2b_optional_fields.sql",
  "supabase/migrations/20261017130000_database_management_v1_cp3_search_rpc.sql",
  "supabase/migrations/20261017140000_database_management_v1_cp3_search_security_fix.sql",
  "supabase/migrations/20261018100000_database_management_v1_cp3_search_rpc_identifier_fix.sql",
  "supabase/migrations/20261018120000_database_management_v1_cp3_search_scope_fix.sql",
  "supabase/migrations/20261018130000_database_management_v1_cp6_audit_outbox.sql",
  "supabase/migrations/20261019100000_asset_return_to_warehouse.sql",
  "supabase/migrations/20261020100000_database_management_v1_autocode.sql",
  "supabase/migrations/20261020110000_database_management_v1_idempotency.sql",
  "supabase/migrations/20261020130000_database_management_v1_language_groups.sql",
  "supabase/migrations/20261021100000_database_management_v1_filter_approval.sql",
  "supabase/migrations/20261027140000_database_management_v1_list_filters.sql",
  "supabase/migrations/20261027160000_database_management_v1_drop_source_person.sql",
  "supabase/migrations/20261028090000_database_management_v1_doan_the_types.sql",
  "supabase/migrations/20261028120000_database_management_v1_record_type_sort_order.sql",
  "supabase/migrations/20261023130000_database_management_v1_workflow_ambiguity_fix.sql",
  "supabase/migrations/20261024110000_database_management_v1_self_approval.sql",
  "supabase/migrations/20261027090000_anon_access_lockdown.sql",
  "supabase/migrations/20261027120000_h03_corrective_partial_objects.sql",
  "supabase/migrations/20261027120100_h03_batch_idempotency_lockdown.sql",
  "supabase/migrations/20261028100000_rbac_approval_permissions_v1.sql",
  "supabase/migrations/20261028150000_attendance_rbac_v1.sql",
  "supabase/migrations/20261028160000_attendance_late_exception_review.sql",
  "supabase/migrations/20261028170000_attendance_workday_adjustments.sql",
  "supabase/migrations/20261028180000_attendance_logs_drop_reviewer_fk.sql",
  "supabase/migrations/20261029120000_database_management_v1_department_visibility.sql",
  "supabase/migrations/20261030100000_record_approve_department_scope.sql",
  "supabase/migrations/20261031100000_database_management_v1_p2_search_hardening.sql",
  "supabase/migrations/20261102140000_database_management_v1_p2_restricted_groups.sql",
  "supabase/migrations/20261102160000_database_management_v1_p2_form_fields_fix.sql",
  "supabase/migrations/20261102100000_database_management_v1_noidung_forms.sql",
  "supabase/migrations/20261102170000_database_management_v1_to_tieng_viet_forms.sql",
  "supabase/migrations/20261102190000_database_management_v1_gopy_dot1_forms.sql",
  "supabase/migrations/20261103100000_database_management_v1_p3_tong_hop_subgroups.sql",
  "supabase/migrations/20261103120000_database_management_v1_doan_the_parent.sql",
  "supabase/migrations/20261103140000_database_management_v1_keywords_fix_remaining.sql",
  "supabase/migrations/20261125090000_announcement_images.sql",
  "supabase/migrations/20261103150000_role_cong_tac_vien.sql",
  "supabase/migrations/20261103160000_projects_v1.sql",
  "supabase/migrations/20261105140000_task_assignment_optional_deadline.sql",
  "supabase/migrations/20261105150000_task_assignment_on_behalf.sql",
  "supabase/migrations/20261103180000_projects_v1_1_deputy_library.sql",
  "supabase/migrations/20261103200000_projects_v1_2_permissions.sql",
  "supabase/migrations/20261104100000_asset_bulk_import.sql",
  "supabase/migrations/20261105100000_projects_reopen.sql",
  "supabase/migrations/20261105200000_project_cancelled_task_delete.sql",
  "supabase/migrations/20261105230000_collaborator_manager_watch.sql",
  "supabase/migrations/20261106100000_admin_edit_task_participants.sql",
  "supabase/migrations/20261106120000_task_list_deadline_sort.sql",
  "supabase/migrations/20261106130000_admin_task_attachment_delete.sql",
  "supabase/migrations/20261106150000_manager_deputy_watch_projects.sql",
  "supabase/migrations/20261106180000_event_assignment_all_staff.sql",
  "supabase/migrations/20261106200000_leader_edit_personal_events.sql",
  "supabase/migrations/20261106210000_edit_completed_event_assignment.sql",
  "supabase/migrations/20261107100000_push_notifications.sql",
  "supabase/migrations/20261107120000_push_notifications_v2.sql",
  "supabase/migrations/20261107140000_admin_edit_project_task_status.sql",
  "supabase/migrations/20261108090000_announcements_shared_library.sql",
  "supabase/migrations/20261108090100_announcements_shared_library_seed.sql",
  "supabase/migrations/20261108100000_announcement_department_scope.sql",
  "supabase/migrations/20261108100100_announcement_permission_label.sql",
  "supabase/migrations/20261108110000_attendance_view_all_leaders.sql",
  "supabase/migrations/20261109120000_self_approve_personal_plans.sql",
  "supabase/migrations/20261110100000_database_management_v1_status_field_options.sql",
  "supabase/migrations/20261110120000_task_link_attachments.sql",
  "supabase/migrations/20261112100000_database_management_v1_hop_dong_nguoi_thuc_hien.sql",
  "supabase/migrations/20261031140000_duty_roster_status_fix.sql",
  "supabase/migrations/20261027090100_storage_anon_lockdown.sql",
  "supabase/migrations/20261112140000_allow_legacy_office_uploads.sql",
  "supabase/migrations/20261112140100_legacy_office_metadata_validation.sql",
  "supabase/migrations/20261113100000_progress_report_after_done.sql",
  "supabase/migrations/20261116100000_database_management_v1_hop_dong_phu_trach.sql",
  "supabase/migrations/20261116140000_database_management_v1_hop_dong_show_nguoi_thuc_hien.sql",
  "supabase/migrations/20261125100000_database_management_v1_dao_tao_type.sql",
  "supabase/migrations/20261125110000_database_management_v1_unapprove.sql",
  "supabase/migrations/20261127100000_database_management_v1_dao_tao_record_code.sql",
  "supabase/migrations/20261127130000_database_management_v1_media_group.sql",
  "supabase/migrations/20261127140000_database_management_v1_link_titles.sql",
  "supabase/migrations/20261127150000_database_management_v1_category_editors.sql",
  "supabase/migrations/20261130100000_database_management_v1_search_fold_relevance.sql",
  "supabase/migrations/20261130120000_database_management_v1_search_all_fields.sql",
  "supabase/migrations/20261203100000_database_management_v1_thanh_toan_phu_trach.sql",
  "supabase/migrations/20261209100000_database_management_v1_hop_dong_them_thuy_linh.sql",
], "artifact migration mismatch");
const releaseMeta = readFileSync(join(root, ".release-meta"), "utf8");
assert.match(releaseMeta, /protection=managed/);
assert.match(releaseMeta, /build_verification=production-like-env-build-pass/);
assert.match(releaseMeta, /^env_model=(?:symlink:.+|runtime-injected)$/m);
assert.match(releaseMeta, /^build_config=(?:ci-placeholder|canonical-public)$/m);
assert.match(releaseMeta, /^rbac_v2=(?:supported|legacy)$/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261015110000_rbac_v2_scope_ambiguity_fix\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261015120000_quick_report_rpc_payload_compatibility\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261016100000_asset_locations\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261016120000_quick_report_rpc_payload_compatibility_fix\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261016130000_quick_report_completion_date_compatibility\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261020130000_database_management_v1_language_groups\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261024110000_database_management_v1_self_approval\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261102100000_database_management_v1_noidung_forms\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261102170000_database_management_v1_to_tieng_viet_forms\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261102190000_database_management_v1_gopy_dot1_forms\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261103100000_database_management_v1_p3_tong_hop_subgroups\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261103120000_database_management_v1_doan_the_parent\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261103140000_database_management_v1_keywords_fix_remaining\.sql(?:,|$)/m);
assert.match(releaseMeta, /(?:^|,)supabase\/migrations\/20261125090000_announcement_images\.sql(?:,|$)/m);
for (const field of ["build_id=", "commit=", "branch=", "created_at=", "source_worktree=", "local_head=", "remote_head=", "artifact_source_commit=", "metadata_commit=", "current_production_parent=", "integration_branch=", "integration_baseline=", "contract_suite=", "risk_class=", "risk_test_evidence=", "risk_reason="]) assert.match(releaseMeta, new RegExp(`^${field}[^\\n]+`, "m"));
const routes = JSON.parse(readFileSync(join(root, "required-route-manifest.json"), "utf8"));
const appPaths = JSON.parse(readFileSync(join(root, ".next/server/app-paths-manifest.json"), "utf8"));
for (const { routePath, sourcePath } of routes) assert.ok(Object.hasOwn(appPaths, `${routePath}/${sourcePath?.endsWith("/route.ts") ? "route" : "page"}`), `missing artifact route: ${routePath}`);
const envModel = releaseMeta.match(/^env_model=(.+)$/m)?.[1];
const buildConfig = releaseMeta.match(/^build_config=(.+)$/m)?.[1];
assert.ok(envModel, "artifact environment model is missing");
assert.ok(buildConfig, "artifact build config is missing");
if (buildConfig === "canonical-public") {
  const suspicious = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) {
        const text = readFileSync(path, "utf8");
        if (text.includes("https://ci.invalid/") || text.includes("ci-anon-key-placeholder")) suspicious.push(path);
      }
    }
  };
  for (const path of ["server.js", ".next", "public"]) {
    const candidate = join(root, path);
    if (existsSync(candidate) && lstatSync(candidate).isDirectory()) visit(candidate);
    else if (existsSync(candidate)) {
      const text = readFileSync(candidate, "utf8");
      if (text.includes("https://ci.invalid/") || text.includes("ci-anon-key-placeholder")) suspicious.push(candidate);
    }
  }
  assert.deepEqual(suspicious, [], "canonical-public artifact contains CI Supabase placeholders");
}
const metadata = Object.fromEntries(releaseMeta.split(/\r?\n/).filter(Boolean).map((line) => {
  const index = line.indexOf("=");
  return [line.slice(0, index), line.slice(index + 1)];
}));
const deploymentProfile = metadata.deployment_profile || "default-local-to-target";
assert.ok(["default-local-to-target", "thoidai-work-vps-first"].includes(deploymentProfile), "invalid deployment profile");
assert.ok(["low", "high"].includes(metadata.risk_class), "invalid artifact risk class");
assert.ok(["automated-tests-pass", "missing-or-invalid"].includes(metadata.risk_test_evidence), "invalid artifact risk evidence");
if (metadata.risk_class === "low") assert.equal(metadata.risk_test_evidence, "automated-tests-pass", "low-risk artifact lacks automated test evidence");
for (const field of ["commit", "local_head", "remote_head", "artifact_source_commit", "metadata_commit", "integration_baseline"]) {
  assert.match(metadata[field] || "", /^[0-9a-f]{40}$/i, `invalid provenance SHA: ${field}`);
}
for (const field of ["local_head", "remote_head", "artifact_source_commit", "metadata_commit"]) assert.equal(metadata[field], metadata.commit, `provenance mismatch: ${field}`);
if (deploymentProfile !== "thoidai-work-vps-first") {
  assert.equal(metadata.integration_branch, "integration/production", "artifact integration branch mismatch");
}
for (const name of [".env.local", ".env.production"]) {
  const path = join(root, name);
  if (envModel.startsWith("symlink:")) {
    assert.ok(lstatSync(path).isSymbolicLink(), `${name} must remain a symlink`);
    assert.ok(readlinkSync(path), `${name} symlink target is empty`);
  } else {
    assert.equal(envModel, "runtime-injected", "unsupported artifact environment model");
    assert.equal(existsSync(path), false, `${name} must not be packaged in an external artifact`);
  }
}
await verifyManifest(root);
console.log("standalone-artifact: PASS");
