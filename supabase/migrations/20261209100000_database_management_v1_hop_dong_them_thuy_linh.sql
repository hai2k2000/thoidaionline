begin;

-- Phòng Truyền thông / Hợp đồng nghiệp vụ: thêm "Nguyễn Thùy Linh" vào danh sách chọn của
-- "Người phụ trách" (responsible_person) và "Người thực hiện" (nguoi_thuc_hien), qua validation.extraPeople.
-- Bỏ qua nếu chị đã có tài khoản đang hoạt động (khi đó tên đã có sẵn trong danh sách nhân sự, tránh hiện 2 lần).
update public.db_form_fields f
set validation = jsonb_set(
      coalesce(f.validation, '{}'::jsonb),
      '{extraPeople}',
      coalesce(f.validation->'extraPeople', '[]'::jsonb) || '["Nguyễn Thùy Linh"]'::jsonb)
from public.db_form_definitions d
join public.db_record_types t on t.id = d.record_type_id and t.code = 'hop_dong_nghiep_vu'
where f.form_definition_id = d.id and d.status = 'published'
  and f.field_key in ('responsible_person', 'nguoi_thuc_hien')
  and not coalesce(f.validation->'extraPeople', '[]'::jsonb) ? 'Nguyễn Thùy Linh'
  and not exists (
    select 1 from public.staff_users s
    where s.active and lower(normalize(s.full_name, NFC)) in ('nguyễn thùy linh', 'nguyễn thuỳ linh')
  );

do $assert$
begin
  if (
    select count(*) from public.db_form_fields f
    join public.db_form_definitions d on d.id = f.form_definition_id and d.status = 'published'
    join public.db_record_types t on t.id = d.record_type_id and t.code = 'hop_dong_nghiep_vu'
    where f.field_key in ('responsible_person', 'nguoi_thuc_hien')
      and (f.validation->'extraPeople' ? 'Nguyễn Thùy Linh'
        or exists (select 1 from public.staff_users s where s.active and lower(normalize(s.full_name, NFC)) in ('nguyễn thùy linh', 'nguyễn thuỳ linh')))
  ) <> 2 then raise exception 'Nguyễn Thùy Linh missing from hop_dong_nghiep_vu person pickers'; end if;
end
$assert$;

notify pgrst, 'reload schema';

commit;
