import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { positionAtEnd } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as { name?: unknown } | null
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 200) : ''
  if (!name) return bad('Project name is required')

  const { data: existing } = await supabase.from('task_projects').select('position').eq('workspace_id', ws.id)
  const { data: project, error } = await supabase
    .from('task_projects')
    .insert({
      workspace_id: ws.id,
      name,
      position: positionAtEnd((existing ?? []).map((p) => p.position)),
      created_by_member_id: ws.memberId,
    })
    .select('id, name, color, archived, position')
    .single()
  if (error) return dbError(error)

  // Every project starts with one section so tasks always have a home.
  const { error: sErr } = await supabase
    .from('task_sections')
    .insert({ workspace_id: ws.id, project_id: project.id, name: 'To do', position: 1024 })
  if (sErr) return dbError(sErr)

  return Response.json(project, { status: 201 })
}
