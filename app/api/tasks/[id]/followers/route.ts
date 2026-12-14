import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// POST { member_id, following: true|false } — follow or unfollow a task.
export async function POST(req: NextRequest, ctx: RouteContext<'/api/tasks/[id]/followers'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad task id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as { member_id?: unknown; following?: unknown } | null
  if (!isUuid(body?.member_id)) return bad('member_id is required')
  if (typeof body.following !== 'boolean') return bad('following must be a boolean')

  if (body.following) {
    const { error } = await supabase
      .from('task_followers')
      .upsert(
        { workspace_id: ws.id, task_id: id, member_id: body.member_id },
        { onConflict: 'task_id,member_id', ignoreDuplicates: true },
      )
    if (error) return dbError(error)
  } else {
    const { error } = await supabase
      .from('task_followers')
      .delete()
      .eq('workspace_id', ws.id)
      .eq('task_id', id)
      .eq('member_id', body.member_id)
    if (error) return dbError(error)
  }

  const { data, error } = await supabase
    .from('task_followers')
    .select('member_id')
    .eq('workspace_id', ws.id)
    .eq('task_id', id)
  if (error) return dbError(error)
  return Response.json({ followers: (data ?? []).map((f) => f.member_id) })
}
