import type { NextRequest } from 'next/server'
import { requireWorkspace, dbError, TASK_LIST_COLUMNS } from '@/lib/tasks-api'
import { planSearch } from '@/lib/tasks'

export const dynamic = 'force-dynamic'

const LIMIT = 50

interface Hit {
  id: string
  completed_at: string | null
  [k: string]: unknown
}

// GET ?q= — searches titles, notes and comments across every project,
// completed tasks included (the history is the point).
export async function GET(req: NextRequest) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const plan = planSearch(req.nextUrl.searchParams.get('q') ?? '')
  if (!plan) return Response.json({ results: [] })

  const ordered: Hit[] = []
  const seen = new Set<string>()
  const add = (rows: Hit[] | null, matched: string) => {
    for (const t of rows ?? []) {
      if (seen.has(t.id)) continue
      seen.add(t.id)
      ordered.push({ ...t, matched })
    }
  }

  const [fullText, likeTasks, likeComments] = await Promise.all([
    plan.fullText
      ? supabase
          .from('tasks')
          .select(TASK_LIST_COLUMNS)
          .eq('workspace_id', ws.id)
          .textSearch('search', plan.fullText, { type: 'websearch', config: 'english' })
          .order('completed_at', { ascending: false, nullsFirst: true })
          .limit(LIMIT)
      : null,
    plan.like
      ? supabase
          .from('tasks')
          .select(TASK_LIST_COLUMNS)
          .eq('workspace_id', ws.id)
          .or(`title.ilike.${plan.like},notes.ilike.${plan.like}`)
          .order('completed_at', { ascending: false, nullsFirst: true })
          .limit(LIMIT)
      : null,
    plan.like
      ? supabase
          .from('task_comments')
          .select('task_id')
          .eq('workspace_id', ws.id)
          .ilike('body', plan.like)
          .order('created_at', { ascending: false })
          .limit(LIMIT)
      : null,
  ])
  if (fullText?.error) return dbError(fullText.error)
  if (likeTasks?.error) return dbError(likeTasks.error)
  if (likeComments?.error) return dbError(likeComments.error)

  add((fullText?.data ?? null) as unknown as Hit[] | null, 'task')
  add((likeTasks?.data ?? null) as unknown as Hit[] | null, 'task')

  const commentTaskIds = [...new Set((likeComments?.data ?? []).map((c) => c.task_id))].filter((id) => !seen.has(id))
  if (commentTaskIds.length) {
    const { data, error } = await supabase
      .from('tasks')
      .select(TASK_LIST_COLUMNS)
      .eq('workspace_id', ws.id)
      .in('id', commentTaskIds)
    if (error) return dbError(error)
    add(data as unknown as Hit[], 'comment')
  }

  // Open tasks first, then the most recently completed.
  const results = ordered.slice(0, LIMIT).sort((a, b) => {
    if (!a.completed_at !== !b.completed_at) return a.completed_at ? 1 : -1
    return (b.completed_at ?? '').localeCompare(a.completed_at ?? '')
  })
  return Response.json({ results })
}
