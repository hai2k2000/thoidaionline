begin;

-- CSDL search: accent-insensitive, per-word substring matching ("hop dong", "hợp đồn" đều ra),
-- keywords included, plus a 'relevance' sort (exact / prefix title or code first).
create or replace function public.db_search_fold(p_text text) returns text
language sql immutable parallel safe set search_path = pg_catalog as $fold$
  select btrim(regexp_replace(lower(translate(coalesce(p_text, ''), 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ', 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyydaaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd')), '\s+', ' ', 'g'))
$fold$;
revoke all on function public.db_search_fold(text) from public, anon, authenticated;
grant execute on function public.db_search_fold(text) to service_role;

CREATE OR REPLACE FUNCTION public.api_search_database_records(p_actor_id uuid, p_q text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_record_type_id uuid DEFAULT NULL::uuid, p_category_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_created_from date DEFAULT NULL::date, p_created_to date DEFAULT NULL::date, p_updated_from date DEFAULT NULL::date, p_updated_to date DEFAULT NULL::date, p_department_id uuid DEFAULT NULL::uuid, p_owner_id uuid DEFAULT NULL::uuid, p_created_by uuid DEFAULT NULL::uuid, p_has_files boolean DEFAULT NULL::boolean, p_keyword text DEFAULT NULL::text, p_sort text DEFAULT 'updated_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_visibility text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, category_id uuid, record_type_id uuid, record_code text, title text, summary text, status text, department_id uuid, owner_id uuid, created_by uuid, metadata jsonb, created_at timestamp with time zone, updated_at timestamp with time zone, total_count bigint, visibility text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_sort text := case when p_sort in ('updated_at','created_at','record_code','title','status','relevance') then p_sort else 'updated_at' end;
  v_q text := public.db_search_fold(trim(coalesce(p_q, '')));
  v_sort_dir text := case when lower(p_sort_dir) in ('asc','desc') then lower(p_sort_dir) else 'desc' end;
  v_from timestamptz := case when p_created_from is null then null else timezone('Asia/Ho_Chi_Minh', p_created_from::timestamp) end;
  v_to timestamptz := case when p_created_to is null then null else timezone('Asia/Ho_Chi_Minh', (p_created_to + 1)::timestamp) end;
  v_updated_from timestamptz := case when p_updated_from is null then null else timezone('Asia/Ho_Chi_Minh', p_updated_from::timestamp) end;
  v_updated_to timestamptz := case when p_updated_to is null then null else timezone('Asia/Ho_Chi_Minh', (p_updated_to + 1)::timestamp) end;
begin
  if p_actor_id is null or not exists (select 1 from public.staff_users su where su.id = p_actor_id and su.active = true) then raise exception 'Invalid actor.' using errcode = '42501'; end if;
  if length(coalesce(p_q, '')) > 200 or regexp_count(trim(coalesce(p_q, '')), '\S+') > 20 then raise exception 'Search query is too complex.' using errcode = '22023'; end if;
  if p_status is not null and p_status not in ('draft', 'pending_review', 'approved', 'archived') then raise exception 'Invalid status.' using errcode = '22023'; end if;
  if p_visibility is not null and p_visibility not in ('department', 'public') then raise exception 'Invalid visibility.' using errcode = '22023'; end if;
  return query
  with actor as (select u.id, u.role_id, u.department_id from public.staff_users u where u.id = p_actor_id), perms as (select coalesce(bool_or(p.permission_code = 'record.discover' and cardinality(p.effective_scopes) > 0), false) can_discover, coalesce(bool_or(p.permission_code = 'record.discover' and 'all' = any(p.effective_scopes)), false) can_all, coalesce(bool_or(p.permission_code = 'record.sensitive.access' and cardinality(p.effective_scopes) > 0), false) sensitive_allowed, coalesce(bool_or(p.permission_code = 'record.metadata.view' and cardinality(p.effective_scopes) > 0), false) metadata_permission from public.api_list_effective_permissions(p_actor_id) p),
  permission_scope as (select can_discover, can_all from perms),
  candidates as (
    select r.*, t.code record_type_code, perms.sensitive_allowed, perms.metadata_permission,
      exists (select 1 from public.db_record_acl a, actor x where a.record_id = r.id and a.capability = 'discover' and a.effect = 'deny' and (a.expires_at is null or a.expires_at > now()) and ((a.principal_type = 'user' and a.principal_id = x.id) or (a.principal_type = 'role' and a.principal_id = x.role_id) or (a.principal_type = 'department' and a.principal_id = x.department_id))) explicitly_denied,
      exists (select 1 from public.db_record_acl a, actor x where a.record_id = r.id and a.capability = 'discover' and a.effect = 'allow' and (a.expires_at is null or a.expires_at > now()) and ((a.principal_type = 'user' and a.principal_id = x.id) or (a.principal_type = 'role' and a.principal_id = x.role_id) or (a.principal_type = 'department' and a.principal_id = x.department_id))) explicitly_allowed,
      exists (select 1 from actor x where r.owner_id = x.id) is_owner,
      exists (select 1 from actor x where r.department_id is not null and r.department_id = x.department_id) same_department,
      exists (select 1 from public.db_department_view_grants g, actor x where g.user_id = x.id and g.department_id = r.department_id) department_granted,
      exists (select 1 from public.db_record_acl a, actor x where a.record_id = r.id and a.capability = 'metadata.view' and a.effect = 'deny' and (a.expires_at is null or a.expires_at > now()) and ((a.principal_type = 'user' and a.principal_id = x.id) or (a.principal_type = 'role' and a.principal_id = x.role_id) or (a.principal_type = 'department' and a.principal_id = x.department_id))) metadata_denied,
      exists (select 1 from public.db_record_acl a, actor x where a.record_id = r.id and a.capability = 'metadata.view' and a.effect = 'allow' and (a.expires_at is null or a.expires_at > now()) and ((a.principal_type = 'user' and a.principal_id = x.id) or (a.principal_type = 'role' and a.principal_id = x.role_id) or (a.principal_type = 'department' and a.principal_id = x.department_id))) metadata_allowed_acl
    from public.db_records r join public.db_record_types t on t.id = r.record_type_id and t.active = true cross join perms
    where r.status <> 'deleted' and (p_status is null or r.status = p_status) and (p_record_type_id is null or r.record_type_id = p_record_type_id) and (p_category_id is null or r.category_id = p_category_id or exists (select 1 from public.db_categories child where child.id = r.category_id and child.parent_id = p_category_id))
      and (p_created_from is null or r.created_at >= v_from) and (p_created_to is null or r.created_at < v_to)
      and (p_updated_from is null or r.updated_at >= v_updated_from) and (p_updated_to is null or r.updated_at < v_updated_to)
      and (p_department_id is null or r.department_id = p_department_id) and (p_owner_id is null or r.owner_id = p_owner_id) and (p_created_by is null or r.created_by = p_created_by)
      and (p_has_files is null or exists (select 1 from public.db_record_files f where f.record_id = r.id) = p_has_files)
      and (p_keyword is null or exists (select 1 from public.db_record_keywords k where k.record_id = r.id and lower(k.keyword) = lower(trim(p_keyword))))
      and (p_visibility is null or r.visibility = p_visibility)
  ),
  visible as (
    select c.*, public.db_search_fold(concat_ws(' ', c.record_code, c.title, case when not c.metadata_denied then concat_ws(' ', c.summary, coalesce((select string_agg(e.value, ' ') from jsonb_each_text(c.metadata) e where exists (select 1 from public.db_form_fields f where f.form_definition_id = c.form_definition_id and f.field_key = e.key and f.searchable = true)), '')) else '' end, coalesce((select string_agg(k.keyword, ' ') from public.db_record_keywords k where k.record_id = c.id), ''))) search_text, public.db_search_fold(coalesce(c.title, '')) title_fold, public.db_search_fold(coalesce(c.record_code, '')) code_fold
    from candidates c cross join permission_scope ps
    where ps.can_discover and (not public.db_category_is_restricted(c.category_id) and c.record_type_code not in ('ho_so_dang','chi_hoi_nha_bao','doan_thanh_nien','giay_phep_quan_ly_bao_chi') or c.sensitive_allowed or exists (select 1 from public.db_category_access_grants cag where cag.user_id=p_actor_id and cag.category_id=public.db_restricted_category_id(c.category_id)))
      and ((public.db_category_is_restricted(c.category_id) and (c.sensitive_allowed or exists (select 1 from public.db_category_access_grants cag where cag.user_id=p_actor_id and cag.category_id=public.db_restricted_category_id(c.category_id)))) or (not public.db_category_is_restricted(c.category_id) and (ps.can_all or c.is_owner or c.same_department or (c.status in ('approved','archived') and (c.visibility='public' or c.department_granted)) or c.explicitly_allowed or exists (select 1 from public.db_category_editors e where e.user_id = p_actor_id and e.category_id = c.category_id))))
      and not c.explicitly_denied
  )
  select v.id, v.category_id, v.record_type_id, v.record_code, v.title,
    case when v.metadata_denied then null else v.summary end,
    v.status, v.department_id, v.owner_id, v.created_by,
    case when v.metadata_denied then '{}'::jsonb else v.metadata end,
    v.created_at, v.updated_at, count(*) over (), v.visibility
  from visible v where v_q = '' or not exists (select 1 from regexp_split_to_table(v_q, '\s+') tok where tok <> '' and position(tok in v.search_text) = 0)
  order by case when v_sort = 'relevance' and v_q <> '' then
      case when v.title_fold = v_q or v.code_fold = v_q then 0
           when v.title_fold like v_q || '%' or v.code_fold like v_q || '%' then 1
           when position(v_q in v.title_fold) > 0 then 2
           when not exists (select 1 from regexp_split_to_table(v_q, '\s+') tok where tok <> '' and position(tok in v.title_fold) = 0) then 3
           else 4 end end asc,
    case when v_sort = 'relevance' then v.updated_at end desc,
    case when v_sort = 'updated_at' and v_sort_dir = 'desc' then v.updated_at end desc, case when v_sort = 'updated_at' and v_sort_dir = 'asc' then v.updated_at end asc,
    case when v_sort = 'created_at' and v_sort_dir = 'desc' then v.created_at end desc, case when v_sort = 'created_at' and v_sort_dir = 'asc' then v.created_at end asc,
    case when v_sort = 'record_code' and v_sort_dir = 'desc' then v.record_code end desc, case when v_sort = 'record_code' and v_sort_dir = 'asc' then v.record_code end asc,
    case when v_sort = 'title' and v_sort_dir = 'desc' then v.title end desc, case when v_sort = 'title' and v_sort_dir = 'asc' then v.title end asc,
    case when v_sort = 'status' and v_sort_dir = 'desc' then v.status end desc, case when v_sort = 'status' and v_sort_dir = 'asc' then v.status end asc, v.id desc limit v_limit offset v_offset;
end
$function$;

do $assert$
begin
  if public.db_search_fold('  Hợp Đồng   Nghiệp vụ ') <> 'hop dong nghiep vu' then raise exception 'db_search_fold mapping broken'; end if;
end
$assert$;

notify pgrst, 'reload schema';

commit;
