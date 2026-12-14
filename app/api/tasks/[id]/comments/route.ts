import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson, addFollowers } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, ctx: RouteContext<'/api/tasks/[id]/comments'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as { body?: unknown } | null
  const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 20_000) : ''
  if (!text) return bad('Comment is empty')

  const { data: task, error: tErr } = await supabase
    .from('tasks')
    .select('id')
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .maybeSingle()
  if (tErr) return dbError(tErr)
  if (!task) return bad('Task not found', 404)

  const { data, error } = await supabase
    .from('task_comments')
    .insert({ workspace_id: ws.id, task_id: id, author_member_id: ws.memberId, body: text })
    .select('id, author_member_id, body, created_at, updated_at')
    .single()
  if (error) return dbError(error)

  await addFollowers(r.ctx, id, [ws.memberId])
  return Response.json(data, { status: 201 })
}
