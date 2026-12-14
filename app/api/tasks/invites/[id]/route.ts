import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'
import { isWorkspaceAdmin } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/tasks/invites/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad invite id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx
  if (!isWorkspaceAdmin(ws)) return bad('Only admins can cancel invites', 403)

  const { data, error } = await supabase
    .from('workspace_invites')
    .delete()
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .is('accepted_at', null)
    .select('id')
  if (error) return dbError(error)
  if (!data?.length) return bad('Invite not found', 404)
  return new Response(null, { status: 204 })
}
