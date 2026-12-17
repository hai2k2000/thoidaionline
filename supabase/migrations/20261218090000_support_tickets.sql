begin;

-- Ticket hỗ trợ: người dùng gửi lỗi hoặc yêu cầu cho Admin (từ Trợ lý AI hoặc trang Ticket hỗ trợ).
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_no bigint generated always as identity unique,
  reporter_id uuid not null references public.staff_users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 200),
  description text not null check (char_length(description) between 3 and 4000),
  category text not null default 'loi' check (category in ('loi', 'yeu_cau', 'khac')),
  source text not null default 'user' check (source in ('ai', 'user')),
  context text check (context is null or char_length(context) <= 4000),
  page text check (page is null or char_length(page) <= 300),
  status text not null default 'moi' check (status in ('moi', 'dang_xu_ly', 'da_xu_ly', 'tu_choi')),
  admin_note text check (admin_note is null or char_length(admin_note) <= 2000),
  handled_by uuid references public.staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists support_tickets_reporter_idx on public.support_tickets (reporter_id, created_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, created_at desc);

alter table public.support_tickets enable row level security;
revoke all on table public.support_tickets from public, anon, authenticated;
grant select, insert, update on table public.support_tickets to service_role;

notify pgrst, 'reload schema';
commit;
