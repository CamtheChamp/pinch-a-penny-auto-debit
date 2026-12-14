import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/tasks/sections/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad section id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as Record<string, unknown> | null
  const changes: Record<string, unknown> = {}
  if (typeof body?.name === 'string') changes.name = body.name.trim().slice(0, 200)
  if (typeof body?.position === 'number' && Number.isFinite(body.position)) changes.position = body.position
  if (!Object.keys(changes).length) return bad('Nothing to update')

  const { data, error } = await supabase
    .from('task_sections')
    .update(changes)
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .select('id, name, position')
    .maybeSingle()
  if (error) return dbError(error)
  if (!data) return bad('Section not found', 404)
  return Response.json(data)
}

// Deleting a section keeps its tasks: the FK sets their section_id to null,
// and the UI shows them under "No section".
export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/tasks/sections/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad section id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const { data, error } = await supabase
    .from('task_sections')
    .delete()
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .select('id')
  if (error) return dbError(error)
  if (!data?.length) return bad('Section not found', 404)
  return new Response(null, { status: 204 })
}
