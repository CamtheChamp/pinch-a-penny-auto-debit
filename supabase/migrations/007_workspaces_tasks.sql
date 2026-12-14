-- 007 — Shared workspaces + Tasks module (Asana replacement).
--
-- Tenancy model (see CLAUDE.md "Workspaces & Tasks tenancy"):
--   * The 9 accounting tables stay per-user (user_id = auth.uid()). Untouched here.
--   * Every task table carries workspace_id and is gated by
--     public.is_workspace_member(workspace_id) on select/insert/update/delete.
--   * Child rows carry their own workspace_id too, pinned to the parent's via
--     composite foreign keys (workspace_id, <parent>_id) -> parent(workspace_id, id),
--     so a row can never point at a task/project/member in another workspace.
--   * People on tasks (assignee, author, follower, completed_by, created_by)
--     reference workspace_members, NOT auth.users, so imported former employees
--     can exist as placeholder members (user_id null, active false).
--   * user_profiles.accounting_enabled gates the accounting pages/APIs. Users
--     cannot change it themselves (no write policies) — flip it in SQL/dashboard.
--
-- Requires Postgres 15+ (ON DELETE SET NULL (column) on composite FKs).
-- NOT applied automatically: run it in the Supabase SQL editor.

-- ─────────────────────────────────────────────────────────────────────────────
-- Shared helpers
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- user_profiles — per-user app flags (accounting gate)
-- ─────────────────────────────────────────────────────────────────────────────

create table public.user_profiles (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  accounting_enabled boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create trigger user_profiles_set_updated_at
  before update on public.user_profiles
  for each row execute function public.set_updated_at();

alter table public.user_profiles enable row level security;

-- Read own row only. Deliberately NO insert/update/delete policies: a user must
-- never be able to grant themselves accounting access. Rows are created by the
-- trigger below (security definer) and flipped by an admin via SQL/dashboard.
create policy user_profiles_select_own on public.user_profiles
  for select using (user_id = auth.uid());

create or replace function public.create_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (user_id, accounting_enabled)
  values (new.id, false)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.create_user_profile();

revoke execute on function public.create_user_profile() from anon, authenticated, public;

-- Backfill: everyone who exists today is an accounting user (pre-Tasks tenants).
insert into public.user_profiles (user_id, accounting_enabled)
select id, true from auth.users
on conflict (user_id) do update set accounting_enabled = true;

-- ─────────────────────────────────────────────────────────────────────────────
-- workspaces / members / invites
-- ─────────────────────────────────────────────────────────────────────────────

create table public.workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  asana_gid  text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

create table public.workspace_members (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  -- null = placeholder (imported former employee, or invited-but-not-yet-signed-in).
  -- Deleting the auth user keeps the member row so their task history survives.
  user_id       uuid references auth.users(id) on delete set null,
  display_name  text not null check (length(trim(display_name)) > 0),
  email         text check (email is null or email = lower(email)),
  role          text not null default 'member' check (role in ('owner', 'admin', 'member')),
  active        boolean not null default true,
  asana_gid     text unique,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- target for composite FKs from task tables (keeps references in-workspace)
  unique (workspace_id, id)
);

create unique index workspace_members_ws_user_uniq
  on public.workspace_members (workspace_id, user_id) where user_id is not null;
create unique index workspace_members_ws_email_uniq
  on public.workspace_members (workspace_id, email) where email is not null;
create index workspace_members_user_idx on public.workspace_members (user_id) where user_id is not null;

create trigger workspace_members_set_updated_at
  before update on public.workspace_members
  for each row execute function public.set_updated_at();

create table public.workspace_invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email        text not null check (email = lower(trim(email)) and position('@' in email) > 1),
  role         text not null default 'member' check (role in ('owner', 'admin', 'member')),
  invited_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users(id) on delete set null,
  unique (workspace_id, email)
);

create index workspace_invites_email_idx on public.workspace_invites (email) where accepted_at is null;

-- ─────────────────────────────────────────────────────────────────────────────
-- Membership functions (security definer: they read workspace_members without
-- recursing through its own RLS policies)
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.is_workspace_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select ws is not null and exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws
      and m.user_id = auth.uid()
      and m.active
  );
$$;

create or replace function public.is_workspace_admin(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select ws is not null and exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws
      and m.user_id = auth.uid()
      and m.active
      and m.role in ('owner', 'admin')
  );
$$;

