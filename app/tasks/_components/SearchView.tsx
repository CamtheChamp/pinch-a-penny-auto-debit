'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { addDays, dueStatus, findTerm, formatDue, searchTerms } from '@/lib/tasks'
import { api } from './api'
import { useTasks } from './context'
import type { TaskItem } from './types'
import { Avatar, CheckCircle, Icon, icons } from './ui'

interface Hit extends TaskItem {
  matched: 'title' | 'notes' | 'comment' | null
  snippet: string | null
  project_name: string | null
  section_name: string | null
  parent_title: string | null
  assignee_name: string | null
}

interface SearchResponse {
  results: Hit[]
  total: number
  hasMore: boolean
  truncated: boolean
  terms: string[]
}

const PAGE = 25
const FILTER_KEYS = [
  'q', 'project_id', 'section_id', 'assignee', 'created_by', 'follower', 'commented_by', 'status', 'due', 'due_from', 'due_to',
  'completed_from', 'completed_to', 'created_from', 'created_to', 'has_attachments', 'is_subtask', 'sort', 'dir',
] as const
const MORE_KEYS = [
  'due', 'due_from', 'due_to', 'completed_from', 'completed_to', 'created_from', 'created_to', 'created_by', 'follower',
  'commented_by', 'has_attachments', 'is_subtask', 'sort', 'dir',
]

const SELECT = 'border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white min-w-0'
const LABEL = 'flex flex-col gap-1 text-xs text-gray-500'

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length || !findTerm(text, terms)) return <>{text}</>
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-yellow-200 text-inherit rounded-sm px-0.5">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  )
}

