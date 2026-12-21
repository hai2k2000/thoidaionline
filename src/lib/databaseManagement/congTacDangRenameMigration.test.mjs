import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync("supabase/migrations/20261221100000_database_management_v1_cong_tac_dang_rename.sql", "utf8");
const revert = readFileSync("scripts/production/database-management-cong-tac-dang-rename-revert.sql", "utf8");

test("cong tac dang rename migration carries the approved 12 names", () => {
  assert.equal((migration.match(/^begin;$/gim) ?? []).length, 1);
  assert.equal((migration.match(/^commit;$/gim) ?? []).length, 1);
  for (const name of [
    "Hồ sơ kết nạp đảng viên và chuyển sinh hoạt",
    "Biên bản sinh hoạt Chi bộ",
    "Kiểm tra, giám sát Chi bộ phục vụ cấp trên",
    "Kiểm tra, giám sát đảng viên",
    "Văn bản chỉ đạo của cấp trên",
    "Hồ sơ đại hội chi bộ các nhiệm kỳ",
    "Các văn bản định kỳ hằng năm",
    "Hồ sơ tổng kết",
    "Kế hoạch học tập Hồ Chí Minh",
    "Báo cáo định kỳ, sơ kết, tổng kết và phát sinh",
    "Chương trình hành động",
    "Hồ sơ tham dự các cuộc thi",
  ]) assert.ok(migration.includes(`'${name}'`), name);
  assert.match(migration, /set active = false[\s\S]*'dang_phat_trien_ket_nap', 'dang_danh_gia_xep_loai'/);
  assert.doesNotMatch(migration, /delete from/i);
  assert.match(migration, /coalesce\(max\(version\), 0\) \+ 1/);
  assert.match(migration, /published source form missing/);
  assert.doesNotMatch(migration, /insert into public\.db_form_fields\s*(?!\(\s*form_definition_id,)/i);
  assert.doesNotMatch(migration, /\uFFFD|Ã|\?[a-zà-ỹ]/u);
});

test("cong tac dang rename revert restores old names without deleting records", () => {
  assert.ok(revert.includes("'Phát triển Đảng, kết nạp và chuyển sinh hoạt'"));
  assert.ok(revert.includes("'Đánh giá, xếp loại tổ chức đảng và đảng viên hằng năm'"));
  assert.match(revert, /status = 'retired'/);
  assert.doesNotMatch(revert, /delete from/i);
});
