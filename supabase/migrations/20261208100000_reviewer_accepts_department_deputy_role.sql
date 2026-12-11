-- Giao việc ngoài dự án: người duyệt luôn là người giao. Trigger
-- validate_task_report_recipient chỉ nhận Trưởng/Phó phòng theo CHỨC DANH
-- (job_titles), nên tài khoản có VAI TRÒ pho_truong_phong/truong_phong nhưng
-- chức danh khác (ví dụ phong_vien) bị chặn với lỗi 42501 "Người duyệt phải là
-- Trưởng hoặc Phó phòng.", dù app, RBAC và api_assign_task_v2 đều coi vai trò
-- này là Trưởng/Phó phòng. Bản này nhận thêm vai trò truong_phong/pho_truong_phong,
-- vẫn bắt buộc người duyệt thuộc đúng phòng của công việc. Các nhánh khác giữ nguyên.
begin;

create or replace function public.validate_task_report_recipient()
returns trigger
language plpgsql
set search_path=public
as $function$
declare
  v_job_title text;
  v_role text;
  v_active boolean;
  v_department uuid;
begin
  if new.project_id is not null then
    if new.reviewer_id is null or not public.api_project_is_lead(new.reviewer_id,new.project_id) then
      raise exception 'Reviewer must be an active project lead or admin.' using errcode='42501';
    end if;
  elsif new.reviewer_id is not null then
    select lower(jt.code),lower(r.code),u.active,u.department_id
    into v_job_title,v_role,v_active,v_department
    from public.staff_users u
    join public.roles r on r.id=u.role_id
    left join public.job_titles jt on jt.id=u.job_title_id and jt.active=true
    where u.id=new.reviewer_id;

    if not coalesce(v_active,false) then
      raise exception 'Người duyệt không hợp lệ.' using errcode='22023';
    end if;
    if new.reviewer_id=(select manager_id from public.departments where id=new.department_id and active=true) then
      null;
    elsif v_job_title in ('truong_phong','pho_truong_phong')
       or v_role in ('truong_phong','pho_truong_phong') then
      if v_department is distinct from new.department_id then
        raise exception 'Người duyệt phải thuộc phòng ban của công việc.' using errcode='42501';
      end if;
    elsif v_role not in ('phu_trach_phong_tri_su','phu_trach_phong_phong_vien',
      'phu_trach_phong_bien_tap','pho_tong_bien_tap','tong_bien_tap') then
      raise exception 'Người duyệt phải là Trưởng hoặc Phó phòng.' using errcode='42501';
    end if;
  end if;
  if new.self_claimable and new.assignment_mode<>'individual' then
    raise exception 'Kế hoạch tự nhận chỉ hỗ trợ kiểu giao cá nhân.' using errcode='22023';
  end if;
  return new;
end
$function$;
revoke all on function public.validate_task_report_recipient() from public,anon,authenticated;
grant execute on function public.validate_task_report_recipient() to service_role;
alter function public.validate_task_report_recipient() owner to postgres;

commit;
