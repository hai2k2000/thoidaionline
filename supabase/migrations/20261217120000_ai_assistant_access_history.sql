-- Trợ lý AI: Admin bật/tắt cho từng nhân viên trên web, và lưu lịch sử chat trên máy chủ.
begin;
alter table public.staff_users add column if not exists ai_assistant_enabled boolean not null default false;

create table if not exists public.ai_assistant_conversations (
  user_id uuid primary key references public.staff_users(id) on delete cascade,
  messages jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint ai_assistant_conversations_messages_array check (jsonb_typeof(messages) = 'array')
);
alter table public.ai_assistant_conversations enable row level security;
revoke all on table public.ai_assistant_conversations from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_assistant_conversations to service_role;
notify pgrst, 'reload schema';
commit;
