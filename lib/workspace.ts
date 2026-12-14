import type { SupabaseClient, User } from '@supabase/supabase-js'

// Shared-workspace tenancy for the Tasks module. Unlike the accounting tables
// (per-user, user_id = auth.uid()), task tables are shared by every active
// member of a workspace. RLS (is_workspace_member) is the backstop; app code
// must ALSO filter every task query with .eq('workspace_id', ws.id) and set
// workspace_id on every insert — same defense-in-depth rule as user_id.

export type WorkspaceRole = 'owner' | 'admin' | 'member'

export interface ActiveWorkspace {
  id: string
  name: string
  /** The caller's workspace_members.id — use for assignee/author/created_by columns. */
  memberId: string
  role: WorkspaceRole
  displayName: string
}

interface MembershipRow {
  id: string
  workspace_id: string
  role: WorkspaceRole
  display_name: string
  workspaces: { id: string; name: string } | { id: string; name: string }[] | null
}

/**
 * Resolve the signed-in user's active workspace membership, or null if they
 * have none. If a user ever belongs to several workspaces, the oldest
 * membership wins (no workspace switcher yet).
 */
export async function getActiveWorkspace(supabase: SupabaseClient, user: Pick<User, 'id'>): Promise<ActiveWorkspace | null> {
  const { data, error } = await supabase
    .from('workspace_members')
    .select('id, workspace_id, role, display_name, workspaces(id, name)')
    .eq('user_id', user.id)
    .eq('active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle<MembershipRow>()

  if (error || !data) return null
  const ws = Array.isArray(data.workspaces) ? data.workspaces[0] : data.workspaces
  if (!ws) return null

  return {
    id: ws.id,
    name: ws.name,
    memberId: data.id,
    role: data.role,
    displayName: data.display_name,
  }
}

export function isWorkspaceAdmin(ws: ActiveWorkspace): boolean {
  return ws.role === 'owner' || ws.role === 'admin'
}

/**
 * Whether the user may use the accounting (QuickBooks) side of the app.
 * Missing profile row → false (fail closed).
 */
export async function hasAccountingAccess(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('accounting_enabled')
    .eq('user_id', userId)
    .maybeSingle<{ accounting_enabled: boolean }>()
  if (error || !data) return false
  return data.accounting_enabled === true
}

/** Storage object key for a task attachment: always under `<workspace_id>/`. */
export function taskAttachmentPath(workspaceId: string, taskId: string, filename: string): string {
  const safe = filename.replace(/[^\w.\-]+/g, '_').slice(-120) || 'file'
  return `${workspaceId}/${taskId}/${crypto.randomUUID()}-${safe}`
}
