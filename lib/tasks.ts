// Pure helpers for the Tasks module (no Next/Supabase imports) so the logic
// the API routes depend on can be unit tested. Data access lives in the
// route handlers under app/api/tasks, which follow the workspace tenancy
// rules in CLAUDE.md ("Workspaces & Tasks tenancy").

import { nextDueDate, type RecurrenceRule } from './recurrence'

// ---------------------------------------------------------------- shapes

export interface TaskRecord {
  id: string
  workspace_id: string
  project_id: string | null
  section_id: string | null
  parent_task_id: string | null
  title: string
  notes: string | null
  assignee_member_id: string | null
  due_on: string | null
  completed_at: string | null
  completed_by_member_id: string | null
  recurrence: RecurrenceRule | null
  is_pinned: boolean
  position: number
  created_by_member_id: string | null
  created_at: string
  updated_at: string
}

/** Columns a client may change through PATCH /api/tasks/[id]. */
export const EDITABLE_TASK_FIELDS = [
  'title',
  'notes',
  'assignee_member_id',
  'due_on',
  'section_id',
  'position',
  'is_pinned',
  'recurrence',
] as const
export type EditableTaskField = (typeof EDITABLE_TASK_FIELDS)[number]

// ---------------------------------------------------------------- dates

/** Today's calendar date in the store's time zone (Florida), as YYYY-MM-DD. */
export function todayInStoreTz(now: Date = new Date(), timeZone = 'America/New_York'): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function dayNumber(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)
}

export function addDays(ymd: string, days: number): string {
  const n = dayNumber(ymd) + days
  return new Date(n * 86_400_000).toISOString().slice(0, 10)
}

export type DueStatus = 'overdue' | 'today' | 'tomorrow' | 'this_week' | 'later'

export function dueStatus(dueOn: string | null, today: string): DueStatus | null {
  if (!dueOn) return null
  const diff = dayNumber(dueOn) - dayNumber(today)
  if (diff < 0) return 'overdue'
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  if (diff <= 7) return 'this_week'
  return 'later'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Short human label: "Today", "Tomorrow", "Yesterday", "Fri", "Dec 3", "Dec 3, 2025". */
export function formatDue(dueOn: string, today: string): string {
  const diff = dayNumber(dueOn) - dayNumber(today)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  const [y, m, d] = dueOn.split('-').map(Number)
  if (diff > 1 && diff < 7) return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  const sameYear = y === Number(today.slice(0, 4))
  return sameYear ? `${MONTHS[m - 1]} ${d}` : `${MONTHS[m - 1]} ${d}, ${y}`
}

// ---------------------------------------------------------------- my tasks

export type MyTaskBucket = 'overdue' | 'today' | 'upcoming' | 'later' | 'no_date'

export const MY_TASK_BUCKETS: { key: MyTaskBucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'no_date', label: 'No due date' },
]

export function myTaskBucket(dueOn: string | null, today: string): MyTaskBucket {
  const s = dueStatus(dueOn, today)
  if (s === null) return 'no_date'
  if (s === 'overdue') return 'overdue'
  if (s === 'today') return 'today'
  if (s === 'later') return 'later'
  return 'upcoming'
}

/** Groups tasks into My Tasks buckets; each bucket sorted by due date, then title. */
export function groupMyTasks<T extends { due_on: string | null; title: string }>(
  tasks: T[],
  today: string,
): Record<MyTaskBucket, T[]> {
  const out: Record<MyTaskBucket, T[]> = { overdue: [], today: [], upcoming: [], later: [], no_date: [] }
  for (const t of tasks) out[myTaskBucket(t.due_on, today)].push(t)
  for (const list of Object.values(out)) {
    list.sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') || a.title.localeCompare(b.title))
  }
  return out
}

// ---------------------------------------------------------------- ordering

/** A position strictly between two neighbours (either may be missing). */
export function positionBetween(before: number | null | undefined, after: number | null | undefined): number {
  const hasBefore = typeof before === 'number' && Number.isFinite(before)
  const hasAfter = typeof after === 'number' && Number.isFinite(after)
  if (hasBefore && hasAfter) return (before + after) / 2
  if (hasBefore) return before + 1024
  if (hasAfter) return after - 1024
  return 0
}

