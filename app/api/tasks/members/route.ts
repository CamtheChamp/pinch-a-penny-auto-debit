import { requireWorkspace, dbError } from '@/lib/tasks-api'
import { isWorkspaceAdmin } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

// Members (everyone sees the list) plus pending invites (admins only — the
// invites RLS policy is admin-only too).
export async function GET() {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const members = await supabase
    .from('workspace_members')
    .select('id, display_name, email, role, active, user_id, created_at')
    .eq('workspace_id', ws.id)
    .order('active', { ascending: false })
    .order('display_name')
  if (members.error) return dbError(members.error)

  let invites: unknown[] = []
  if (isWorkspaceAdmin(ws)) {
    const inv = await supabase
      .from('workspace_invites')
      .select('id, email, role, created_at, accepted_at')
      .eq('workspace_id', ws.id)
      .is('accepted_at', null)
      .order('created_at', { ascending: false })
    if (inv.error) return dbError(inv.error)
    invites = inv.data ?? []
  }

  return Response.json({
    me: { memberId: ws.memberId, role: ws.role },
    members: (members.data ?? []).map(({ user_id, ...m }) => ({ ...m, signed_up: user_id !== null })),
    invites,
  })
}
