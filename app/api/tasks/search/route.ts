import type { NextRequest } from 'next/server'
import { requireWorkspace, dbError, bad, TASK_LIST_COLUMNS } from '@/lib/tasks-api'
import {
  addDays,
  buildSnippet,
  findTerm,
  parseSearchFilters,
  planSearch,
  resolveDuePreset,
  searchTerms,
  storeDayStartIso,
  todayInStoreTz,
} from '@/lib/tasks'

export const dynamic = 'force-dynamic'

// Id lists go into the URL of a follow-up query (`id in (...)`), so they are
// capped. When a cap is hit the response says `truncated: true`.
const ID_CAP = 400

interface Row {
  id: string
  title: string
  notes?: string | null
  project_id: string | null
  section_id: string | null
  parent_task_id: string | null
  assignee_member_id: string | null
  completed_at: string | null
  due_on: string | null
  created_at: string
  updated_at: string
  [k: string]: unknown
}

// GET /api/tasks/search — every filter is optional and they combine with AND.
// See parseSearchFilters (lib/tasks.ts) for the accepted parameters.
export async function GET(req: NextRequest) {
  const r = await requireWorkspace()
  if ('res' in r) return r.res
  const { supabase, ws } = r.ctx

  const parsed = parseSearchFilters(req.nextUrl.searchParams)
  if (!parsed.ok) return bad(parsed.error)
  const f = parsed.filters
  const me = (v: string | null) => (v === 'me' ? ws.memberId : v)
  const today = todayInStoreTz()

  const plan = f.q ? planSearch(f.q) : null
  if (f.q && !plan) return Response.json({ results: [], total: 0, hasMore: false, truncated: false, terms: [] })
  const terms = searchTerms(f.q)

  let truncated = false
  // Each entry is a set of task ids a structural filter allows; `exclude` ones are forbidden ids.
  const allow: Set<string>[] = []
  const exclude = new Set<string>()
  const empty = () => Response.json({ results: [], total: 0, hasMore: false, truncated, terms })

  const idsFrom = async (table: 'task_comments' | 'task_followers' | 'task_attachments', col?: string, val?: string) => {
    let q = supabase.from(table).select('task_id').eq('workspace_id', ws.id)
    if (col && val) q = q.eq(col, val)
    const { data, error } = await q.limit(ID_CAP + 1)
    if (error) return { error }
    const ids = [...new Set((data ?? []).map((x) => x.task_id as string))]
    if ((data?.length ?? 0) > ID_CAP) truncated = true
    return { ids: ids.slice(0, ID_CAP) }
  }

  // ---- subquery filters (run in parallel)
  const subs = await Promise.all([
    f.follower ? idsFrom('task_followers', 'member_id', me(f.follower)!) : null,
    f.commentedBy ? idsFrom('task_comments', 'author_member_id', me(f.commentedBy)!) : null,
    f.hasAttachments !== null ? idsFrom('task_attachments') : null,
    plan?.like
      ? supabase
          .from('task_comments')
          .select('task_id')
          .eq('workspace_id', ws.id)
          .ilike('body', plan.like)
          .order('created_at', { ascending: false })
          .limit(ID_CAP)
      : null,
    plan?.fullText
      ? supabase
          .from('tasks')
          .select('id')
          .eq('workspace_id', ws.id)
          .textSearch('search', plan.fullText, { type: 'websearch', config: 'english' })
          .limit(ID_CAP)
      : null,
    plan?.like
      ? supabase
          .from('tasks')
          .select('id')
          .eq('workspace_id', ws.id)
          .or(`title.ilike.${plan.like},notes.ilike.${plan.like}`)
          .limit(ID_CAP)
      : null,
  ])
  const [followSub, commentedSub, attachSub, commentTextSub, fullTextSub, likeSub] = subs
  for (const s of [followSub, commentedSub, attachSub]) if (s && 'error' in s && s.error) return dbError(s.error)
  for (const s of [commentTextSub, fullTextSub, likeSub]) if (s?.error) return dbError(s.error)

  if (followSub && 'ids' in followSub) allow.push(new Set(followSub.ids))
  if (commentedSub && 'ids' in commentedSub) allow.push(new Set(commentedSub.ids))
  if (attachSub && 'ids' in attachSub) {
    const ids = attachSub.ids ?? []
    if (f.hasAttachments) allow.push(new Set(ids))
    else for (const id of ids) exclude.add(id)
  }

  const textIds = new Set<string>()
  if (plan) {
    for (const s of [commentTextSub, fullTextSub, likeSub]) {
      for (const row of (s?.data ?? []) as { id?: string; task_id?: string }[]) textIds.add((row.id ?? row.task_id) as string)
    }
    if ([commentTextSub, fullTextSub, likeSub].some((s) => (s?.data?.length ?? 0) >= ID_CAP)) truncated = true
    allow.push(textIds)
  }

  // Intersect the allow-lists; nothing left means nothing can match.
  let allowed: string[] | null = null
  if (allow.length) {
    const [first, ...rest] = allow
    allowed = [...first].filter((id) => rest.every((s) => s.has(id)) && !exclude.has(id))
    if (!allowed.length) return empty()
  }

  // ---- main query
  const relevance = f.sort === 'relevance' && !!plan
  let q = supabase
    .from('tasks')
    .select(`${TASK_LIST_COLUMNS}, notes`, { count: 'exact' })
    .eq('workspace_id', ws.id)

  if (allowed) q = q.in('id', allowed)
  else if (exclude.size) q = q.not('id', 'in', `(${[...exclude].join(',')})`)
  if (f.projectIds.length) q = q.in('project_id', f.projectIds)
  if (f.sectionId) q = q.eq('section_id', f.sectionId)
  if (f.assignee === 'none') q = q.is('assignee_member_id', null)
  else if (f.assignee) q = q.eq('assignee_member_id', me(f.assignee)!)
  if (f.createdBy) q = q.eq('created_by_member_id', me(f.createdBy)!)

  let status = f.status
  const preset = f.due ? resolveDuePreset(f.due, today) : null
  if (preset?.openOnly && status === 'all') status = 'open'
  if (status === 'open') q = q.is('completed_at', null)
  else if (status === 'completed') q = q.not('completed_at', 'is', null)

  if (preset?.noDate) q = q.is('due_on', null)
  if (preset?.from) q = q.gte('due_on', preset.from)
  if (preset?.to) q = q.lte('due_on', preset.to)
  if (f.dueFrom) q = q.gte('due_on', f.dueFrom)
  if (f.dueTo) q = q.lte('due_on', f.dueTo)
  if (f.completedFrom) q = q.gte('completed_at', storeDayStartIso(f.completedFrom))
  if (f.completedTo) q = q.lt('completed_at', storeDayStartIso(addDays(f.completedTo, 1)))
  if (f.createdFrom) q = q.gte('created_at', storeDayStartIso(f.createdFrom))
  if (f.createdTo) q = q.lt('created_at', storeDayStartIso(addDays(f.createdTo, 1)))

  if (f.subtask === 'only') q = q.not('parent_task_id', 'is', null)
  else if (f.subtask === 'exclude') q = q.is('parent_task_id', null)

  if (!relevance) {
    const dir = f.dir ?? (f.sort === 'due' ? 'asc' : 'desc')
    const col = { due: 'due_on', created: 'created_at', modified: 'updated_at', completed: 'completed_at', relevance: 'updated_at' }[f.sort]
    q = q.order(col, { ascending: dir === 'asc', nullsFirst: false }).order('id')
    q = q.range(f.offset, f.offset + f.limit - 1)
  } else {
    q = q.limit(ID_CAP)
  }

  const { data, count, error } = await q
  if (error) return dbError(error)
  let rows = (data ?? []) as unknown as Row[]
  const total = count ?? rows.length

  // Relevance: title hits, then notes hits, then comment-only hits; open before completed; newest first.
  if (relevance) {
    const rank = (t: Row) => {
      if (terms.length && findTerm(t.title ?? '', terms)) return 0
      if (terms.length && t.notes && findTerm(t.notes, terms)) return 1
      return 2
    }
    rows = rows
      .map((t) => ({ t, k: rank(t) }))
      .sort((a, b) => a.k - b.k || (!a.t.completed_at !== !b.t.completed_at ? (a.t.completed_at ? 1 : -1) : b.t.updated_at.localeCompare(a.t.updated_at)))
      .map((x) => x.t)
    rows = rows.slice(f.offset, f.offset + f.limit)
  }

  // ---- decorate the page: project / section / parent / assignee names, comment matches
  const pageIds = rows.map((t) => t.id)
  const sectionIds = [...new Set(rows.map((t) => t.section_id).filter((x): x is string => !!x))]
  const parentIds = [...new Set(rows.map((t) => t.parent_task_id).filter((x): x is string => !!x))]
  const memberIds = [...new Set(rows.map((t) => t.assignee_member_id).filter((x): x is string => !!x))]
  const projectIds = [...new Set(rows.map((t) => t.project_id).filter((x): x is string => !!x))]

  const [sections, parents, members, projects, comments] = await Promise.all([
    sectionIds.length ? supabase.from('task_sections').select('id, name').eq('workspace_id', ws.id).in('id', sectionIds) : null,
    parentIds.length ? supabase.from('tasks').select('id, title').eq('workspace_id', ws.id).in('id', parentIds) : null,
    memberIds.length ? supabase.from('workspace_members').select('id, display_name').eq('workspace_id', ws.id).in('id', memberIds) : null,
    projectIds.length ? supabase.from('task_projects').select('id, name').eq('workspace_id', ws.id).in('id', projectIds) : null,
    plan?.like && pageIds.length
      ? supabase
          .from('task_comments')
          .select('task_id, body')
          .eq('workspace_id', ws.id)
          .in('task_id', pageIds)
          .ilike('body', plan.like)
          .order('created_at', { ascending: false })
          .limit(200)
      : null,
  ])
  for (const s of [sections, parents, members, projects, comments]) if (s?.error) return dbError(s.error)
  const nameMap = (res: { data?: unknown[] | null } | null, key: string) =>
    new Map(((res?.data ?? []) as unknown as Record<string, string>[]).map((x) => [x.id, x[key]]))
  const sectionName = nameMap(sections, 'name')
  const parentTitle = nameMap(parents, 'title')
  const memberName = nameMap(members, 'display_name')
  const projectName = nameMap(projects, 'name')
  const commentBody = new Map<string, string>()
  for (const c of comments?.data ?? []) if (!commentBody.has(c.task_id)) commentBody.set(c.task_id, c.body)

  const results = rows.map((t) => {
    let matched: 'title' | 'notes' | 'comment' | null = null
    let snippet: string | null = null
    if (terms.length) {
      if (findTerm(t.title ?? '', terms)) matched = 'title'
      else if (t.notes && findTerm(t.notes, terms)) {
        matched = 'notes'
        snippet = buildSnippet(t.notes, terms)
      } else if (commentBody.has(t.id)) {
        matched = 'comment'
        snippet = buildSnippet(commentBody.get(t.id), terms)
      } else if (t.notes) {
        // stemmed full-text hit ("running" for "run"): show the start of the notes
        matched = 'notes'
        snippet = buildSnippet(t.notes, terms)
      }
    }
    const { notes: _notes, ...rest } = t
    void _notes
    return {
      ...rest,
      matched,
      snippet,
      project_name: t.project_id ? projectName.get(t.project_id) ?? null : null,
      section_name: t.section_id ? sectionName.get(t.section_id) ?? null : null,
      parent_title: t.parent_task_id ? parentTitle.get(t.parent_task_id) ?? null : null,
      assignee_name: t.assignee_member_id ? memberName.get(t.assignee_member_id) ?? null : null,
    }
  })

  return Response.json({
    results,
    total,
    hasMore: f.offset + results.length < total,
    truncated,
    terms,
  })
}
