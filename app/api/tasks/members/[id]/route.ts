import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, readJson } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'
import { isWorkspaceAdmin, type WorkspaceRole } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member']

// Admins manage members. Owners are protected: only an owner may change an
// owner's row or make someone an owner, and the last active owner can't be
// demoted or deactivated (the workspace would be left unmanageable).
export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/tasks/members/[id]'>) {
  const { id } = await ctx.params
  if (!isUuid(id)) return bad('Bad member id')
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx
  if (!isWorkspaceAdmin(ws)) return bad('Only admins can change members', 403)

  const body = (await readJson(req)) as Record<string, unknown> | null
  const changes: Record<string, unknown> = {}
  if (typeof body?.display_name === 'string') {
    const name = body.display_name.trim().slice(0, 120)
    if (!name) return bad('Name is required')
    changes.display_name = name
  }
  if (body?.role !== undefined) {
    if (!ROLES.includes(body.role as WorkspaceRole)) return bad('Bad role')
    changes.role = body.role
  }
  if (body?.active !== undefined) {
    if (typeof body.active !== 'boolean') return bad('active must be a boolean')
    changes.active = body.active
  }
  if (!Object.keys(changes).length) return bad('Nothing to update')

  const { data: target, error: tErr } = await supabase
    .from('workspace_members')
    .select('id, role, active')
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .maybeSingle()
  if (tErr) return dbError(tErr)
  if (!target) return bad('Member not found', 404)

  const touchesOwner = target.role === 'owner' || changes.role === 'owner'
  if (touchesOwner && ws.role !== 'owner') return bad('Only an owner can change owners', 403)

  const losingOwner = target.role === 'owner' && target.active && (changes.role !== undefined && changes.role !== 'owner' || changes.active === false)
  if (losingOwner) {
    const { count, error } = await supabase
      .from('workspace_members')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', ws.id)
      .eq('role', 'owner')
      .eq('active', true)
    if (error) return dbError(error)
    if ((count ?? 0) <= 1) return bad('The workspace needs at least one active owner')
  }

  const { data, error } = await supabase
    .from('workspace_members')
    .update(changes)
    .eq('workspace_id', ws.id)
    .eq('id', id)
    .select('id, display_name, email, role, active, user_id, created_at')
    .single()
  if (error) return dbError(error)
  const { user_id, ...m } = data
  return Response.json({ ...m, signed_up: user_id !== null })
}
