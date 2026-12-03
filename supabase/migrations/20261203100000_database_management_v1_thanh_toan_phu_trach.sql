begin;

-- Phòng Truyền thông / Nhóm tài liệu thanh toán/quyết toán tham chiếu:
-- "Người phụ trách" = nhân sự đang hoạt động + Trần Thị Nhị (chưa có tài khoản), qua validation.extraPeople.
update public.db_form_fields f
set validation = coalesce(f.validation, '{}'::jsonb) || '{"extraPeople":["Trần Thị Nhị"]}'::jsonb
from public.db_form_definitions d
join public.db_record_types t on t.id = d.record_type_id and t.code = 'tham_chieu_thanh_toan_quyet_toan'
where f.form_definition_id = d.id and d.status = 'published' and f.field_key = 'responsible_person';

do $assert$
begin
  if not exists (
    select 1 from public.db_form_fields f
    join public.db_form_definitions d on d.id = f.form_definition_id and d.status = 'published'
    join public.db_record_types t on t.id = d.record_type_id and t.code = 'tham_chieu_thanh_toan_quyet_toan'
    where f.field_key = 'responsible_person' and f.validation->'extraPeople' ? 'Trần Thị Nhị'
  ) then raise exception 'responsible_person extraPeople missing on tham_chieu_thanh_toan_quyet_toan'; end if;
end
$assert$;

notify pgrst, 'reload schema';

commit;
