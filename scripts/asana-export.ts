// Full, resumable backup of an Asana workspace to local disk: projects,
// sections, every task and subtask (open and completed), every story
// (comments + system history), and every attachment file.
//
// Step A + B of the Tasks migration plan. It only ever READS from Asana.
// The output is the source the PennyWise importer loads from, and a backup we
// own regardless of what happens to Asana's free tier.
//
// Run with Node 24+ (runs TypeScript directly, no build step):
//   (the npm script adds --disable-warning=MODULE_TYPELESS_PACKAGE_JSON)
//
//   $env:ASANA_PAT = "<personal access token>"     # PowerShell
//   npm run asana:export -- workspaces
//   npm run asana:export -- crawl  --workspace "Pinch a Penny - Winter Springs" --limit 25
//   npm run asana:export -- crawl  --workspace "Pinch a Penny - Winter Springs" --no-files
//   npm run asana:export -- report --workspace "Pinch a Penny - Winter Springs"
//   npm run asana:export -- crawl  --workspace "Pinch a Penny - Winter Springs"
//   npm run asana:export -- crawl  --workspace "..." --since 2027-01-10T00:00:00Z   # delta
//
// Flags:
//   --out <dir>       output folder (default: ~/AsanaExport/<workspace-slug>, outside the repo:
//                     the data holds customer names, phones, addresses and gate codes)
//   --no-files        metadata only (fast inventory pass; attachments listed with sizes, not downloaded)
//   --limit <n>       only the first n top-level tasks (trial run)
//   --project <gid>   only this project (repeatable)
//   --since <iso>     delta: re-export only tasks modified since this time
//   --concurrency <n> parallel workers (default 4)
//
// Resuming: a task is finished once tasks/<gid>.json exists. Re-running crawl
// skips finished tasks (and only fills in missing attachment files), so it can
// be stopped with Ctrl+C at any time and restarted.
//
// Card data: notes, names and comment text pass through lib/card-redaction.ts
// before they touch disk. redactions.jsonl lists every hit (task/story id and
// field, never the value).

import { mkdir, readFile, readdir, rename, stat, writeFile, appendFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { redactCardData } from '../lib/card-redaction.ts'

// ASANA_API_BASE exists only so the crawler can be tested against a local mock.
const API = process.env.ASANA_API_BASE ?? 'https://app.asana.com/api/1.0'
const REQUESTS_PER_MINUTE = 140 // Asana free tier allows 150/min; leave headroom
const MAX_RETRIES = 6

const TASK_FIELDS = [
  'name', 'resource_subtype', 'notes', 'html_notes',
  'assignee', 'assignee.name', 'assignee.email',
  'completed', 'completed_at', 'completed_by', 'completed_by.name', 'completed_by.email',
  'created_at', 'created_by', 'created_by.name', 'created_by.email', 'modified_at',
  'due_on', 'due_at', 'start_on', 'start_at',
  'followers', 'followers.name', 'followers.email',
  'memberships.project', 'memberships.project.name', 'memberships.section', 'memberships.section.name',
  'parent', 'parent.name', 'num_subtasks', 'num_likes',
  'tags', 'tags.name', 'custom_fields', 'custom_fields.name', 'custom_fields.display_value',
  'dependencies', 'dependents', 'approval_status', 'is_rendered_as_separator', 'permalink_url',
]
// Not part of Asana's documented REST schema but returned in practice; dropped
// automatically if the API refuses it.
const OPTIONAL_TASK_FIELDS = ['recurrence']

const STORY_FIELDS = [
  'created_at', 'created_by', 'created_by.name', 'created_by.email',
  'resource_subtype', 'type', 'text', 'html_text', 'is_pinned', 'is_edited',
  'sticker_name', 'num_likes', 'previews',
]

const ATTACHMENT_FIELDS = [
  'name', 'resource_subtype', 'size', 'host', 'created_at',
  'download_url', 'view_url', 'permanent_url', 'connected_to_app', 'parent',
]

// ---------------------------------------------------------------- args

interface Args {
  command: string
  workspace?: string
  out?: string
  files: boolean
  limit?: number
  projects: string[]
  since?: string
  concurrency: number
}

function parseArgs(argv: string[]): Args {
  const args: Args = { command: argv[0] ?? 'help', files: true, projects: [], concurrency: 4 }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--workspace') args.workspace = next()
    else if (a === '--out') args.out = next()
    else if (a === '--no-files') args.files = false
    else if (a === '--limit') args.limit = Number(next())
    else if (a === '--project') args.projects.push(next())
    else if (a === '--since') args.since = new Date(next()).toISOString()
    else if (a === '--concurrency') args.concurrency = Math.max(1, Number(next()))
    else throw new Error(`Unknown argument: ${a}`)
  }
  return args
}