-- The caller's own member id in a workspace (null if not an active member).
create or replace function public.current_member_id(ws uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.id from public.workspace_members m
  where m.workspace_id = ws
    and m.user_id = auth.uid()
    and m.active
  limit 1;
$$;

-- These stay executable by anon on purpose: RLS policies call them for every
-- role, and for anon (auth.uid() is null) they simply return false/null, so an
-- anonymous query gets zero rows rather than a "permission denied" error.
grant execute on function public.is_workspace_member(uuid) to anon, authenticated;
grant execute on function public.is_workspace_admin(uuid)  to anon, authenticated;
grant execute on function public.current_member_id(uuid)   to anon, authenticated;

-- Called by /auth/callback right after a session is established. Accepts every
-- pending invite addressed to the caller's (verified) email: links an existing
-- placeholder member with the same email (e.g. imported from Asana) or creates
-- a new member. Returns true if the caller now has at least one active
-- membership. Takes no arguments on purpose: identity comes only from auth.uid().
create or replace function public.accept_workspace_invites()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_name  text;
  inv     record;
begin
  if v_uid is null then
    return false;
  end if;

  select lower(u.email),
         coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
                  split_part(u.email, '@', 1))
    into v_email, v_name
  from auth.users u
  where u.id = v_uid
    and u.email is not null
    and u.email_confirmed_at is not null;

  if v_email is not null then
    for inv in
      select * from public.workspace_invites
      where email = v_email and accepted_at is null
      for update
    loop
      -- 1. already linked to this user in this workspace → reactivate
      update public.workspace_members
         set active = true
       where workspace_id = inv.workspace_id and user_id = v_uid;

      if not found then
        -- 2. placeholder with matching email → claim it
        update public.workspace_members
           set user_id = v_uid, active = true, role = inv.role
         where workspace_id = inv.workspace_id
           and email = v_email
           and user_id is null;

        if not found then
          -- 3. brand-new member
          insert into public.workspace_members (workspace_id, user_id, display_name, email, role, active)
          values (inv.workspace_id, v_uid, v_name, v_email, inv.role, true);
        end if;
      end if;

      update public.workspace_invites
         set accepted_at = now(), accepted_by = v_uid
       where id = inv.id;
    end loop;
  end if;

  return exists (
    select 1 from public.workspace_members
    where user_id = v_uid and active
  );
end;
$$;

revoke execute on function public.accept_workspace_invites() from anon, public;
grant  execute on function public.accept_workspace_invites() to authenticated;

-- RLS: workspaces / members / invites
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;

-- Workspace rows are created by hand (SQL editor) — no insert policy.
create policy workspaces_select on public.workspaces
  for select using (public.is_workspace_member(id));
create policy workspaces_update on public.workspaces
  for update using (public.is_workspace_admin(id)) with check (public.is_workspace_admin(id));

create policy workspace_members_select on public.workspace_members
  for select using (public.is_workspace_member(workspace_id));
create policy workspace_members_insert on public.workspace_members
  for insert with check (public.is_workspace_admin(workspace_id));
create policy workspace_members_update on public.workspace_members
  for update using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
create policy workspace_members_delete on public.workspace_members
  for delete using (public.is_workspace_admin(workspace_id));

create policy workspace_invites_select on public.workspace_invites
  for select using (public.is_workspace_admin(workspace_id));
create policy workspace_invites_insert on public.workspace_invites
  for insert with check (public.is_workspace_admin(workspace_id));
create policy workspace_invites_update on public.workspace_invites
  for update using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
create policy workspace_invites_delete on public.workspace_invites
  for delete using (public.is_workspace_admin(workspace_id));

-- ─────────────────────────────────────────────────────────────────────────────
-- Task tables
-- ─────────────────────────────────────────────────────────────────────────────

create table public.task_projects (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references public.workspaces(id) on delete cascade,
  name                 text not null check (length(trim(name)) > 0),
  notes                text,
  color                text,
  archived             boolean not null default false,
  position             double precision not null default 0,
  created_by_member_id uuid,
  asana_gid            text unique,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, created_by_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (created_by_member_id)
);

create index task_projects_ws_idx on public.task_projects (workspace_id, archived, position);

create trigger task_projects_set_updated_at
  before update on public.task_projects
  for each row execute function public.set_updated_at();

create table public.task_sections (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id   uuid not null,
  name         text not null,
  position     double precision not null default 0,
  asana_gid    text unique,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, id),
  unique (project_id, id),
  foreign key (workspace_id, project_id)
    references public.task_projects (workspace_id, id) on delete cascade
);

create index task_sections_project_idx on public.task_sections (project_id, position);

create trigger task_sections_set_updated_at
  before update on public.task_sections
  for each row execute function public.set_updated_at();