export default function SearchView() {
  const { workspace, members, projects, today, version, openTask } = useTasks()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  const get = (k: string) => params.get(k) ?? ''
  const [qInput, setQInput] = useState(get('q'))
  const [moreOpen, setMoreOpen] = useState(() => MORE_KEYS.some((k) => params.has(k) && k !== 'sort'))
  const [hits, setHits] = useState<Hit[]>([])
  const [meta, setMeta] = useState<{ total: number; hasMore: boolean; truncated: boolean; terms: string[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Set<string>>(new Set())

  // The filters part of the URL (everything but ?task=), so opening a task doesn't re-run the search.
  const filterQs = useMemo(() => {
    const p = new URLSearchParams()
    for (const k of FILTER_KEYS) for (const v of params.getAll(k)) p.append(k, v)
    return p.toString()
  }, [params])

  const setParams = useCallback(
    (changes: Record<string, string | string[] | null>, mode: 'push' | 'replace' = 'push') => {
      const p = new URLSearchParams(params.toString())
      for (const [k, v] of Object.entries(changes)) {
        p.delete(k)
        for (const x of Array.isArray(v) ? v : v ? [v] : []) p.append(k, x)
      }
      p.delete('offset')
      const qs = p.toString()
      router[mode](qs ? `${pathname}?${qs}` : pathname, { scroll: false })
    },
    [params, pathname, router],
  )

  // Typing in the box updates the URL (replace) after a short pause.
  const lastUrlQ = useRef(get('q'))
  useEffect(() => {
    const urlQ = params.get('q') ?? ''
    if (urlQ !== lastUrlQ.current) {
      lastUrlQ.current = urlQ
      setQInput(urlQ) // back/forward or saved search changed it
    }
  }, [params])
  useEffect(() => {
    if (qInput.trim() === lastUrlQ.current.trim()) return
    const t = setTimeout(() => {
      lastUrlQ.current = qInput.trim()
      setParams({ q: qInput.trim() || null }, 'replace')
    }, 350)
    return () => clearTimeout(t)
  }, [qInput, setParams])

  // First page whenever the filters change (or a task changed elsewhere).
  useEffect(() => {
    const ctrl = { cancelled: false }
    setLoading(true)
    const p = new URLSearchParams(filterQs)
    p.set('limit', String(PAGE))
    api<SearchResponse>(`/api/tasks/search?${p}`)
      .then((r) => {
        if (ctrl.cancelled) return
        setHits(r.results)
        setMeta({ total: r.total, hasMore: r.hasMore, truncated: r.truncated, terms: r.terms })
        setError(null)
      })
      .catch((e) => !ctrl.cancelled && setError((e as Error).message))
      .finally(() => !ctrl.cancelled && setLoading(false))
    return () => {
      ctrl.cancelled = true
    }
  }, [filterQs, version])

  async function loadMore() {
    setLoadingMore(true)
    try {
      const p = new URLSearchParams(filterQs)
      p.set('limit', String(PAGE))
      p.set('offset', String(hits.length))
      const r = await api<SearchResponse>(`/api/tasks/search?${p}`)
      setHits((h) => [...h, ...r.results.filter((x) => !h.some((y) => y.id === x.id))])
      setMeta({ total: r.total, hasMore: r.hasMore, truncated: r.truncated, terms: r.terms })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  async function toggle(t: Hit) {
    setBusy((b) => new Set(b).add(t.id))
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { completed: !t.completed_at } })
      setHits((h) => h.map((x) => (x.id === t.id ? { ...x, completed_at: t.completed_at ? null : new Date().toISOString() } : x)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy((b) => {
        const n = new Set(b)
        n.delete(t.id)
        return n
      })
    }
  }

  const projectIds = params.getAll('project_id').flatMap((v) => v.split(',')).filter(Boolean)
  const activeMore = MORE_KEYS.filter((k) => k !== 'sort' && k !== 'dir' && params.has(k)).length
  const hasAny = FILTER_KEYS.some((k) => params.has(k))
  const terms = meta?.terms ?? searchTerms(get('q'))

  const memberOptions = (
    <>
      {members.map((m) => (
        <option key={m.id} value={m.id}>
          {m.display_name}
          {m.active ? '' : ' (inactive)'}
        </option>
      ))}
    </>
  )

  const weekStart = addDays(today, -6)
  const quick: { label: string; qs: Record<string, string> }[] = [
    { label: 'My open tasks', qs: { assignee: 'me', status: 'open', sort: 'due' } },
    { label: 'Overdue', qs: { due: 'overdue', status: 'open', sort: 'due' } },
    { label: 'Due this week', qs: { due: 'this_week', status: 'open', sort: 'due' } },
    { label: 'Completed this week', qs: { status: 'completed', completed_from: weekStart, sort: 'completed' } },
    { label: 'Unassigned', qs: { assignee: 'none', status: 'open' } },
    { label: 'Created by me', qs: { created_by: 'me', sort: 'created' } },
  ]

  const status = get('status') || 'all'

  return (
    <div>
      <h1 className="text-xl font-semibold text-gray-900 mb-3">Search tasks</h1>

      <div className="flex flex-wrap gap-1.5 mb-3">
        {quick.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => {
              setQInput('')
              lastUrlQ.current = ''
              const p = new URLSearchParams()
              for (const [k, v] of Object.entries(s.qs)) p.set(k, v)
              router.push(`${pathname}?${p}`, { scroll: false })
            }}
            className="px-2.5 py-1 rounded-full border border-gray-300 bg-white text-xs text-gray-700 hover:bg-gray-100"
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-3 mb-4 space-y-3">
        <div className="flex items-center gap-2 border border-gray-300 rounded-md px-3 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600">
          <Icon className="w-4 h-4 text-gray-500">{icons.search}</Icon>
          <input
            type="search"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search titles, notes and comments (name, phone, address)…"
            className="flex-1 py-2 text-sm outline-none bg-transparent min-w-0"
            aria-label="Search text"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className={LABEL}>
            Status
            <select value={status} onChange={(e) => setParams({ status: e.target.value === 'all' ? null : e.target.value })} className={SELECT}>
              <option value="all">Open &amp; completed</option>
              <option value="open">Open</option>
              <option value="completed">Completed</option>
            </select>
          </label>
          <label className={LABEL}>
            Assignee
            <select value={get('assignee')} onChange={(e) => setParams({ assignee: e.target.value || null })} className={SELECT}>
              <option value="">Anyone</option>
              <option value="me">Me</option>
              <option value="none">Unassigned</option>
              {memberOptions}
            </select>
          </label>
          <label className={`${LABEL} col-span-2`}>
            Project
            <select
              value=""
              onChange={(e) => e.target.value && setParams({ project_id: [...projectIds, e.target.value] })}
              className={SELECT}
            >
              <option value="">{projectIds.length ? 'Add another project…' : 'Any project'}</option>
              {projects
                .filter((p) => !projectIds.includes(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.archived ? ' (archived)' : ''}
                  </option>
                ))}
            </select>
          </label>
        </div>

        {projectIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {projectIds.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setParams({ project_id: projectIds.filter((x) => x !== id) })}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs text-blue-800"
                aria-label="Remove project filter"
              >
                {projects.find((p) => p.id === id)?.name ?? 'Unknown project'}
                <Icon className="w-3 h-3">{icons.close}</Icon>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} className="text-sm text-blue-700 hover:underline inline-flex items-center gap-1">
            <Icon className={`w-3.5 h-3.5 transition-transform ${moreOpen ? 'rotate-90' : ''}`}>{icons.chevron}</Icon>
            More filters{activeMore > 0 && ` (${activeMore})`}
          </button>
          {hasAny && (
            <button
              type="button"
              onClick={() => {
                setQInput('')
                lastUrlQ.current = ''
                router.push(pathname, { scroll: false })
              }}
              className="text-sm text-gray-600 hover:underline"
            >
              Clear all
            </button>
          )}
        </div>

        {moreOpen && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-gray-100">
            <label className={LABEL}>
              Due
              <select value={get('due')} onChange={(e) => setParams({ due: e.target.value || null })} className={SELECT}>
                <option value="">Any time</option>
                <option value="overdue">Overdue</option>
                <option value="today">Today</option>
                <option value="this_week">This week</option>
                <option value="no_date">No due date</option>
              </select>
            </label>
            <label className={LABEL}>
              Due from
              <input type="date" value={get('due_from')} onChange={(e) => setParams({ due_from: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Due to
              <input type="date" value={get('due_to')} onChange={(e) => setParams({ due_to: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Subtasks
              <select value={get('is_subtask')} onChange={(e) => setParams({ is_subtask: e.target.value || null })} className={SELECT}>
                <option value="">Include subtasks</option>
                <option value="exclude">Tasks only</option>
                <option value="only">Subtasks only</option>
              </select>
            </label>
            <label className={LABEL}>
              Completed from
              <input type="date" value={get('completed_from')} onChange={(e) => setParams({ completed_from: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Completed to
              <input type="date" value={get('completed_to')} onChange={(e) => setParams({ completed_to: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Created from
              <input type="date" value={get('created_from')} onChange={(e) => setParams({ created_from: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Created to
              <input type="date" value={get('created_to')} onChange={(e) => setParams({ created_to: e.target.value || null })} className={SELECT} />
            </label>
            <label className={LABEL}>
              Created by
              <select value={get('created_by')} onChange={(e) => setParams({ created_by: e.target.value || null })} className={SELECT}>
                <option value="">Anyone</option>
                <option value="me">Me</option>
                {memberOptions}
              </select>
            </label>
            <label className={LABEL}>
              Following
              <select value={get('follower')} onChange={(e) => setParams({ follower: e.target.value || null })} className={SELECT}>
                <option value="">Anyone</option>
                <option value="me">Me</option>
                {memberOptions}
              </select>
            </label>
            <label className={LABEL}>
              Commented by
              <select value={get('commented_by')} onChange={(e) => setParams({ commented_by: e.target.value || null })} className={SELECT}>
                <option value="">Anyone</option>
                <option value="me">Me</option>
                {memberOptions}
              </select>
            </label>
            <label className={LABEL}>
              Attachments
              <select value={get('has_attachments')} onChange={(e) => setParams({ has_attachments: e.target.value || null })} className={SELECT}>
                <option value="">Either</option>
                <option value="true">Has attachments</option>
                <option value="false">No attachments</option>
              </select>
            </label>
            <label className={LABEL}>
              Sort by
              <select value={get('sort')} onChange={(e) => setParams({ sort: e.target.value || null })} className={SELECT}>
                <option value="">{get('q') ? 'Best match' : 'Recently modified'}</option>
                {get('q') && <option value="modified">Recently modified</option>}
                <option value="due">Due date</option>
                <option value="created">Created</option>
                <option value="completed">Completed</option>
              </select>
            </label>
            <label className={LABEL}>
              Order
              <select value={get('dir')} onChange={(e) => setParams({ dir: e.target.value || null })} className={SELECT}>
                <option value="">Default</option>
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
            </label>
          </div>
        )}
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-700 mb-3">{error}</div>}

      <div className="text-xs text-gray-500 mb-2" aria-live="polite">
        {loading ? 'Searching…' : meta ? `${meta.total} ${meta.total === 1 ? 'task' : 'tasks'}` : ''}
        {meta?.truncated && !loading && ' · very broad filters were trimmed; narrow the search for complete results'}
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        {!loading && hits.length === 0 && <div className="px-4 py-8 text-sm text-gray-500 text-center">No tasks match these filters.</div>}
        {hits.map((t) => (
          <ResultRow key={t.id} t={t} terms={terms} today={today} busy={busy.has(t.id)} onToggle={toggle} onOpen={openTask} assignee={t.assignee_member_id ? members.find((m) => m.id === t.assignee_member_id) : undefined} me={workspace.memberId} />
        ))}
      </div>

      {meta?.hasMore && (
        <div className="text-center mt-4">
          <button type="button" onClick={loadMore} disabled={loadingMore} className="px-4 py-2 rounded-md border border-gray-300 bg-white text-sm hover:bg-gray-50 disabled:opacity-50">
            {loadingMore ? 'Loading…' : `Load more (${meta.total - hits.length} left)`}
          </button>
        </div>
      )}
    </div>
  )
}

function ResultRow({
  t, terms, today, busy, onToggle, onOpen, assignee,
}: {
  t: Hit
  terms: string[]
  today: string
  busy: boolean
  onToggle: (t: Hit) => void
  onOpen: (id: string) => void
  assignee: { id: string; display_name: string } | undefined
  me: string
}) {
  const done = !!t.completed_at
  const status = done ? null : dueStatus(t.due_on, today)
  const dueColor = status === 'overdue' ? 'text-red-700 font-medium' : status === 'today' ? 'text-green-700 font-medium' : 'text-gray-500'
  const where: ReactNode[] = []
  if (t.parent_title) where.push(<span key="p">Subtask of {t.parent_title}</span>)
  where.push(<span key="proj">{t.project_name ?? 'No project'}</span>)
  if (t.section_name) where.push(<span key="s">{t.section_name}</span>)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(t.id)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(t.id)}
      className="flex items-start gap-3 px-3 py-2.5 border-b border-gray-100 last:border-b-0 cursor-pointer hover:bg-gray-50 focus:outline-none focus:bg-blue-50"
    >
      <CheckCircle done={done} busy={busy} onClick={() => onToggle(t)} />
      <div className="flex-1 min-w-0">
        <div className={`text-sm break-words ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
          {t.title ? <Highlight text={t.title} terms={terms} /> : <span className="text-gray-400">Untitled task</span>}
        </div>
        <div className="text-xs text-gray-500 flex flex-wrap gap-x-1.5">
          {where.map((w, i) => (
            <Fragment key={i}>
              {i > 0 && <span aria-hidden>·</span>}
              {w}
            </Fragment>
          ))}
        </div>
        {t.snippet && (
          <div className="mt-0.5 text-xs text-gray-600 break-words">
            <span className="text-gray-400">{t.matched === 'comment' ? 'Comment: ' : 'Notes: '}</span>
            <Highlight text={t.snippet} terms={terms} />
          </div>
        )}
      </div>
      <div className="flex items-center gap-2.5 shrink-0 text-xs pt-0.5">
        {done ? (
          <span className="text-gray-500">Done {t.completed_at!.slice(0, 10)}</span>
        ) : (
          t.due_on && <span className={dueColor}>{formatDue(t.due_on, today)}</span>
        )}
        {assignee && <Avatar member={assignee} />}
      </div>
    </div>
  )
}