// ---------------------------------------------------------------- http

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class RateLimiter {
  private stamps: number[] = []
  private chain: Promise<void> = Promise.resolve()
  private pausedUntil = 0
  private readonly perMinute: number
  constructor(perMinute: number) {
    this.perMinute = perMinute
  }

  pause(ms: number) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms)
  }

  take(): Promise<void> {
    const run = async () => {
      for (;;) {
        const now = Date.now()
        if (now < this.pausedUntil) {
          await sleep(this.pausedUntil - now)
          continue
        }
        this.stamps = this.stamps.filter((t) => now - t < 60_000)
        if (this.stamps.length < this.perMinute) {
          this.stamps.push(now)
          return
        }
        await sleep(60_000 - (now - this.stamps[0]) + 25)
      }
    }
    const p = this.chain.then(run)
    this.chain = p.catch(() => undefined)
    return p
  }
}

let token = ''
const limiter = new RateLimiter(REQUESTS_PER_MINUTE)
let requestCount = 0

class AsanaError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function api<T = unknown>(pathAndQuery: string): Promise<{ data: T; next_page: { offset: string } | null }> {
  let attempt = 0
  for (;;) {
    await limiter.take()
    requestCount++
    let res: Response
    try {
      res = await fetch(`${API}${pathAndQuery}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      })
    } catch (err) {
      if (++attempt > MAX_RETRIES) throw err
      await sleep(Math.min(60_000, 1000 * 2 ** attempt))
      continue
    }
    if (res.status === 429) {
      const wait = (Number(res.headers.get('retry-after')) || 30) * 1000
      limiter.pause(wait)
      log(`  rate limited, waiting ${Math.round(wait / 1000)}s`)
      continue
    }
    if (res.status >= 500) {
      if (++attempt > MAX_RETRIES) throw new AsanaError(res.status, `${res.status} on ${pathAndQuery}`)
      await sleep(Math.min(60_000, 1000 * 2 ** attempt))
      continue
    }
    const body = (await res.json().catch(() => ({}))) as {
      data?: T
      next_page?: { offset: string } | null
      errors?: { message: string }[]
    }
    if (!res.ok) {
      const msg = body.errors?.map((e) => e.message).join('; ') || res.statusText
      throw new AsanaError(res.status, `${res.status} ${msg} (${pathAndQuery.split('?')[0]})`)
    }
    return { data: body.data as T, next_page: body.next_page ?? null }
  }
}

async function apiAll<T>(basePath: string, params: Record<string, string>): Promise<T[]> {
  const out: T[] = []
  let offset: string | undefined
  for (;;) {
    const q = new URLSearchParams({ ...params, limit: '100' })
    if (offset) q.set('offset', offset)
    const sep = basePath.includes('?') ? '&' : '?'
    const page = await api<T[]>(`${basePath}${sep}${q}`)
    out.push(...(page.data ?? []))
    if (!page.next_page?.offset) return out
    offset = page.next_page.offset
  }
}

// ---------------------------------------------------------------- types

interface Ref {
  gid: string
  name?: string
  email?: string
}
interface AsanaTask {
  gid: string
  name: string
  notes?: string
  html_notes?: string
  num_subtasks?: number
  modified_at?: string
  completed?: boolean
  parent?: Ref | null
  memberships?: { project?: Ref; section?: Ref }[]
  [k: string]: unknown
}
interface AsanaStory {
  gid: string
  resource_subtype?: string
  text?: string
  html_text?: string
  [k: string]: unknown
}
interface AsanaAttachment {
  gid: string
  name?: string
  size?: number
  host?: string
  download_url?: string | null
  [k: string]: unknown
}
interface ExportedAttachment extends AsanaAttachment {
  local_file: string | null
  download_skipped_reason?: string
}
interface TaskFile {
  exported_at: string
  task: AsanaTask
  subtask_gids: string[]
  stories: AsanaStory[]
  attachments: ExportedAttachment[]
}

// ---------------------------------------------------------------- helpers

function log(msg: string) {
  console.log(`[${new Date().toLocaleTimeString()}] ${msg}`)
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace'
}

function safeFileName(name: string) {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim()
  return (cleaned || 'file').slice(0, 150)
}

async function writeJsonAtomic(file: string, data: unknown) {
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  await rename(tmp, file)
}

let outDir = ''
async function logRedactions(objectType: string, gid: string, field: string, kinds: string[]) {
  if (!kinds.length) return
  await appendFile(
    path.join(outDir, 'redactions.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), object: objectType, gid, field, kinds }) + '\n',
  )
}
async function logError(gid: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  await appendFile(
    path.join(outDir, 'errors.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), gid, message }) + '\n',
  )
}

async function scrub<T extends Record<string, unknown>>(
  objectType: string,
  obj: T,
  fields: string[],
): Promise<T> {
  for (const f of fields) {
    const v = obj[f]
    if (typeof v !== 'string' || !v) continue
    const r = redactCardData(v)
    if (r.redactions.length) {
      ;(obj as Record<string, unknown>)[f] = r.text
      await logRedactions(objectType, String(obj.gid), f, r.redactions)
    }
  }
  return obj
}

// ---------------------------------------------------------------- workspace

async function resolveWorkspace(nameOrGid?: string): Promise<Ref> {
  const all = await apiAll<Ref>('/workspaces', {})
  if (!nameOrGid) {
    console.log('Workspaces this token can see:')
    for (const w of all) console.log(`  ${w.gid}  ${w.name}`)
    throw new Error('Pass --workspace "<name or gid>"')
  }
  const hit = all.find((w) => w.gid === nameOrGid || w.name?.toLowerCase() === nameOrGid.toLowerCase())
  if (!hit) throw new Error(`No workspace named "${nameOrGid}". Run: node scripts/asana-export.ts workspaces`)
  return hit
}

let taskFields = [...TASK_FIELDS, ...OPTIONAL_TASK_FIELDS]

async function listProjectTasks(projectGid: string, since?: string): Promise<AsanaTask[]> {
  const params: Record<string, string> = { opt_fields: taskFields.join(',') }
  if (since) params.modified_since = since
  try {
    return await apiAll<AsanaTask>(`/projects/${projectGid}/tasks`, params)
  } catch (err) {
    if (err instanceof AsanaError && err.status === 400 && taskFields.includes('recurrence')) {
      log('  API rejected the "recurrence" field; continuing without it (repeat rules will need re-entering)')
      taskFields = taskFields.filter((f) => !OPTIONAL_TASK_FIELDS.includes(f))
      return listProjectTasks(projectGid, since)
    }
    throw err
  }
}

// ---------------------------------------------------------------- per task

async function downloadAttachment(att: AsanaAttachment, filesDir: string): Promise<ExportedAttachment> {
  if (att.host && att.host !== 'asana') {
    return { ...att, local_file: null, download_skipped_reason: `external host: ${att.host}` }
  }
  const dir = path.join(filesDir, att.gid)
  const rel = path.join('files', att.gid, safeFileName(att.name ?? att.gid))
  const abs = path.join(outDir, rel)
  if (existsSync(abs)) {
    const s = await stat(abs)
    if (!att.size || s.size === att.size) return { ...att, local_file: rel.replace(/\\/g, '/') }
  }
  // download_url is a short-lived signed link; fetch fresh metadata just before use.
  let url = att.download_url
  if (!url) {
    const fresh = await api<AsanaAttachment>(`/attachments/${att.gid}?opt_fields=download_url,size,host`)
    url = fresh.data.download_url
  }
  if (!url) return { ...att, local_file: null, download_skipped_reason: 'no download_url' }

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url) // signed S3 URL: must NOT carry the Asana token
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer())
      await mkdir(dir, { recursive: true })
      await writeFile(`${abs}.tmp`, buf)
      await rename(`${abs}.tmp`, abs)
      const { download_url: _drop, ...rest } = att
      return { ...rest, size: att.size ?? buf.length, local_file: rel.replace(/\\/g, '/') }
    }
    if (attempt >= 2) throw new Error(`download ${att.gid} failed: HTTP ${res.status}`)
    // Expired link: get a new one.
    const fresh = await api<AsanaAttachment>(`/attachments/${att.gid}?opt_fields=download_url`)
    url = fresh.data.download_url
    if (!url) throw new Error(`download ${att.gid}: no fresh download_url`)
  }
}

async function exportTask(task: AsanaTask, opts: { files: boolean; force: boolean }, queue: AsanaTask[]) {
  const file = path.join(outDir, 'tasks', `${task.gid}.json`)

  if (!opts.force && existsSync(file)) {
    const existing = JSON.parse(await readFile(file, 'utf8')) as TaskFile
    // Re-queue known subtasks so a resumed run still reaches them.
    for (const gid of existing.subtask_gids) queue.push({ gid, name: '', __resume: true })
    if (opts.files && existing.attachments.some((a) => !a.local_file && !a.download_skipped_reason)) {
      existing.attachments = await Promise.all(
        existing.attachments.map((a) =>
          a.local_file || a.download_skipped_reason ? a : downloadAttachment(a, path.join(outDir, 'files')),
        ),
      )
      await writeJsonAtomic(file, existing)
      return 'files'
    }
    return 'skip'
  }

  // Subtasks: listed here, exported as their own task files.
  let subtasks: AsanaTask[] = []
  if ((task.num_subtasks ?? 0) > 0) {
    subtasks = await apiAll<AsanaTask>(`/tasks/${task.gid}/subtasks`, { opt_fields: taskFields.join(',') })
    queue.push(...subtasks)
  }

  const stories = await apiAll<AsanaStory>(`/tasks/${task.gid}/stories`, { opt_fields: STORY_FIELDS.join(',') })
  for (const s of stories) await scrub('story', s, ['text', 'html_text'])

  const atts = await apiAll<AsanaAttachment>('/attachments', {
    parent: task.gid,
    opt_fields: ATTACHMENT_FIELDS.join(','),
  })
  const attachments: ExportedAttachment[] = []
  for (const a of atts) {
    if (opts.files) {
      attachments.push(await downloadAttachment(a, path.join(outDir, 'files')))
    } else {
      const { download_url: _drop, ...rest } = a
      const external = a.host && a.host !== 'asana'
      attachments.push({
        ...rest,
        local_file: null,
        ...(external ? { download_skipped_reason: `external host: ${a.host}` } : {}),
      })
    }
  }

  await scrub('task', task, ['name', 'notes', 'html_notes'])
  const record: TaskFile = {
    exported_at: new Date().toISOString(),
    task,
    subtask_gids: subtasks.map((s) => s.gid),
    stories,
    attachments,
  }
  await writeJsonAtomic(file, record)
  return 'exported'
}

// ---------------------------------------------------------------- crawl

async function crawl(args: Args) {
  const ws = await resolveWorkspace(args.workspace)
  outDir = args.out ?? path.join(homedir(), 'AsanaExport', slug(ws.name ?? ws.gid))
  await mkdir(path.join(outDir, 'tasks'), { recursive: true })
  await mkdir(path.join(outDir, 'files'), { recursive: true })
  log(`Workspace "${ws.name}" (${ws.gid}) -> ${outDir}`)
  const started = new Date().toISOString()

  const users = await apiAll<Ref>(`/workspaces/${ws.gid}/users`, { opt_fields: 'name,email,photo' })
  await writeJsonAtomic(path.join(outDir, 'users.json'), users)

  let projects = await apiAll<Ref & Record<string, unknown>>(`/workspaces/${ws.gid}/projects`, {
    opt_fields: 'name,archived,color,created_at,modified_at,notes,owner,owner.name,team,team.name,members,members.name,default_view,permalink_url',
  })
  if (args.projects.length) projects = projects.filter((p) => args.projects.includes(p.gid))

  const projectRecords = []
  for (const p of projects) {
    const sections = await apiAll<Ref>(`/projects/${p.gid}/sections`, { opt_fields: 'name,created_at' })
    const counts = await api<Record<string, number>>(
      `/projects/${p.gid}/task_counts?opt_fields=num_tasks,num_completed_tasks,num_incomplete_tasks,num_milestones`,
    )
    projectRecords.push({ ...p, sections, task_counts: counts.data })
    log(`Project "${p.name}": ${counts.data.num_tasks ?? '?'} tasks, ${sections.length} sections`)
  }
  await writeJsonAtomic(path.join(outDir, 'projects.json'), projectRecords)

  // Top-level task list, de-duplicated (a task can live in several projects).
  const seen = new Set<string>()
  const queue: AsanaTask[] = []
  for (const p of projectRecords) {
    const tasks = await listProjectTasks(p.gid, args.since)
    for (const t of tasks) {
      if (seen.has(t.gid)) continue
      seen.add(t.gid)
      queue.push(t)
    }
    log(`  listed ${tasks.length} tasks in "${p.name}"${args.since ? ` modified since ${args.since}` : ''}`)
  }
  if (args.limit) queue.splice(args.limit)
  log(`${queue.length} top-level tasks queued (subtasks are discovered as we go)`)

  const totals = { exported: 0, skip: 0, files: 0, failed: 0 }
  const done = new Set<string>()
  let lastProgress = Date.now()
  const force = Boolean(args.since)

  async function worker() {
    for (;;) {
      const next = queue.shift()
      if (!next) return
      if (done.has(next.gid)) continue
      done.add(next.gid)
      try {
        let task = next
        if ((next as { __resume?: boolean }).__resume) {
          // Only the gid is known (subtask of an already-exported parent).
          const file = path.join(outDir, 'tasks', `${next.gid}.json`)
          if (!existsSync(file)) {
            task = (await api<AsanaTask>(`/tasks/${next.gid}?opt_fields=${taskFields.join(',')}`)).data
          }
        }
        const result = await exportTask(task, { files: args.files, force }, queue)
        totals[result as keyof typeof totals]++
      } catch (err) {
        totals.failed++
        await logError(next.gid, err)
        log(`  ! task ${next.gid}: ${err instanceof Error ? err.message : err}`)
      }
      if (Date.now() - lastProgress > 15_000) {
        lastProgress = Date.now()
        log(
          `progress: ${done.size} processed (${totals.exported} new, ${totals.skip} already done, ` +
            `${totals.files} file fills, ${totals.failed} failed), ${queue.length} queued, ${requestCount} API calls`,
        )
      }
    }
  }

  const workers = Array.from({ length: args.concurrency }, () => worker())
  // Workers can drain the queue while another is still adding subtasks.
  while (true) {
    await Promise.all(workers.splice(0))
    if (!queue.length) break
    workers.push(...Array.from({ length: args.concurrency }, () => worker()))
  }

  const manifest = {
    workspace: ws,
    started,
    finished: new Date().toISOString(),
    args: { ...args, workspace: ws.name },
    totals,
    api_calls: requestCount,
    task_fields: taskFields,
  }
  const runsFile = path.join(outDir, 'runs.json')
  const runs = existsSync(runsFile) ? JSON.parse(await readFile(runsFile, 'utf8')) : []
  runs.push(manifest)
  await writeJsonAtomic(runsFile, runs)

  log(
    `Done: ${totals.exported} exported, ${totals.skip} skipped (already done), ${totals.files} file fills, ` +
      `${totals.failed} failed, ${requestCount} API calls.`,
  )
  if (totals.failed) log(`Failures are in ${path.join(outDir, 'errors.jsonl')}. Re-run the same command to retry them.`)
}

// ---------------------------------------------------------------- report (offline)

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n
  let i = -1
  do {
    v /= 1024
    i++
  } while (v >= 1024 && i < units.length - 1)
  return `${v.toFixed(1)} ${units[i]}`
}

async function report(args: Args) {
  if (!args.out) {
    if (!args.workspace) throw new Error('Pass --workspace "<name>" (or --out <dir>)')
    args.out = path.join(homedir(), 'AsanaExport', slug(args.workspace))
  }
  outDir = args.out
  const projects = JSON.parse(await readFile(path.join(outDir, 'projects.json'), 'utf8')) as {
    gid: string
    name: string
    task_counts: Record<string, number>
  }[]
  const files = (await readdir(path.join(outDir, 'tasks'))).filter((f) => f.endsWith('.json'))

  const perProject = new Map<string, { tasks: number; completed: number; open: number }>()
  for (const p of projects) perProject.set(p.gid, { tasks: 0, completed: 0, open: 0 })
  let subtasks = 0
  let comments = 0
  let systemStories = 0
  let attachments = 0
  let attachmentBytes = 0
  let imageCount = 0
  let imageBytes = 0
  let downloaded = 0
  let external = 0
  let withRecurrence = 0
  const byExt = new Map<string, { n: number; bytes: number }>()
  let oldest = ''
  let newest = ''

  for (const f of files) {
    const rec = JSON.parse(await readFile(path.join(outDir, 'tasks', f), 'utf8')) as TaskFile
    const t = rec.task
    if (t.parent) subtasks++
    const created = String(t.created_at ?? '')
    if (created && (!oldest || created < oldest)) oldest = created
    if (created && created > newest) newest = created
    const rec2 = t.recurrence as { type?: string } | undefined
    if (rec2 && rec2.type && rec2.type !== 'never') withRecurrence++
    for (const m of t.memberships ?? []) {
      const c = m.project && perProject.get(m.project.gid)
      if (!c) continue
      c.tasks++
      if (t.completed) c.completed++
      else c.open++
    }
    for (const s of rec.stories) {
      if (s.resource_subtype === 'comment_added') comments++
      else systemStories++
    }
    for (const a of rec.attachments) {
      attachments++
      const size = Number(a.size ?? 0)
      attachmentBytes += size
      if (a.local_file) downloaded++
      if (a.download_skipped_reason?.startsWith('external')) external++
      const ext = (path.extname(a.name ?? '').toLowerCase() || '(none)').slice(0, 10)
      const e = byExt.get(ext) ?? { n: 0, bytes: 0 }
      e.n++
      e.bytes += size
      byExt.set(ext, e)
      if (['.jpg', '.jpeg', '.png', '.heic', '.webp', '.gif'].includes(ext)) {
        imageCount++
        imageBytes += size
      }
    }
  }

  const redactionLines = existsSync(path.join(outDir, 'redactions.jsonl'))
    ? (await readFile(path.join(outDir, 'redactions.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).length
    : 0
  const errorLines = existsSync(path.join(outDir, 'errors.jsonl'))
    ? (await readFile(path.join(outDir, 'errors.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).length
    : 0

  const reencodedEstimate = imageCount * 0.45 * 1024 * 1024 + (attachmentBytes - imageBytes)
  const lines: string[] = []
  lines.push(`# Asana export inventory`, '', `Folder: ${outDir}`, `Generated: ${new Date().toISOString()}`, '')
  lines.push(`Task files: **${files.length}** (of which subtasks: ${subtasks}); created ${oldest.slice(0, 10)} → ${newest.slice(0, 10)}`)
  lines.push(`Repeating tasks: ${withRecurrence}`)
  lines.push(`Comments: **${comments}**; system history entries: ${systemStories}`)
  lines.push(
    `Attachments: **${attachments}** totalling **${fmtBytes(attachmentBytes)}** ` +
      `(${downloaded} downloaded, ${external} on external hosts)`,
  )
  lines.push(
    `Photos: ${imageCount} (${fmtBytes(imageBytes)}); if re-encoded to ≤2048px JPEG, total storage ≈ ${fmtBytes(reencodedEstimate)}`,
  )
  lines.push(`Card-data redactions: ${redactionLines}; errors logged: ${errorLines}`, '')
  lines.push('## Per project (exported vs. Asana counts; subtasks only count where Asana lists them in the project)', '')
  lines.push('| Project | Exported | Asana total | Exported open / completed | Asana open / completed | Match |')
  lines.push('|---|---|---|---|---|---|')
  for (const p of projects) {
    const c = perProject.get(p.gid)!
    const a = p.task_counts ?? {}
    const match = c.tasks === a.num_tasks && c.completed === a.num_completed_tasks ? '✅' : '❌'
    lines.push(
      `| ${p.name.trim()} | ${c.tasks} | ${a.num_tasks ?? '?'} | ${c.open} / ${c.completed} | ` +
        `${a.num_incomplete_tasks ?? '?'} / ${a.num_completed_tasks ?? '?'} | ${match} |`,
    )
  }
  lines.push('', '## Attachments by type', '', '| Extension | Count | Size |', '|---|---|---|')
  for (const [ext, v] of [...byExt.entries()].sort((a, b) => b[1].bytes - a[1].bytes)) {
    lines.push(`| ${ext} | ${v.n} | ${fmtBytes(v.bytes)} |`)
  }

  const text = lines.join('\n') + '\n'
  await writeFile(path.join(outDir, 'inventory.md'), text)
  console.log(text)
  console.log(`(saved to ${path.join(outDir, 'inventory.md')})`)
}

// ---------------------------------------------------------------- main

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.command === 'help' || args.command === '--help') {
    console.log(
      'Usage: node scripts/asana-export.ts <workspaces|crawl|report> [--workspace <name|gid>] ' +
        '[--out <dir>] [--no-files] [--limit n] [--project gid] [--since iso] [--concurrency n]',
    )
    return
  }
  if (args.command === 'report') return report(args)

  token = process.env.ASANA_PAT ?? ''
  if (!token) {
    throw new Error(
      'Set ASANA_PAT to an Asana personal access token (Asana → profile photo → My Settings → Apps → ' +
        'Manage developer apps → Create new token). Read-only use; revoke it after the migration.',
    )
  }
  if (args.command === 'workspaces') {
    await resolveWorkspace(undefined).catch(() => undefined)
    return
  }
  if (args.command === 'crawl') return crawl(args)
  throw new Error(`Unknown command "${args.command}"`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