create table public.tasks (
  id                     uuid primary key default gen_random_uuid(),
  workspace_id           uuid not null references public.workspaces(id) on delete cascade,
  project_id             uuid,
  section_id             uuid,
  parent_task_id         uuid,
  title                  text not null default '',
  notes                  text,
  assignee_member_id     uuid,
  due_on                 date,
  completed_at           timestamptz,
  completed_by_member_id uuid,
  recurrence             jsonb,
  is_pinned              boolean not null default false,
  position               double precision not null default 0,
  asana_gid              text unique,
  created_by_member_id   uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  search                 tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(notes, '')), 'B')
  ) stored,
  unique (workspace_id, id),
  check (parent_task_id is null or parent_task_id <> id),
  check (recurrence is null or jsonb_typeof(recurrence) = 'object'),
  foreign key (workspace_id, project_id)
    references public.task_projects (workspace_id, id) on delete cascade,
  foreign key (workspace_id, section_id)
    references public.task_sections (workspace_id, id) on delete set null (section_id),
  -- a section must belong to the task's own project
  foreign key (project_id, section_id)
    references public.task_sections (project_id, id) on delete set null (section_id),
  foreign key (workspace_id, parent_task_id)
    references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, assignee_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (assignee_member_id),
  foreign key (workspace_id, completed_by_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (completed_by_member_id),
  foreign key (workspace_id, created_by_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (created_by_member_id)
);

create index tasks_project_section_idx on public.tasks (workspace_id, project_id, section_id, position);
create index tasks_parent_idx          on public.tasks (parent_task_id) where parent_task_id is not null;
create index tasks_assignee_open_idx   on public.tasks (workspace_id, assignee_member_id, due_on) where completed_at is null;
create index tasks_due_open_idx        on public.tasks (workspace_id, due_on) where completed_at is null;
create index tasks_pinned_idx          on public.tasks (workspace_id) where is_pinned;
create index tasks_search_idx          on public.tasks using gin (search);

create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

create table public.task_followers (
  workspace_id uuid not null,
  task_id      uuid not null,
  member_id    uuid not null,
  created_at   timestamptz not null default now(),
  primary key (task_id, member_id),
  foreign key (workspace_id, task_id)
    references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, member_id)
    references public.workspace_members (workspace_id, id) on delete cascade
);

create index task_followers_member_idx on public.task_followers (workspace_id, member_id);

create table public.task_comments (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null,
  task_id          uuid not null,
  author_member_id uuid,
  body             text not null default '',
  asana_gid        text unique,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, task_id)
    references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, author_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (author_member_id)
);

create index task_comments_task_idx on public.task_comments (task_id, created_at);

create trigger task_comments_set_updated_at
  before update on public.task_comments
  for each row execute function public.set_updated_at();

create table public.task_attachments (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null,
  task_id               uuid not null,
  comment_id            uuid,
  storage_path          text not null unique,
  filename              text not null,
  mime                  text,
  size                  bigint check (size is null or size >= 0),
  uploaded_by_member_id uuid,
  asana_gid             text unique,
  created_at            timestamptz not null default now(),
  -- object must live under this workspace's folder in the task-attachments bucket
  check (storage_path like workspace_id::text || '/%'),
  foreign key (workspace_id, task_id)
    references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, comment_id)
    references public.task_comments (workspace_id, id) on delete set null (comment_id),
  foreign key (workspace_id, uploaded_by_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (uploaded_by_member_id)
);

create index task_attachments_task_idx    on public.task_attachments (task_id);
create index task_attachments_comment_idx on public.task_attachments (comment_id) where comment_id is not null;

create table public.task_activity (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null,
  task_id         uuid not null,
  actor_member_id uuid,
  kind            text not null,
  payload         jsonb,
  asana_gid       text unique,
  created_at      timestamptz not null default now(),
  foreign key (workspace_id, task_id)
    references public.tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, actor_member_id)
    references public.workspace_members (workspace_id, id) on delete set null (actor_member_id)
);

