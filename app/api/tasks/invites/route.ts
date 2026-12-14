import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isWorkspaceAdmin, type WorkspaceRole } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// POST { email, role } — admins invite someone by email. They sign in at
// /login (Google, or an emailed link) and the invite is accepted then.
export async function POST(req: Request) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, user, ws } = r.ctx
  if (!isWorkspaceAdmin(ws)) return bad('Only admins can invite people', 403)

  const body = (await readJson(req)) as { email?: unknown; role?: unknown } | null
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!EMAIL_RE.test(email) || email.length > 254) return bad('Enter a valid email address')
  const role = (body?.role ?? 'member') as WorkspaceRole
  if (!['owner', 'admin', 'member'].includes(role)) return bad('Bad role')
  if (role === 'owner' && ws.role !== 'owner') return bad('Only an owner can invite an owner', 403)

  const { data: existing, error: mErr } = await supabase
    .from('workspace_members')
    .select('id, active, user_id')
    .eq('workspace_id', ws.id)
    .eq('email', email)
    .maybeSingle()
  if (mErr) return dbError(mErr)
  if (existing?.active && existing.user_id) return bad('That person is already a member')

  const { data, error } = await supabase
    .from('workspace_invites')
    .upsert(
      { workspace_id: ws.id, email, role, invited_by: user.id, accepted_at: null, accepted_by: null },
      { onConflict: 'workspace_id,email' },
    )
    .select('id, email, role, created_at, accepted_at')
    .single()
  if (error) return dbError(error)
  return Response.json(data, { status: 201 })
}
