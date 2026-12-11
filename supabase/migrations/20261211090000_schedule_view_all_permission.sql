-- Quyền mới: xem kế hoạch cá nhân của người khác (schedule.view_all).
-- Phạm vi: department (người tạo cùng phòng) hoặc all (toàn cơ quan).
-- Không cấp mặc định cho vai trò nào; admin cấp riêng từng người ở trang Phân quyền.
-- rbac_v2_scope_supported giữ nguyên bản 20261103200000, chỉ thêm schedule.view_all
-- vào nhóm department/all (trước đây mã lạ rơi vào nhánh else cho mọi phạm vi).
begin;

insert into public.permissions(code,name,module,description) values
  ('schedule.view_all','Xem kế hoạch cá nhân của người khác','schedule',
   'Xem kế hoạch cá nhân của nhân sự trong phòng mình (department) hoặc toàn cơ quan (all), trong mục Kế hoạch toàn cơ quan.')
on conflict (code) do update set name=excluded.name,module=excluded.module,description=excluded.description;

CREATE OR REPLACE FUNCTION public.rbac_v2_scope_supported(p_permission_code text, p_scope text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_scope is null then false
    when p_permission_code = 'project.create' then p_scope = 'all'
    when p_permission_code in ('task.quick_report.create', 'attendance.view_self', 'leave.view_self', 'schedule.view_self') then p_scope in ('self', 'all')
    when p_permission_code in ('leave.approve', 'schedule.business.approve', 'schedule.event.approve') then p_scope in ('department', 'all')
    when p_permission_code in ('attendance.view_all', 'schedule.view_all') then p_scope in ('department', 'all')
    when p_permission_code = 'record.approve' then p_scope in ('department', 'all')
    when p_permission_code in ('task.create', 'task.edit_all', 'task.review', 'task.score', 'task.evaluate.step1', 'task.evaluate.step2', 'staff.manage', 'permission.manage', 'evaluation.rubric.manage', 'attendance.manage', 'asset.manage', 'journalism.metadata.update', 'journalism.publication.manage', 'journalism.publication.verify') then p_scope = 'all'
    when p_permission_code = 'task.assign' then p_scope in ('department', 'all')
    when p_permission_code = 'asset.view' then p_scope in ('assigned', 'department', 'all')
    else p_scope in ('self', 'assigned', 'department', 'all')
  end;
$function$
;

revoke all on function public.rbac_v2_scope_supported(text,text) from public,anon,authenticated;
grant execute on function public.rbac_v2_scope_supported(text,text) to service_role;
alter function public.rbac_v2_scope_supported(text,text) owner to postgres;

notify pgrst, 'reload schema';
commit;
