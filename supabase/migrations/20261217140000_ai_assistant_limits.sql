begin;

-- Hạn mức lượt hỏi Trợ lý AI riêng cho từng người (null = theo mức mặc định).
alter table public.staff_users
  add column if not exists ai_assistant_daily_limit integer
  check (ai_assistant_daily_limit is null or ai_assistant_daily_limit between 0 and 10000);

-- Cấu hình chung của Trợ lý AI (một dòng duy nhất).
create table if not exists public.ai_assistant_settings (
  id boolean primary key default true check (id),
  default_daily_limit integer not null default 100 check (default_daily_limit between 0 and 10000),
  monthly_budget_usd numeric(10,2) check (monthly_budget_usd is null or monthly_budget_usd >= 0),
  stop_when_over_budget boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.staff_users(id) on delete set null
);
insert into public.ai_assistant_settings (id) values (true) on conflict (id) do nothing;

alter table public.ai_assistant_settings enable row level security;
revoke all on table public.ai_assistant_settings from public, anon, authenticated;
grant select, insert, update on table public.ai_assistant_settings to service_role;

notify pgrst, 'reload schema';
commit;