/** Position for a new item appended after the current last one. */
export function positionAtEnd(positions: number[]): number {
  if (!positions.length) return 1024
  return Math.max(...positions) + 1024
}

// ---------------------------------------------------------------- completion

export interface CompletionResult {
  /** Columns to update on the completed task. */
  update: { completed_at: string; completed_by_member_id: string }
  /** Insert payload for the next copy of a repeating task, or null. */
  nextOccurrence: Omit<TaskRecord, 'id' | 'created_at' | 'updated_at' | 'completed_at' | 'completed_by_member_id'> & {
    completed_at: null
    completed_by_member_id: null
  } | null
}

/**
 * Completing a task. If it repeats, Asana-style, the next copy is created with
 * the next due date and the same project, section, assignee, notes and rule.
 * The rule moves to the new copy; the completed one keeps none, so completing
 * it again (after a reopen) can't spawn a second copy.
 */
export function completeTask(
  task: TaskRecord,
  actorMemberId: string,
  now: Date,
  today: string = todayInStoreTz(now),
): CompletionResult {
  const update = { completed_at: now.toISOString(), completed_by_member_id: actorMemberId }
  const rule = task.recurrence
  if (!rule || rule.kind === 'never') return { update, nextOccurrence: null }

  const nextDue = nextDueDate(rule, task.due_on ?? today)
  if (!nextDue) return { update, nextOccurrence: null }

  return {
    update,
    nextOccurrence: {
      workspace_id: task.workspace_id,
      project_id: task.project_id,
      section_id: task.section_id,
      parent_task_id: task.parent_task_id,
      title: task.title,
      notes: task.notes,
      assignee_member_id: task.assignee_member_id,
      due_on: nextDue,
      completed_at: null,
      completed_by_member_id: null,
      recurrence: rule,
      is_pinned: task.is_pinned,
      position: task.position,
      created_by_member_id: actorMemberId,
    },
  }
}

// ---------------------------------------------------------------- search

/** Escapes LIKE/ILIKE wildcards so user input matches literally. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export interface SearchPlan {
  /** Text for Postgres websearch_to_tsquery over tasks.search, or null to skip. */
  fullText: string | null
  /** ILIKE pattern (already %-wrapped and escaped) for title/notes/comments, or null. */
  like: string | null
}

/**
 * Staff mostly search by phone number, street address or customer name.
 * English full-text search splits "407-383-9071" into odd tokens and drops
 * short words, so anything with a digit, or a very short query, uses a plain
 * substring match instead; word queries use full-text (ranked) plus a
 * substring match on comments.
 */
