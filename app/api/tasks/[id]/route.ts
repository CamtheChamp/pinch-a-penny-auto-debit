import type { NextRequest } from 'next/server'
import {
  requireWorkspace,
  bad,
  dbError,
  readJson,
  addFollowers,
  logActivity,
  TASK_COLUMNS,
  TASK_LIST_COLUMNS,
  ATTACHMENT_BUCKET,
  SIGNED_URL_SECONDS,
} from '@/lib/tasks-api'
import { completeTask, isUuid, validateTaskPatch, type TaskRecord } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// Full task: fields, subtasks, comments, attachments (with short-lived signed
// URLs: the bucket is private), followers and history.
export async function GET(_req: NextRequest, ctx: RouteContext<'/api/tasks/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const [task, subtasks, comments, attachments, followers, activity] = await Promise.all([
    supabase.from('tasks').select(TASK_COLUMNS).eq('workspace_id', ws.id).eq('id', id).maybeSingle(),
    supabase
      .from('tasks')
      .select(TASK_LIST_COLUMNS)
      .eq('workspace_id', ws.id)
      .eq('parent_task_id', id)
      .order('position'),
    supabase
      .from('task_comments')
      .select('id, author_member_id, body, created_at, updated_at')
      .eq('workspace_id', ws.id)
      .eq('task_id', id)
      .order('created_at'),
    supabase
      .from('task_attachments')
      .select('id, comment_id, storage_path, filename, mime, size, uploaded_by_member_id, created_at')
      .eq('workspace_id', ws.id)
      .eq('task_id', id)
      .order('created_at'),
    supabase.from('task_followers').select('member_id').eq('workspace_id', ws.id).eq('task_id', id),
    supabase
      .from('task_activity')
      .select('id, actor_member_id, kind, payload, created_at')
      .eq('workspace_id', ws.id)
      .eq('task_id', id)
      .order('created_at'),
  ])
  for (const res of [task, subtasks, comments, attachments, followers, activity]) {
    if (res.error) return dbError(res.error)
  }
  if (!task.data) return bad('Task not found', 404)

  const atts = attachments.data ?? []
  let urls: Record<string, string> = {}
  if (atts.length) {
    const { data: signed } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUrls(atts.map((a) => a.storage_path), SIGNED_URL_SECONDS)
    urls = Object.fromEntries((signed ?? []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]))
  }

  const [parentRes, sectionsRes] = await Promise.all([
    task.data.parent_task_id
      ? supabase
          .from('tasks')
          .select('id, title')
          .eq('workspace_id', ws.id)
          .eq('id', task.data.parent_task_id)
          .maybeSingle()
      : null,
    task.data.project_id
      ? supabase
          .from('task_sections')
          .select('id, name, position')
          .eq('workspace_id', ws.id)
          .eq('project_id', task.data.project_id)
          .order('position')
      : null,
  ])
  const parent: { id: string; title: string } | null = parentRes?.data ?? null

  return Response.json({
    task: task.data,
    parent,
    sections: sectionsRes?.data ?? [],
    subtasks: subtasks.data ?? [],
    comments: comments.data ?? [],
    attachments: atts.map(({ storage_path, ...a }) => ({ ...a, url: urls[storage_path] ?? null })),
    followers: (followers.data ?? []).map((f) => f.member_id),
    activity: activity.data ?? [],
  })
}

export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/tasks/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const parsed = validateTaskPatch(await readJson(req))
  if (!parsed.ok) return bad(parsed.error)

  const { data: current, error: loadErr } = await supabase
    .from('tasks')
    .select(TASK_COLUMNS)
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .maybeSingle<TaskRecord>()
  if (loadErr) return dbError(loadErr)
  if (!current) return bad('Task not found', 404)

  let task: TaskRecord = current
  if (Object.keys(parsed.changes).length) {
    const { data, error } = await supabase
      .from('tasks')
      .update(parsed.changes)
      .eq('workspace_id', ws.id)
      .eq('id', id)
      .select(TASK_COLUMNS)
      .single<TaskRecord>()
    if (error) return dbError(error)
    task = data

    const c = parsed.changes
    const history: Promise<void>[] = []
    if ('assignee_member_id' in c && c.assignee_member_id !== current.assignee_member_id) {
      history.push(logActivity(r.ctx, id, 'assigned', { from: current.assignee_member_id, to: c.assignee_member_id }))
      history.push(addFollowers(r.ctx, id, [c.assignee_member_id]))
    }
    if ('due_on' in c && c.due_on !== current.due_on) {
      history.push(logActivity(r.ctx, id, 'due_changed', { from: current.due_on, to: c.due_on }))
    }
    if ('section_id' in c && c.section_id !== current.section_id) {
      history.push(logActivity(r.ctx, id, 'moved', { from: current.section_id, to: c.section_id }))
    }
    await Promise.all(history)
  }

  let nextTaskId: string | null = null
  if (parsed.complete === true && !task.completed_at) {
    const { update, nextOccurrence } = completeTask(task, ws.memberId, new Date())
    // Conditional on still being open, so a double-click can't spawn two copies.
    const { data: done, error } = await supabase
      .from('tasks')
      .update(nextOccurrence ? { ...update, recurrence: null } : update)
      .eq('workspace_id', ws.id)
      .eq('id', id)
      .is('completed_at', null)
      .select(TASK_COLUMNS)
      .maybeSingle<TaskRecord>()
    if (error) return dbError(error)
    if (done) {
      task = done
      await logActivity(r.ctx, id, 'completed')
      if (nextOccurrence) {
        const { data: next, error: nextErr } = await supabase
          .from('tasks')
          .insert(nextOccurrence)
          .select('id')
          .single()
        if (nextErr) return dbError(nextErr)
        nextTaskId = next.id
        const { data: f } = await supabase
          .from('task_followers')
          .select('member_id')
          .eq('workspace_id', ws.id)
          .eq('task_id', id)
        await Promise.all([
          addFollowers(r.ctx, next.id, (f ?? []).map((x) => x.member_id)),
          logActivity(r.ctx, next.id, 'created', { repeats_from: id }),
        ])
      }
    }
  } else if (parsed.complete === false && task.completed_at) {
    const { data, error } = await supabase
      .from('tasks')
      .update({ completed_at: null, completed_by_member_id: null })
      .eq('workspace_id', ws.id)
      .eq('id', id)
      .select(TASK_COLUMNS)
      .single<TaskRecord>()
    if (error) return dbError(error)
    task = data
    await logActivity(r.ctx, id, 'reopened')
  }

  return Response.json({ task, nextTaskId })
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/tasks/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  // Remove stored files for the task and its subtasks first; the rows go with
  // the task (FK cascade), but Storage objects would otherwise be orphaned.
  const { data: kids } = await supabase.from('tasks').select('id').eq('workspace_id', ws.id).eq('parent_task_id', id)
  const taskIds = [id, ...(kids ?? []).map((k) => k.id)]
  const { data: atts } = await supabase
    .from('task_attachments')
    .select('storage_path')
    .eq('workspace_id', ws.id)
    .in('task_id', taskIds)
  if (atts?.length) {
    const { error: rmErr } = await supabase.storage.from(ATTACHMENT_BUCKET).remove(atts.map((a) => a.storage_path))
    if (rmErr) return dbError(rmErr, 'Could not delete attachments')
  }

  const { data, error } = await supabase.from('tasks').delete().eq('workspace_id', ws.id).eq('id', id).select('id')
  if (error) return dbError(error)
  if (!data?.length) return bad('Task not found', 404)
  return new Response(null, { status: 204 })
}
