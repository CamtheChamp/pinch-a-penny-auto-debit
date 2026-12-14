import { requireWorkspace, bad, dbError, readJson, addFollowers, logActivity, TASK_COLUMNS } from '@/lib/tasks-api'
import { isUuid, isYmd, positionAtEnd } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// Create a task. Subtasks (parent_task_id set) inherit the parent's project so
// project views can count them; they never sit in a section of their own.
export async function POST(req: Request) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const body = (await readJson(req)) as Record<string, unknown> | null
  if (!body) return bad('Body required')
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 500) : ''
  if (!title) return bad('Title is required')
  if (body.assignee_member_id != null && !isUuid(body.assignee_member_id)) return bad('Bad assignee')
  if (body.due_on != null && !isYmd(body.due_on)) return bad('due_on must be YYYY-MM-DD')

  let projectId: string | null = null
  let sectionId: string | null = null
  let parentId: string | null = null

  if (body.parent_task_id != null) {
    if (!isUuid(body.parent_task_id)) return bad('Bad parent task')
    const { data: parent, error } = await supabase
      .from('tasks')
      .select('id, project_id')
      .eq('workspace_id', ws.id)
      .eq('id', body.parent_task_id)
      .maybeSingle()
    if (error) return dbError(error)
    if (!parent) return bad('Parent task not found', 404)
    parentId = parent.id
    projectId = parent.project_id
  } else {
    if (!isUuid(body.project_id)) return bad('project_id is required')
    projectId = body.project_id
    if (body.section_id != null) {
      if (!isUuid(body.section_id)) return bad('Bad section')
      sectionId = body.section_id
    }
  }

  // Append at the end of its list (the section, or the parent's subtasks).
  let siblings = supabase.from('tasks').select('position').eq('workspace_id', ws.id)
  siblings = parentId
    ? siblings.eq('parent_task_id', parentId)
    : sectionId
      ? siblings.eq('project_id', projectId!).eq('section_id', sectionId).is('parent_task_id', null)
      : siblings.eq('project_id', projectId!).is('section_id', null).is('parent_task_id', null)
  const { data: sib } = await siblings.order('position', { ascending: false }).limit(1)

  const assignee = (body.assignee_member_id as string | undefined) ?? null
  const { data: task, error } = await supabase
    .from('tasks')
    .insert({
      workspace_id: ws.id,
      project_id: projectId,
      section_id: sectionId,
      parent_task_id: parentId,
      title,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 50_000) : null,
      assignee_member_id: assignee,
      due_on: (body.due_on as string | undefined) ?? null,
      position: positionAtEnd((sib ?? []).map((s) => s.position)),
      created_by_member_id: ws.memberId,
    })
    .select(TASK_COLUMNS)
    .single()
  if (error) return dbError(error)

  await Promise.all([
    addFollowers(r.ctx, task.id, [ws.memberId, assignee]),
    logActivity(r.ctx, task.id, 'created', assignee ? { assignee_member_id: assignee } : undefined),
  ])
  return Response.json(task, { status: 201 })
}
