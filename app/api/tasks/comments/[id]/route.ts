import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'
import { isWorkspaceAdmin } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

// Only the author (or a workspace admin) may edit or delete a comment — the
// same rule the RLS policies enforce.
export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/tasks/comments/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad comment id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as { body?: unknown } | null
  const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 20_000) : ''
  if (!text) return bad('Comment is empty')

  let q = supabase.from('task_comments').update({ body: text }).eq('workspace_id', ws.id).eq('id', id)
  if (!isWorkspaceAdmin(ws)) q = q.eq('author_member_id', ws.memberId)
  const { data, error } = await q.select('id, author_member_id, body, created_at, updated_at').maybeSingle()
  if (error) return dbError(error)
  if (!data) return bad('Comment not found, or not yours to edit', 404)
  return Response.json(data)
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/tasks/comments/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad comment id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  let q = supabase.from('task_comments').delete().eq('workspace_id', ws.id).eq('id', id)
  if (!isWorkspaceAdmin(ws)) q = q.eq('author_member_id', ws.memberId)
  const { data, error } = await q.select('id')
  if (error) return dbError(error)
  if (!data?.length) return bad('Comment not found, or not yours to delete', 404)
  return new Response(null, { status: 204 })
}
