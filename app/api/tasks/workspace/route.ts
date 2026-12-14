import { requireWorkspace, dbError } from '@/lib/tasks-api'
import { todayInStoreTz } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// Everything the Tasks UI needs on load: who I am, who's in the workspace,
// and the project list.
export async function GET() {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const [members, projects] = await Promise.all([
    supabase
      .from('workspace_members')
      .select('id, display_name, email, role, active, user_id')
      .eq('workspace_id', ws.id)
      .order('display_name'),
    supabase
      .from('task_projects')
      .select('id, name, color, archived, position')
      .eq('workspace_id', ws.id)
      .order('position')
      .order('name'),
  ])
  if (members.error) return dbError(members.error)
  if (projects.error) return dbError(projects.error)

  return Response.json({
    workspace: { id: ws.id, name: ws.name, memberId: ws.memberId, role: ws.role, displayName: ws.displayName },
    members: (members.data ?? []).map(({ user_id, ...m }) => ({ ...m, signed_up: user_id !== null })),
    projects: projects.data ?? [],
    today: todayInStoreTz(),
  })
}
