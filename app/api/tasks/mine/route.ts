import type { NextRequest } from 'next/server'
import { requireWorkspace, bad, dbError, TASK_LIST_COLUMNS } from '@/lib/tasks-api'
import { isUuid } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// GET ?member=<id> — open tasks assigned to a member (default: me), across
// every project, subtasks included.
export async function GET(req: NextRequest) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const member = req.nextUrl.searchParams.get('member') ?? ws.memberId
  if (!isUuid(member)) return bad('Bad member id')

  const { data, error } = await supabase
    .from('tasks')
    .select(`${TASK_LIST_COLUMNS}, task_comments(count), task_attachments(count)`)
    .eq('workspace_id', ws.id)
    .eq('assignee_member_id', member)
    .is('completed_at', null)
    .order('due_on', { ascending: true, nullsFirst: false })
    .limit(2000)
  if (error) return dbError(error)

  const tasks = (data ?? []).map((t) => {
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
  return Response.json({ member, tasks })
}
