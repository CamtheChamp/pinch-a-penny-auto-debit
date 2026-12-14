import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson, TASK_LIST_COLUMNS } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

const COMPLETED_PAGE = 100

// GET ?view=open (default): every open task in the project, subtasks included
//   (they carry their parent's project_id), so the client can show counts.
// GET ?view=completed&offset=n: top-level completed tasks, newest first, paged.
export async function GET(req: NextRequest, ctx: RouteContext<'/api/tasks/projects/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad project id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const view = req.nextUrl.searchParams.get('view') === 'completed' ? 'completed' : 'open'
  const offset = Math.max(0, Number(req.nextUrl.searchParams.get('offset')) || 0)

  const [project, sections] = await Promise.all([
    supabase
      .from('task_projects')
      .select('id, name, notes, color, archived, position')
      .eq('workspace_id', ws.id)
      .eq('id', id)
      .maybeSingle(),
    supabase
      .from('task_sections')
      .select('id, name, position')
      .eq('workspace_id', ws.id)
      .eq('project_id', id)
      .order('position'),
  ])
  if (project.error) return dbError(project.error)
  if (!project.data) return bad('Project not found', 404)
  if (sections.error) return dbError(sections.error)

  let q = supabase
    .from('tasks')
    .select(`${TASK_LIST_COLUMNS}, task_comments(count), task_attachments(count)`)
    .eq('workspace_id', ws.id)
    .eq('project_id', id)

  if (view === 'open') {
    q = q.is('completed_at', null).order('position').limit(5000)
  } else {
    q = q
      .not('completed_at', 'is', null)
      .is('parent_task_id', null)
      .order('completed_at', { ascending: false })
      .range(offset, offset + COMPLETED_PAGE - 1)
  }
  const tasks = await q
  if (tasks.error) return dbError(tasks.error)

  const rows = (tasks.data ?? []).map((t) => {
    const row = t as unknown as Record<string, unknown> & {
      task_comments?: { count: number }[]
      task_attachments?: { count: number }[]
    }
    const { task_comments, task_attachments, ...rest } = row
    return {
      ...rest,
      comment_count: task_comments?.[0]?.count ?? 0,
      attachment_count: task_attachments?.[0]?.count ?? 0,
    }
  })

  return Response.json({
    project: project.data,
    sections: sections.data ?? [],
    tasks: rows,
    view,
    hasMore: view === 'completed' && rows.length === COMPLETED_PAGE,
  })
}

export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/tasks/projects/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad project id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as Record<string, unknown> | null
  const changes: Record<string, unknown> = {}
  if (typeof body?.name === 'string') {
    const name = body.name.trim().slice(0, 200)
    if (!name) return bad('Project name is required')
    changes.name = name
  }
  if (typeof body?.notes === 'string' || body?.notes === null) changes.notes = body.notes
  if (typeof body?.archived === 'boolean') changes.archived = body.archived
  if (typeof body?.position === 'number' && Number.isFinite(body.position)) changes.position = body.position
  if (!Object.keys(changes).length) return bad('Nothing to update')

  const { data, error } = await supabase
    .from('task_projects')
    .update(changes)
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .select('id, name, notes, color, archived, position')
    .maybeSingle()
  if (error) return dbError(error)
  if (!data) return bad('Project not found', 404)
  return Response.json(data)
}
