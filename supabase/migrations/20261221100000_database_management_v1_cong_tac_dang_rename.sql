begin;

-- Công tác Đảng: đổi tên, bỏ và thêm loại hồ sơ theo đề xuất ngày 21/12/2026.
-- Loại giữ mã cũ thì giữ nguyên hồ sơ và form; loại bỏ chỉ ngừng (active=false), không xóa hồ sơ.
-- Loại "Thi đua, khen thưởng và kỷ luật" không có trong đề xuất nên giữ nguyên, xếp cuối.

create temporary table ctd_rename(code text primary key, name text not null, sort_order integer not null) on commit drop;

insert into ctd_rename(code, name, sort_order)
values
  ('dang_ho_so_dang_vien', 'Hồ sơ kết nạp đảng viên và chuyển sinh hoạt', 10),
  ('dang_bien_ban_sinh_hoat', 'Biên bản sinh hoạt Chi bộ', 20),
  ('dang_kiem_tra_giam_sat', 'Kiểm tra, giám sát đảng viên', 40),
  ('dang_bao_cao_cong_van', 'Văn bản chỉ đạo của cấp trên', 50),
  ('dang_dai_hoi', 'Hồ sơ đại hội chi bộ các nhiệm kỳ', 60),
  ('dang_van_ban_dinh_ky', 'Các văn bản định kỳ hằng năm', 70),
  ('dang_tong_ket_nam', 'Hồ sơ tổng kết', 80),
  ('dang_khen_thuong_ky_luat', 'Thi đua, khen thưởng và kỷ luật', 130);

-- source_code: loại có form gần nhất để chép trường; base_only: chỉ chép 6 trường chung rồi thêm trường riêng.
create temporary table ctd_new(
  code text primary key,
  name text not null,
  sort_order integer not null,
  source_code text not null,
  base_only boolean not null
) on commit drop;

insert into ctd_new(code, name, sort_order, source_code, base_only)
values
  ('dang_kiem_tra_giam_sat_chi_bo', 'Kiểm tra, giám sát Chi bộ phục vụ cấp trên', 30, 'dang_kiem_tra_giam_sat', false),
  ('dang_ke_hoach_hoc_tap_hcm', 'Kế hoạch học tập Hồ Chí Minh', 90, 'dang_van_ban_dinh_ky', false),
  ('dang_bao_cao_phat_sinh', 'Báo cáo định kỳ, sơ kết, tổng kết và phát sinh', 100, 'dang_tong_ket_nam', false),
  ('dang_chuong_trinh_hanh_dong', 'Chương trình hành động', 110, 'dang_van_ban_dinh_ky', false),
  ('dang_ho_so_cuoc_thi', 'Hồ sơ tham dự các cuộc thi', 120, 'dang_dai_hoi', true);

update public.db_record_types t
set name = x.name, sort_order = x.sort_order, active = true, updated_at = now()
from ctd_rename x
where t.code = x.code;

update public.db_record_types
set active = false, updated_at = now()
where code in ('dang_phat_trien_ket_nap', 'dang_danh_gia_xep_loai');

insert into public.db_record_types(category_id, code, name, description, active, sort_order)
select c.id, x.code, x.name, 'Công tác Đảng, đề xuất 21/12/2026.', true, x.sort_order
from ctd_new x
cross join public.db_categories c
where c.code = 'cong_tac_dang'
on conflict (code) do update
set category_id = excluded.category_id,
    name = excluded.name,
    active = true,
    sort_order = excluded.sort_order,
    updated_at = now();

do $forms$
declare
  item record;
  source_form record;
  new_type_id uuid;
  new_form_id uuid;
  next_version integer;
