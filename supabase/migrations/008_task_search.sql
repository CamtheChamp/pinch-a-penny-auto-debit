-- Advanced task search: substring (ILIKE '%term%') matching on titles, notes and
-- comments is how staff find phone numbers and addresses. Trigram indexes let
-- Postgres use an index for those instead of scanning every row.
create extension if not exists pg_trgm;

create index if not exists tasks_title_trgm_idx on public.tasks using gin (title gin_trgm_ops);
create index if not exists tasks_notes_trgm_idx on public.tasks using gin (notes gin_trgm_ops);
create index if not exists task_comments_body_trgm_idx on public.task_comments using gin (body gin_trgm_ops);

-- Filter/sort helpers for the structural filters.
create index if not exists tasks_workspace_updated_idx   on public.tasks (workspace_id, updated_at desc);
create index if not exists tasks_workspace_completed_idx on public.tasks (workspace_id, completed_at desc) where completed_at is not null;
create index if not exists task_comments_author_idx      on public.task_comments (workspace_id, author_member_id);
create index if not exists task_followers_member_idx     on public.task_followers (workspace_id, member_id);
create index if not exists task_attachments_task_idx     on public.task_attachments (workspace_id, task_id);
