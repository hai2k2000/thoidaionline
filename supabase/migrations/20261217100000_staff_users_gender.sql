-- Giới tính đặt trong Cài đặt nhân viên, để Trợ lý AI xưng hô "anh"/"chị" cho đúng.
begin;
alter table public.staff_users add column if not exists gender text;
alter table public.staff_users drop constraint if exists staff_users_gender_check;
alter table public.staff_users add constraint staff_users_gender_check check (gender is null or gender in ('male','female','other'));
notify pgrst, 'reload schema';
commit;