begin
  for item in select * from ctd_new order by sort_order loop
    select id into new_type_id from public.db_record_types where code = item.code;

    if exists (
      select 1 from public.db_form_definitions
      where record_type_id = new_type_id and status = 'published'
    ) then
      continue;
    end if;

    select f.id, f.search_config, f.display_config
    into source_form
    from public.db_form_definitions f
    join public.db_record_types st on st.id = f.record_type_id
    where st.code = item.source_code and f.status = 'published'
    order by f.version desc
    limit 1;

    if source_form.id is null then
      raise exception 'published source form missing for %', item.source_code;
    end if;

    select coalesce(max(version), 0) + 1
    into next_version
    from public.db_form_definitions
    where record_type_id = new_type_id;

    new_form_id := gen_random_uuid();

    insert into public.db_form_definitions(id, record_type_id, version, status, search_config, display_config)
    values (new_form_id, new_type_id, next_version, 'published', source_form.search_config, source_form.display_config);

    insert into public.db_form_fields(
      form_definition_id, field_key, label, data_type, required, searchable, options, validation, hidden, sort_order
    )
    select
      new_form_id,
      field.field_key,
      case
        when item.code = 'dang_chuong_trinh_hanh_dong' and field.field_key = 'ten_ke_hoach' then 'Tên chương trình'
        else field.label
      end,
      field.data_type,
      field.required,
      field.searchable,
      field.options,
      field.validation,
      field.hidden,
      field.sort_order
    from public.db_form_fields field
    where field.form_definition_id = source_form.id
      and (
        not item.base_only
        or field.field_key in ('title', 'summary', 'keywords', 'responsible_person', 'status', 'record_code')
      )
    on conflict (form_definition_id, field_key) do nothing;

    if item.code = 'dang_ho_so_cuoc_thi' then
      insert into public.db_form_fields(
        form_definition_id, field_key, label, data_type, required, searchable, options, validation, hidden, sort_order
      )
      values
        (new_form_id, 'ten_cuoc_thi', 'Tên cuộc thi', 'text', false, true, '[]'::jsonb,
          '{"help":"Thể lệ, bài dự thi, giấy chứng nhận đính kèm ở mục Tệp."}'::jsonb, false, 70),
        (new_form_id, 'don_vi_to_chuc', 'Đơn vị tổ chức', 'text', false, true, '[]'::jsonb, '{}'::jsonb, false, 80),
        (new_form_id, 'nam', 'Năm', 'number', false, false, '[]'::jsonb, '{}'::jsonb, false, 90),
        (new_form_id, 'thoi_gian_tham_du', 'Thời gian tham dự', 'date', false, false, '[]'::jsonb, '{}'::jsonb, false, 100),
        (new_form_id, 'nguoi_tham_du', 'Cá nhân/tập thể tham dự', 'text', false, true, '[]'::jsonb, '{}'::jsonb, false, 110),
        (new_form_id, 'tac_pham_du_thi', 'Tác phẩm/bài dự thi', 'long_text', false, false, '[]'::jsonb, '{}'::jsonb, false, 120),
        (new_form_id, 'ket_qua_giai_thuong', 'Kết quả/giải thưởng', 'text', false, false, '[]'::jsonb, '{}'::jsonb, false, 130),
        (new_form_id, 'nguoi_theo_doi', 'Người theo dõi', 'person', false, false, '[]'::jsonb, '{}'::jsonb, false, 140)
      on conflict (form_definition_id, field_key) do nothing;
    end if;
  end loop;
end
$forms$;

do $assert$
declare
  n integer;
begin
  select count(*) into n
  from public.db_record_types t
  join public.db_categories c on c.id = t.category_id
  where c.code = 'cong_tac_dang' and t.active;
  if n <> 13 then
    raise exception 'cong_tac_dang active type count invalid: %', n;
  end if;

  if exists (
    select 1 from public.db_record_types
    where code in ('dang_phat_trien_ket_nap', 'dang_danh_gia_xep_loai') and active
  ) then
    raise exception 'removed cong_tac_dang types still active';
  end if;

  if exists (
    select 1 from ctd_rename x
    join public.db_record_types t on t.code = x.code
    where t.name <> x.name or t.sort_order <> x.sort_order
  ) or exists (
    select 1 from ctd_new x
    left join public.db_record_types t on t.code = x.code and t.active and t.name = x.name
    where t.id is null
  ) then
    raise exception 'cong_tac_dang type names invalid';
  end if;

  select count(*) into n
  from public.db_record_types t
  join public.db_categories c on c.id = t.category_id
  left join lateral (
    select count(*) cnt from public.db_form_definitions f
    where f.record_type_id = t.id and f.status = 'published'
  ) forms on true
  where c.code = 'cong_tac_dang' and t.active and forms.cnt <> 1;
  if n <> 0 then
    raise exception 'published form count invalid';
  end if;

  select count(*) into n
  from ctd_new x
  join public.db_record_types t on t.code = x.code
  join public.db_form_definitions f on f.record_type_id = t.id and f.status = 'published'
  where not exists (
    select 1 from public.db_form_fields field
    where field.form_definition_id = f.id and field.field_key = 'record_code'
  ) or not exists (
    select 1 from public.db_form_fields field
    where field.form_definition_id = f.id and field.field_key = 'title' and field.required
  );
  if n <> 0 then
    raise exception 'new form missing title or record_code';
  end if;

  if not exists (
    select 1 from public.db_form_fields field
    join public.db_form_definitions f on f.id = field.form_definition_id and f.status = 'published'
    join public.db_record_types t on t.id = f.record_type_id
    where t.code = 'dang_ho_so_cuoc_thi' and field.field_key = 'ten_cuoc_thi'
  ) then
    raise exception 'dang_ho_so_cuoc_thi fields missing';
  end if;
end
$assert$;

notify pgrst, 'reload schema';

commit;
