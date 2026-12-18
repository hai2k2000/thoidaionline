begin;

-- Trợ lý AI mặc định chỉ chat; Admin bật từng loại tệp được đọc (word, excel, image, pdf).
alter table public.ai_assistant_settings
  add column if not exists allowed_file_types text[] not null default '{}'
  check (allowed_file_types <@ array['word', 'excel', 'image', 'pdf']::text[]);

notify pgrst, 'reload schema';
commit;