create index task_activity_task_idx on public.task_activity (task_id, created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- RLS: task tables — all four policies on every table
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.task_projects    enable row level security;
alter table public.task_sections    enable row level security;
alter table public.tasks            enable row level security;
alter table public.task_followers   enable row level security;
alter table public.task_comments    enable row level security;
alter table public.task_attachments enable row level security;
alter table public.task_activity    enable row level security;

create policy ws_select on public.task_projects for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.task_projects for insert with check (public.is_workspace_member(workspace_id));
create policy ws_update on public.task_projects for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ws_delete on public.task_projects for delete using (public.is_workspace_member(workspace_id));

create policy ws_select on public.task_sections for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.task_sections for insert with check (public.is_workspace_member(workspace_id));
create policy ws_update on public.task_sections for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ws_delete on public.task_sections for delete using (public.is_workspace_member(workspace_id));

create policy ws_select on public.tasks for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.tasks for insert with check (public.is_workspace_member(workspace_id));
create policy ws_update on public.tasks for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ws_delete on public.tasks for delete using (public.is_workspace_member(workspace_id));

create policy ws_select on public.task_followers for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.task_followers for insert with check (public.is_workspace_member(workspace_id));
create policy ws_update on public.task_followers for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ws_delete on public.task_followers for delete using (public.is_workspace_member(workspace_id));

-- Comments: any member reads/writes; only the author (or an admin) edits/deletes.
create policy ws_select on public.task_comments for select using (public.is_workspace_member(workspace_id));
-- No posting as someone else: author must be the caller (admins exempt, e.g.
-- for back-filling). The Asana import runs outside RLS and is unaffected.
create policy ws_insert on public.task_comments for insert with check (
  public.is_workspace_member(workspace_id)
  and (author_member_id is null
       or author_member_id = public.current_member_id(workspace_id)
       or public.is_workspace_admin(workspace_id))
);
create policy ws_update on public.task_comments for update
  using (public.is_workspace_admin(workspace_id) or author_member_id = public.current_member_id(workspace_id))
  with check (public.is_workspace_admin(workspace_id) or author_member_id = public.current_member_id(workspace_id));
create policy ws_delete on public.task_comments for delete
  using (public.is_workspace_admin(workspace_id) or author_member_id = public.current_member_id(workspace_id));

create policy ws_select on public.task_attachments for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.task_attachments for insert with check (public.is_workspace_member(workspace_id));
create policy ws_update on public.task_attachments for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy ws_delete on public.task_attachments for delete using (public.is_workspace_member(workspace_id));

-- Activity is an append-only history: members read and append; only admins
-- may rewrite or remove entries.
create policy ws_select on public.task_activity for select using (public.is_workspace_member(workspace_id));
create policy ws_insert on public.task_activity for insert with check (
  public.is_workspace_member(workspace_id)
  and (actor_member_id is null
       or actor_member_id = public.current_member_id(workspace_id)
       or public.is_workspace_admin(workspace_id))
);
create policy ws_update on public.task_activity for update using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
create policy ws_delete on public.task_activity for delete using (public.is_workspace_admin(workspace_id));

-- ─────────────────────────────────────────────────────────────────────────────
-- Storage: private bucket, objects keyed "<workspace_id>/<...>"
-- ─────────────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public)
values ('task-attachments', 'task-attachments', false)
on conflict (id) do update set public = false;

-- First path segment as a uuid, or null if it isn't one (so a malformed path
-- fails the policy instead of raising a cast error).
create or replace function public.storage_path_workspace(object_name text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
declare
  seg text := split_part(object_name, '/', 1);
begin
  if seg ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return seg::uuid;
  end if;
  return null;
end;
$$;

create policy task_attachments_select on storage.objects for select to authenticated
  using (bucket_id = 'task-attachments' and public.is_workspace_member(public.storage_path_workspace(name)));
create policy task_attachments_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'task-attachments' and public.is_workspace_member(public.storage_path_workspace(name)));
create policy task_attachments_update on storage.objects for update to authenticated
  using (bucket_id = 'task-attachments' and public.is_workspace_member(public.storage_path_workspace(name)))
  with check (bucket_id = 'task-attachments' and public.is_workspace_member(public.storage_path_workspace(name)));
create policy task_attachments_delete on storage.objects for delete to authenticated
  using (bucket_id = 'task-attachments' and public.is_workspace_member(public.storage_path_workspace(name)));

-- ─────────────────────────────────────────────────────────────────────────────
-- Manual bootstrap (run once, by hand, AFTER this migration — not part of it):
--
--   with ws as (
--     insert into public.workspaces (name) values ('Pinch A Penny #144 — Winter Springs')
--     returning id
--   )
--   insert into public.workspace_members (workspace_id, user_id, display_name, email, role)
--   select ws.id, u.id, 'Cameron White', lower(u.email), 'owner'
--   from ws, auth.users u
--   where lower(u.email) = '<owner email>';
--
--   -- then one invite per staff member (role 'member' or 'admin'):
--   insert into public.workspace_invites (workspace_id, email, role)
--   values ('<workspace id>', 'someone@example.com', 'member');
-- ─────────────────────────────────────────────────────────────────────────────