export function planSearch(raw: string): SearchPlan | null {
  const q = raw.trim().replace(/\s+/g, ' ').slice(0, 200)
  if (q.length < 2) return null
  // PostgREST or() filter syntax treats , ( ) and double quotes specially; strip them.
  const likeSafe = q.replace(/[,()"]/g, ' ').trim()
  const like = likeSafe ? `%${escapeLike(likeSafe)}%` : null
  const hasDigit = /\d/.test(q)
  if (hasDigit || q.length < 3) return { fullText: null, like }
  return { fullText: q, like }
}

// ---------------------------------------------------------------- validation

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}

export function isYmd(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function isRecurrenceRule(v: unknown): v is RecurrenceRule {
  if (!v || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  const interval = r.interval
  const okInterval = typeof interval === 'number' && Number.isInteger(interval) && interval >= 1 && interval <= 52
  const isDay = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 6
  switch (r.kind) {
    case 'never':
      return true
    case 'weekly':
      return okInterval && Array.isArray(r.daysOfWeek) && r.daysOfWeek.length > 0 && r.daysOfWeek.every(isDay)
    case 'monthly_date':
      return okInterval && typeof r.dayOfMonth === 'number' && Number.isInteger(r.dayOfMonth) && r.dayOfMonth >= 1 && r.dayOfMonth <= 31
    case 'monthly_weekday':
      return okInterval && isDay(r.weekday) && (r.nth === 'last' || [1, 2, 3, 4].includes(r.nth as number))
    case 'yearly':
      return (
        okInterval &&
        typeof r.month === 'number' && Number.isInteger(r.month) && r.month >= 1 && r.month <= 12 &&
        typeof r.dayOfMonth === 'number' && Number.isInteger(r.dayOfMonth) && r.dayOfMonth >= 1 && r.dayOfMonth <= 31
      )
    default:
      return false
  }
}

export type PatchResult =
  | { ok: true; changes: Partial<Pick<TaskRecord, EditableTaskField>>; complete?: boolean }
  | { ok: false; error: string }

/**
 * Validates a PATCH body for a task. Only whitelisted columns pass through,
 * so a client can never set workspace_id, project_id, created_by, etc.
 * `completed: true|false` is reported separately (it has side effects).
 */
export function validateTaskPatch(body: unknown): PatchResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Body must be an object' }
  const b = body as Record<string, unknown>
  const changes: Record<string, unknown> = {}

  if ('title' in b) {
    if (typeof b.title !== 'string') return { ok: false, error: 'title must be a string' }
    changes.title = b.title.slice(0, 500)
  }
  if ('notes' in b) {
    if (b.notes !== null && typeof b.notes !== 'string') return { ok: false, error: 'notes must be a string' }
    changes.notes = b.notes === null ? null : (b.notes as string).slice(0, 50_000)
  }
  for (const k of ['assignee_member_id', 'section_id'] as const) {
    if (k in b) {
      if (b[k] !== null && !isUuid(b[k])) return { ok: false, error: `${k} must be a uuid or null` }
      changes[k] = b[k]
    }
  }
  if ('due_on' in b) {
    if (b.due_on !== null && !isYmd(b.due_on)) return { ok: false, error: 'due_on must be YYYY-MM-DD or null' }
    changes.due_on = b.due_on
  }
  if ('position' in b) {
    if (typeof b.position !== 'number' || !Number.isFinite(b.position)) return { ok: false, error: 'position must be a number' }
    changes.position = b.position
  }
  if ('is_pinned' in b) {
    if (typeof b.is_pinned !== 'boolean') return { ok: false, error: 'is_pinned must be a boolean' }
    changes.is_pinned = b.is_pinned
  }
  if ('recurrence' in b) {
    if (b.recurrence !== null && !isRecurrenceRule(b.recurrence)) return { ok: false, error: 'recurrence is not a valid rule' }
    changes.recurrence = b.recurrence && (b.recurrence as RecurrenceRule).kind === 'never' ? null : b.recurrence
  }
  let complete: boolean | undefined
  if ('completed' in b) {
    if (typeof b.completed !== 'boolean') return { ok: false, error: 'completed must be a boolean' }
    complete = b.completed
  }
  if (!Object.keys(changes).length && complete === undefined) return { ok: false, error: 'Nothing to update' }
  return { ok: true, changes: changes as Partial<Pick<TaskRecord, EditableTaskField>>, complete }
}

// ---------------------------------------------------------------- attachments

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

/** The storage key must be inside this workspace's and this task's folder. */
export function isAttachmentPathFor(path: unknown, workspaceId: string, taskId: string): path is string {
  if (typeof path !== 'string') return false
  const prefix = `${workspaceId}/${taskId}/`
  return path.startsWith(prefix) && path.length > prefix.length && !path.includes('..') && !path.slice(prefix.length).includes('/')
}

export function isImageMime(mime: string | null | undefined): boolean {
  return !!mime && /^image\/(jpeg|png|gif|webp|heic|heif|avif)$/i.test(mime)
}

// ---------------------------------------------------------------- advanced search

export type SearchStatus = 'open' | 'completed' | 'all'
export type SearchDuePreset = 'overdue' | 'today' | 'this_week' | 'no_date'
export type SearchSubtask = 'include' | 'exclude' | 'only'
export type SearchSort = 'relevance' | 'due' | 'created' | 'modified' | 'completed'

export const SEARCH_DEFAULT_LIMIT = 25
export const SEARCH_MAX_LIMIT = 100

export interface SearchFilters {
  q: string
  projectIds: string[]
  sectionId: string | null
  /** member id | 'me' | 'none' */
  assignee: string | null
  /** member id | 'me' */
  createdBy: string | null
  follower: string | null
  commentedBy: string | null
  status: SearchStatus
  dueFrom: string | null
  dueTo: string | null
  due: SearchDuePreset | null
  completedFrom: string | null
  completedTo: string | null
  createdFrom: string | null
  createdTo: string | null
  /** true = only with, false = only without, null = either */
  hasAttachments: boolean | null
  subtask: SearchSubtask
  sort: SearchSort
  dir: 'asc' | 'desc' | null
  limit: number
  offset: number
}

export type SearchParseResult = { ok: true; filters: SearchFilters } | { ok: false; error: string }

interface ParamSource {
  get(name: string): string | null
  getAll(name: string): string[]
}

const DUE_PRESETS: SearchDuePreset[] = ['overdue', 'today', 'this_week', 'no_date']
const SORTS: SearchSort[] = ['relevance', 'due', 'created', 'modified', 'completed']

/** Validates the /api/tasks/search querystring. Pure: 'me' stays 'me' (the route resolves it). */
export function parseSearchFilters(p: ParamSource): SearchParseResult {
  const fail = (error: string): SearchParseResult => ({ ok: false, error })
  const str = (k: string) => {
    const v = p.get(k)?.trim()
    return v ? v : null
  }

  const uuidParam = (k: string, allow: string[] = []): string | null | false => {
    const v = str(k)
    if (v === null) return null
    if (allow.includes(v) || isUuid(v)) return v
    return false
  }
  const ymdParam = (k: string): string | null | false => {
    const v = str(k)
    if (v === null) return null
    return isYmd(v) ? v : false
  }
  const enumParam = <T extends string>(k: string, allowed: readonly T[], dflt: T | null): T | null | false => {
    const v = str(k)
    if (v === null) return dflt
    return (allowed as readonly string[]).includes(v) ? (v as T) : false
  }

  const projectIds: string[] = []
  for (const raw of p.getAll('project_id')) {
    for (const part of raw.split(',')) {
      const v = part.trim()
      if (!v) continue
      if (!isUuid(v)) return fail('project_id must be a UUID')
      if (!projectIds.includes(v)) projectIds.push(v)
    }
  }
  if (projectIds.length > 50) return fail('Too many projects')

  const sectionId = uuidParam('section_id')
  if (sectionId === false) return fail('section_id must be a UUID')
  const assignee = uuidParam('assignee', ['me', 'none'])
  if (assignee === false) return fail("assignee must be a member id, 'me' or 'none'")
  const createdBy = uuidParam('created_by', ['me'])
  if (createdBy === false) return fail("created_by must be a member id or 'me'")
  const follower = uuidParam('follower', ['me'])
  if (follower === false) return fail("follower must be a member id or 'me'")
  const commentedBy = uuidParam('commented_by', ['me'])
  if (commentedBy === false) return fail("commented_by must be a member id or 'me'")

  const status = enumParam<SearchStatus>('status', ['open', 'completed', 'all'], 'all')
  if (status === false || status === null) return fail('status must be open, completed or all')
  const due = enumParam<SearchDuePreset>('due', DUE_PRESETS, null)
  if (due === false) return fail('due must be overdue, today, this_week or no_date')
  const subtask = enumParam<SearchSubtask>('is_subtask', ['include', 'exclude', 'only'], 'include')
  if (subtask === false || subtask === null) return fail('is_subtask must be include, exclude or only')
  const sort = enumParam<SearchSort>('sort', SORTS, null)
  if (sort === false) return fail('Unknown sort')
  const dir = enumParam<'asc' | 'desc'>('dir', ['asc', 'desc'], null)
  if (dir === false) return fail('dir must be asc or desc')

  const dates: Record<string, string | null> = {}
  for (const k of ['due_from', 'due_to', 'completed_from', 'completed_to', 'created_from', 'created_to']) {
    const v = ymdParam(k)
    if (v === false) return fail(`${k} must be a YYYY-MM-DD date`)
    dates[k] = v
  }

  let hasAttachments: boolean | null = null
  const ha = str('has_attachments')
  if (ha !== null) {
    if (ha === 'true' || ha === '1') hasAttachments = true
    else if (ha === 'false' || ha === '0') hasAttachments = false
    else return fail('has_attachments must be true or false')
  }

  const limitRaw = str('limit')
  let limit = SEARCH_DEFAULT_LIMIT
  if (limitRaw !== null) {
    const n = Number(limitRaw)
    if (!Number.isInteger(n) || n < 1) return fail('limit must be a positive integer')
    limit = Math.min(n, SEARCH_MAX_LIMIT)
  }
  const offsetRaw = str('offset')
  let offset = 0
  if (offsetRaw !== null) {
    const n = Number(offsetRaw)
    if (!Number.isInteger(n) || n < 0 || n > 100_000) return fail('offset must be a non-negative integer')
    offset = n
  }

  const q = (p.get('q') ?? '').trim().replace(/\s+/g, ' ').slice(0, 200)

  return {
    ok: true,
    filters: {
      q,
      projectIds,
      sectionId,
      assignee,
      createdBy,
      follower,
      commentedBy,
      status,
      dueFrom: dates.due_from,
      dueTo: dates.due_to,
      due,
      completedFrom: dates.completed_from,
      completedTo: dates.completed_to,
      createdFrom: dates.created_from,
      createdTo: dates.created_to,
      hasAttachments,
      subtask,
      sort: sort ?? (q ? 'relevance' : 'modified'),
      dir,
      limit,
      offset,
    },
  }
}

/** Due-date window for a preset (inclusive bounds); this_week runs through Sunday. */
export function resolveDuePreset(
  preset: SearchDuePreset,
  today: string,
): { from: string | null; to: string | null; noDate: boolean; openOnly: boolean } {
  switch (preset) {
    case 'overdue':
      return { from: null, to: addDays(today, -1), noDate: false, openOnly: true }
    case 'today':
      return { from: today, to: today, noDate: false, openOnly: false }
    case 'this_week': {
      const [y, m, d] = today.split('-').map(Number)
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
      return { from: today, to: addDays(today, (7 - dow) % 7), noDate: false, openOnly: false }
    }
    case 'no_date':
      return { from: null, to: null, noDate: true, openOnly: false }
  }
}

/** ISO instant of 00:00 store-time on a calendar day (handles EST/EDT). */
export function storeDayStartIso(ymd: string, timeZone = 'America/New_York'): string {
  for (const off of ['-04:00', '-05:00']) {
    const d = new Date(`${ymd}T00:00:00${off}`)
    if (todayInStoreTz(d, timeZone) === ymd && todayInStoreTz(new Date(d.getTime() - 1), timeZone) !== ymd) return d.toISOString()
  }
  return new Date(`${ymd}T00:00:00-05:00`).toISOString()
}

/** Words/phrases to look for when highlighting and building snippets. */
export function searchTerms(q: string): string[] {
  const clean = q.trim().replace(/\s+/g, ' ')
  if (clean.length < 2) return []
  // Anything with a digit (phone, address) is matched as one literal phrase.
  if (/\d/.test(clean)) return [clean]
  const words = clean
    .split(' ')
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((w) => w.length >= 2)
  return [...new Set(words)].slice(0, 8)
}

/** Position of the first term occurrence (case-insensitive), or -1. */
export function findTerm(text: string, terms: string[]): { index: number; length: number } | null {
  const lower = text.toLowerCase()
  let best: { index: number; length: number } | null = null
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase())
    if (i >= 0 && (!best || i < best.index)) best = { index: i, length: t.length }
  }
  return best
}

/** A short excerpt of text around the first match (or the start when nothing matches). */
export function buildSnippet(text: string | null | undefined, terms: string[], radius = 60): string | null {
  if (!text) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  const hit = findTerm(flat, terms)
  const start = hit ? Math.max(0, hit.index - radius) : 0
  const end = Math.min(flat.length, (hit ? hit.index + hit.length : 0) + radius * 2 - (hit ? radius : 0))
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}
