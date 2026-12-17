begin;

-- Bộ nhớ riêng của Trợ lý AI cho từng tài khoản: thói quen, cách làm việc, yêu cầu riêng.
create table if not exists public.ai_assistant_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff_users(id) on delete cascade,
  content text not null check (char_length(content) between 3 and 300),
  source text not null default 'ai' check (source in ('ai', 'user')),
  created_at timestamptz not null default now()
);
create index if not exists ai_assistant_memories_user_idx on public.ai_assistant_memories (user_id, created_at);

alter table public.ai_assistant_memories enable row level security;
revoke all on table public.ai_assistant_memories from public, anon, authenticated;
grant select, insert, delete on table public.ai_assistant_memories to service_role;

notify pgrst, 'reload schema';
commit;
