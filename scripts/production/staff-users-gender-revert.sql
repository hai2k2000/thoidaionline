-- Hoàn tác 20261217100000_staff_users_gender.sql (xoá cột gender của staff_users).
begin;
alter table public.staff_users drop constraint if exists staff_users_gender_check;
alter table public.staff_users drop column if exists gender;
delete from supabase_migrations.schema_migrations where version = '20261217100000';
notify pgrst, 'reload schema';
commit;
