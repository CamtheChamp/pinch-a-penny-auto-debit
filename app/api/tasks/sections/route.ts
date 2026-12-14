import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isUuid, positionAtEnd } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as { project_id?: unknown; name?: unknown } | null
  if (!isUuid(body?.project_id)) return bad('project_id is required')
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 200) : ''
  if (!name) return bad('Section name is required')

  const { data: existing, error: listErr } = await supabase
    .from('task_sections')
    .select('position')
    .eq('workspace_id', ws.id)
    .eq('project_id', body.project_id)
  if (listErr) return dbError(listErr)

  const { data, error } = await supabase
    .from('task_sections')
    .insert({
      workspace_id: ws.id,
      project_id: body.project_id,
      name,
      position: positionAtEnd((existing ?? []).map((s) => s.position)),
    })
    .select('id, name, position')
    .single()
  if (error) return dbError(error)
  return Response.json(data, { status: 201 })
}
