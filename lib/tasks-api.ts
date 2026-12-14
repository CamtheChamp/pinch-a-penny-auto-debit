import type { SupabaseClient, User } from '@supabase/supabase-js'
import { getServerSupabase } from '@/lib/supabase-server'
import { getActiveWorkspace, type ActiveWorkspace } from '@/lib/workspace'

// Server-side plumbing shared by every /api/tasks route. Each route must:
//   1. call requireWorkspace() (user + active membership, else 401/403);
//   2. filter every task-table query with .eq('workspace_id', ws.id) and set
//      workspace_id: ws.id on every insert (RLS is only the backstop);
//   3. export const dynamic = 'force-dynamic'.

export interface WorkspaceContext {
  supabase: SupabaseClient
  user: User
  ws: ActiveWorkspace
}

export async function requireWorkspace(): Promise<{ ctx: WorkspaceContext } | { res: Response }> {
  const supabase = await getServerSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { res: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
  const ws = await getActiveWorkspace(supabase, user)
  if (!ws) return { res: Response.json({ error: 'You are not a member of a workspace' }, { status: 403 }) }
  return { ctx: { supabase, user, ws } }
}

export function bad(message: string, status = 400): Response {
  return Response.json({ error: message }, { status })
}

export function dbError(error: { message: string; code?: string } | null, fallback = 'Database error'): Response {
  // 23503 = foreign key violation: a referenced section/member/task isn't in
  // this workspace (or this project) — a client mistake, not a server fault.
  if (error?.code === '23503') return bad('That item belongs to a different project or workspace')
  return Response.json({ error: error?.message ?? fallback }, { status: 500 })
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return null
  }
}

/** Columns for task lists (no notes: lists can hold thousands of rows). */
export const TASK_LIST_COLUMNS =
  'id, project_id, section_id, parent_task_id, title, assignee_member_id, due_on, completed_at, completed_by_member_id, recurrence, is_pinned, position, created_at, updated_at' as const

export const TASK_COLUMNS =
  'id, workspace_id, project_id, section_id, parent_task_id, title, notes, assignee_member_id, due_on, completed_at, completed_by_member_id, recurrence, is_pinned, position, created_by_member_id, created_at, updated_at' as const

export const ATTACHMENT_BUCKET = 'task-attachments'
export const SIGNED_URL_SECONDS = 60 * 60

/** Appends a history entry; failures are logged, never surfaced (history is best-effort). */
export async function logActivity(
  { supabase, ws }: WorkspaceContext,
  taskId: string,
  kind: string,
  payload?: Record<string, unknown>,
) {
  const { error } = await supabase.from('task_activity').insert({
    workspace_id: ws.id,
    task_id: taskId,
    actor_member_id: ws.memberId,
    kind,
    payload: payload ?? null,
  })
  if (error) console.error('task_activity insert failed', kind, error.message)
}

/** Ensures these members follow the task (ignores ones that already do). */
export async function addFollowers({ supabase, ws }: WorkspaceContext, taskId: string, memberIds: (string | null | undefined)[]) {
  const ids = [...new Set(memberIds.filter((m): m is string => !!m))]
  if (!ids.length) return
  const { error } = await supabase
    .from('task_followers')
    .upsert(
      ids.map((member_id) => ({ workspace_id: ws.id, task_id: taskId, member_id })),
      { onConflict: 'task_id,member_id', ignoreDuplicates: true },
    )
  if (error) console.error('task_followers upsert failed', error.message)
}
