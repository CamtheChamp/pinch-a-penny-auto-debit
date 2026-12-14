'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDue, isImageMime } from '@/lib/tasks'
import type { RecurrenceRule } from '@/lib/recurrence'
import { getBrowserSupabase } from '@/lib/supabase-browser'
import { api } from './api'
import { useTasks } from './context'
import { prepareUpload } from './photo'
import RecurrenceEditor from './RecurrenceEditor'
import type { Activity, Attachment, Comment, TaskDetailData, TaskFull, TaskItem } from './types'
import { Avatar, CheckCircle, formatBytes, formatDateTime, Icon, icons, Linkified } from './ui'

const BUCKET = 'task-attachments'
type Changes = Partial<Pick<TaskFull, 'title' | 'notes' | 'assignee_member_id' | 'due_on' | 'section_id' | 'is_pinned'>> & {
  recurrence?: RecurrenceRule | null
  completed?: boolean
}

const SLIDE_MS = 280

export default function TaskDetail({
  id,
  open,
  animateIn,
  onClose,
  onExited,
}: {
  id: string
  open: boolean
  animateIn: boolean
  onClose: () => void
  onExited: () => void
}) {
  // Slide in on mount (unless switching from another open task), slide out
  // when `open` turns false, then tell the parent to unmount.
  const [shown, setShown] = useState(!animateIn)
  const exitedRef = useRef(onExited)
  exitedRef.current = onExited
  useEffect(() => {
    if (!open) {
      setShown(false)
      const t = setTimeout(() => exitedRef.current(), SLIDE_MS)
      return () => clearTimeout(t)
    }
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
    return () => cancelAnimationFrame(raf)
  }, [open])

  const { members, memberById, projectById, workspace, openTask, refresh, today } = useTasks()
  const [d, setD] = useState<TaskDetailData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; taskId?: string } | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      setD(await api<TaskDetailData>(`/api/tasks/${id}`))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  async function patch(changes: Changes) {
    setSaving(true)
    try {
      const r = await api<{ task: TaskFull; nextTaskId: string | null }>(`/api/tasks/${id}`, { method: 'PATCH', json: changes })
      if (r.nextTaskId) setNotice({ text: 'Done. The next repeat has been created.', taskId: r.nextTaskId })
      await load()
      refresh()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const t = d?.task
  const done = !!t?.completed_at
  const assignable = members.filter((m) => m.active || m.id === t?.assignee_member_id)

  return (
    <div className={`fixed inset-0 z-40 flex justify-end ${open ? '' : 'pointer-events-none'}`}>
      <div
        className={`hidden md:block flex-1 bg-black/25 transition-opacity duration-300 motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />
      <aside
        className={`w-full md:w-[560px] h-full bg-white shadow-2xl flex flex-col will-change-transform transition-transform duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          shown ? 'translate-x-0' : 'translate-x-full'
        }`}
        aria-label="Task details"
      >
        <header className="flex items-center gap-2 px-3 h-14 border-b border-gray-200 shrink-0">
          <button onClick={onClose} className="p-2 rounded hover:bg-gray-100" aria-label="Close">
            <Icon className="w-5 h-5 md:hidden">{icons.back}</Icon>
            <Icon className="w-5 h-5 hidden md:block">{icons.close}</Icon>
          </button>
          {t && (
            <button
              disabled={saving}
              onClick={() => patch({ completed: !done })}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium border ${
                done ? 'bg-green-600 border-green-600 text-white' : 'border-gray-300 text-gray-800 hover:border-green-600 hover:text-green-700'
              }`}
            >
              <Icon className="w-4 h-4">{icons.check}</Icon>
              {done ? 'Completed' : 'Mark complete'}
            </button>
          )}
          <span className="flex-1" />
          {saving && <span className="text-xs text-gray-500">Saving…</span>}
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {error && <div className="p-4 text-sm text-red-700">Couldn&apos;t load this task: {error}</div>}
          {!d && !error && <div className="p-6 text-sm text-gray-500">Loading…</div>}
          {d && t && (
            <div className="px-4 py-4 space-y-5">
              {msg && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-sm rounded-md px-3 py-2">
                  <span className="flex-1">{msg}</span>
                  <button onClick={() => setMsg(null)} aria-label="Dismiss">
                    <Icon>{icons.close}</Icon>
                  </button>
                </div>
              )}
              {notice && (
                <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-800 text-sm rounded-md px-3 py-2">
                  <span className="flex-1">{notice.text}</span>
                  {notice.taskId && (
                    <button className="underline" onClick={() => openTask(notice.taskId!)}>
                      Open it
                    </button>
                  )}
                </div>
              )}

              {d.parent && (
                <button className="text-xs text-blue-700 hover:underline flex items-center gap-1" onClick={() => openTask(d.parent!.id)}>
                  <Icon className="w-3.5 h-3.5">{icons.back}</Icon> Subtask of {d.parent.title || 'Untitled task'}
                </button>
              )}

              <TitleField key={`title-${t.updated_at}`} value={t.title} done={done} onSave={(title) => patch({ title })} />

              <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-3 items-center text-sm">
                <dt className="text-gray-500">Assignee</dt>
                <dd className="flex items-center gap-2">
                  <Avatar member={t.assignee_member_id ? memberById.get(t.assignee_member_id) : null} />
                  <select
                    value={t.assignee_member_id ?? ''}
                    onChange={(e) => patch({ assignee_member_id: e.target.value || null })}
                    className="border border-gray-300 rounded px-2 py-1 text-sm bg-white min-w-0 flex-1 sm:flex-none"
                  >
                    <option value="">Unassigned</option>
                    {assignable.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                        {m.active ? '' : ' (former)'}
                      </option>
                    ))}
                  </select>
                </dd>

                <dt className="text-gray-500">Due date</dt>
                <dd className="flex items-center gap-2">
                  <input
                    type="date"
                    value={t.due_on ?? ''}
                    onChange={(e) => patch({ due_on: e.target.value || null })}
                    className="border border-gray-300 rounded px-2 py-1 text-sm"
                  />
                  {t.due_on && (
                    <>
                      <span className="text-xs text-gray-500">{formatDue(t.due_on, today)}</span>
                      <button className="text-xs text-gray-500 hover:text-gray-900" onClick={() => patch({ due_on: null })}>
                        Clear
                      </button>
                    </>
                  )}
                </dd>

                <dt className="text-gray-500 self-start pt-1">Repeats</dt>
                <dd>
                  <RecurrenceEditor rule={t.recurrence} dueOn={t.due_on ?? today} onChange={(recurrence) => patch({ recurrence })} />
                </dd>

                <dt className="text-gray-500">Project</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <span className="text-gray-800">{(t.project_id && projectById.get(t.project_id)?.name) ?? 'None'}</span>
                  {!t.parent_task_id && d.sections.length > 0 && (
                    <select
                      value={t.section_id ?? ''}
                      onChange={(e) => patch({ section_id: e.target.value || null })}
                      className="border border-gray-300 rounded px-2 py-1 text-sm bg-white"
                      aria-label="Section"
                    >
                      <option value="">No section</option>
                      {d.sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </dd>

                <dt className="text-gray-500">Pinned</dt>
                <dd>
                  <label className="inline-flex items-center gap-2 text-gray-700">
                    <input type="checkbox" checked={t.is_pinned} onChange={(e) => patch({ is_pinned: e.target.checked })} />
                    Keep at the top of its section
                  </label>
                </dd>
              </dl>

              <NotesField key={`notes-${t.updated_at}`} value={t.notes ?? ''} onSave={(notes) => patch({ notes: notes || null })} />

              <Subtasks parentId={t.id} subtasks={d.subtasks} onChanged={load} onError={setMsg} />

              <Attachments taskId={t.id} items={d.attachments} onChanged={load} onError={setMsg} />

              <Comments taskId={t.id} comments={d.comments} attachments={d.attachments} onChanged={load} onError={setMsg} />

              <Followers taskId={t.id} followers={d.followers} onChanged={load} onError={setMsg} />

              <History activity={d.activity} sections={d.sections} />

              <footer className="pt-2 border-t border-gray-100 text-xs text-gray-500 space-y-2">
                <div>
                  Created {formatDateTime(t.created_at)}
                  {t.created_by_member_id && ` by ${memberById.get(t.created_by_member_id)?.display_name ?? 'someone'}`}
                  {t.completed_at &&
                    ` · Completed ${formatDateTime(t.completed_at)}${
                      t.completed_by_member_id ? ` by ${memberById.get(t.completed_by_member_id)?.display_name ?? 'someone'}` : ''
                    }`}
                </div>
                <DeleteTask
                  id={t.id}
                  onDeleted={() => {
                    refresh()
                    onClose()
                  }}
                  onError={setMsg}
                  isSelfCreated={t.created_by_member_id === workspace.memberId}
                />
              </footer>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}

function TitleField({ value, done, onSave }: { value: string; done: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
    }
  }, [v])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={v}
      onChange={(e) => setV(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => v.trim() !== value && v.trim() && onSave(v.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
      placeholder="Task name"
      className={`w-full resize-none overflow-hidden text-xl font-semibold border border-transparent hover:border-gray-300 focus:border-blue-600 rounded px-1 -mx-1 py-0.5 outline-none ${
        done ? 'text-gray-500' : 'text-gray-900'
      }`}
    />
  )
}

function NotesField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(value)
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold text-gray-800">Notes</h3>
        {!editing && (
          <button className="text-xs text-blue-700 hover:underline" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            value={v}
            onChange={(e) => setV(e.target.value)}
            rows={Math.min(16, Math.max(5, v.split('\n').length + 1))}
            className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:border-blue-600 outline-none"
          />
          <div className="flex gap-2">
            <button
              className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-sm"
              onClick={() => {
                setEditing(false)
                if (v !== value) onSave(v)
              }}
            >
              Save
            </button>
            <button
              className="px-3 py-1.5 rounded-md text-sm hover:bg-gray-100"
              onClick={() => {
                setV(value)
                setEditing(false)
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : value ? (
        <div className="text-sm text-gray-800 whitespace-pre-wrap break-words" onDoubleClick={() => setEditing(true)}>
          <Linkified text={value} />
        </div>
      ) : (
        <button className="text-sm text-gray-400" onClick={() => setEditing(true)}>
          Add notes — customer phone, gate code, what&apos;s wrong…
        </button>
      )}
    </div>
  )
}

function Subtasks({
  parentId,
  subtasks,
  onChanged,
  onError,
}: {
  parentId: string
  subtasks: TaskItem[]
  onChanged: () => void
  onError: (m: string) => void
}) {
  const { openTask, memberById, refresh, today } = useTasks()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)

  async function add() {
    if (!title.trim()) return
    setBusy(true)
    try {
      await api('/api/tasks', { json: { parent_task_id: parentId, title: title.trim() } })
      setTitle('')
      onChanged()
      refresh()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function toggle(s: TaskItem) {
    try {
      await api(`/api/tasks/${s.id}`, { method: 'PATCH', json: { completed: !s.completed_at } })
      onChanged()
      refresh()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-gray-800 mb-1">Subtasks</h3>
      <div className="border border-gray-200 rounded-md divide-y divide-gray-100">
        {subtasks.map((s) => (
          <div key={s.id} className="flex items-center gap-2 px-2 py-1.5">
            <CheckCircle done={!!s.completed_at} onClick={() => toggle(s)} />
            <button
              className={`flex-1 text-left text-sm break-words ${s.completed_at ? 'line-through text-gray-500' : 'text-gray-900'}`}
              onClick={() => openTask(s.id)}
            >
              {s.title || 'Untitled'}
            </button>
            {s.due_on && !s.completed_at && <span className="text-xs text-gray-500">{formatDue(s.due_on, today)}</span>}
            {s.assignee_member_id && <Avatar member={memberById.get(s.assignee_member_id)} />}
          </div>
        ))}
        <form
          className="flex items-center gap-2 px-2 py-1"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <Icon className="w-4 h-4 text-gray-400 mx-1">{icons.plus}</Icon>
          <input
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Add subtask"
            className="flex-1 py-1 text-sm outline-none placeholder:text-gray-500"
          />
        </form>
      </div>
    </div>
  )
}

function Attachments({
  taskId,
  items,
  onChanged,
  onError,
}: {
  taskId: string
  items: Attachment[]
  onChanged: () => void
  onError: (m: string) => void
}) {
  const { refresh } = useTasks()
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const images = items.filter((a) => isImageMime(a.mime) && a.url)
  const files = items.filter((a) => !(isImageMime(a.mime) && a.url))

  async function upload(list: File[]) {
    if (!list.length) return
    const sb = getBrowserSupabase()
    const failed: string[] = []
    setProgress({ done: 0, total: list.length })
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      try {
        const p = await prepareUpload(f)
        const signed = await api<{ path: string; token: string }>(`/api/tasks/${taskId}/attachments`, {
          json: { step: 'sign', filename: p.filename, size: p.blob.size },
        })
        const { error } = await sb.storage.from(BUCKET).uploadToSignedUrl(signed.path, signed.token, p.blob, { contentType: p.mime })
        if (error) throw error
        await api(`/api/tasks/${taskId}/attachments`, {
          json: { step: 'register', path: signed.path, filename: p.filename, mime: p.mime, size: p.blob.size },
        })
      } catch (e) {
        failed.push(`${f.name}: ${(e as Error).message}`)
      }
      setProgress({ done: i + 1, total: list.length })
    }
    setProgress(null)
    if (failed.length) onError(`Some files didn't upload — ${failed.join('; ')}`)
    onChanged()
    refresh()
  }

  async function remove(a: Attachment) {
    try {
      await api(`/api/tasks/attachments/${a.id}`, { method: 'DELETE' })
      setViewing(null)
      onChanged()
      refresh()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold text-gray-800">
          Photos &amp; files {items.length > 0 && <span className="font-normal text-gray-500">{items.length}</span>}
        </h3>
        <button
          disabled={!!progress}
          onClick={() => input.current?.click()}
          className="flex items-center gap-1 text-sm text-blue-700 hover:underline disabled:opacity-50"
        >
          <Icon>{icons.camera}</Icon> Add
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
          className="hidden"
          onChange={(e) => {
            const list = [...(e.target.files ?? [])]
            e.target.value = ''
            upload(list)
          }}
        />
      </div>
      {progress && (
        <div className="text-xs text-gray-600 mb-2">
          Uploading {progress.done + 1 > progress.total ? progress.total : progress.done + 1} of {progress.total}…
          <div className="h-1 bg-gray-200 rounded mt-1">
            <div className="h-1 bg-blue-600 rounded" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      )}
      {images.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 mb-2">
          {images.map((a, i) => (
            <button key={a.id} onClick={() => setViewing(i)} className="aspect-square bg-gray-100 rounded overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element -- signed Storage URLs, not optimizable */}
              <img src={a.url!} alt={a.filename} loading="lazy" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
      {files.map((a) => (
        <FileChip key={a.id} a={a} onRemove={() => remove(a)} />
      ))}
      {!items.length && !progress && <p className="text-sm text-gray-400">No photos or files yet.</p>}

      {viewing !== null && images[viewing] && (
        <Lightbox
          images={images}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
          onDelete={(a) => remove(a)}
        />
      )}
    </div>
  )
}

function FileChip({ a, onRemove }: { a: Attachment; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="flex items-center gap-2 text-sm border border-gray-200 rounded px-2 py-1.5 mb-1">
      <Icon className="w-4 h-4 text-gray-500 shrink-0">{icons.clip}</Icon>
      {a.url ? (
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="flex-1 truncate text-blue-700 hover:underline">
          {a.filename}
        </a>
      ) : (
        <span className="flex-1 truncate text-gray-500">{a.filename} (missing)</span>
      )}
      <span className="text-xs text-gray-500">{formatBytes(a.size)}</span>
      {confirm ? (
        <>
          <button className="text-xs px-2 py-0.5 rounded bg-red-600 text-white" onClick={onRemove}>
            Delete
          </button>
          <button className="text-xs" onClick={() => setConfirm(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button aria-label="Delete file" className="text-gray-400 hover:text-red-700" onClick={() => setConfirm(true)}>
          <Icon>{icons.trash}</Icon>
        </button>
      )}
    </div>
  )
}

function Lightbox({
  images,
  index,
  onIndex,
  onClose,
  onDelete,
}: {
  images: Attachment[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  onDelete: (a: Attachment) => void
}) {
  const [confirm, setConfirm] = useState(false)
  const a = images[index]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && index < images.length - 1) onIndex(index + 1)
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [index, images.length, onIndex, onClose])

  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex flex-col">
      <div className="flex items-center gap-3 px-3 h-12 text-white text-sm shrink-0">
        <button onClick={onClose} aria-label="Close" className="p-1">
          <Icon className="w-5 h-5">{icons.close}</Icon>
        </button>
        <span className="flex-1 truncate">
          {a.filename} · {index + 1} of {images.length}
        </span>
        <a href={a.url!} target="_blank" rel="noopener noreferrer" className="underline">
          Open
        </a>
        {confirm ? (
          <>
            <button className="px-2 py-0.5 rounded bg-red-600" onClick={() => onDelete(a)}>
              Delete
            </button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button onClick={() => setConfirm(true)} aria-label="Delete photo">
            <Icon>{icons.trash}</Icon>
          </button>
        )}
      </div>
      <div className="flex-1 flex items-center justify-center relative min-h-0" onClick={onClose}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.url!} alt={a.filename} className="max-w-full max-h-full object-contain" onClick={(e) => e.stopPropagation()} />
        {index > 0 && (
          <button
            aria-label="Previous"
            onClick={(e) => {
              e.stopPropagation()
              onIndex(index - 1)
            }}
            className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/50 text-white rounded-full p-2"
          >
            <Icon className="w-6 h-6">{icons.back}</Icon>
          </button>
        )}
        {index < images.length - 1 && (
          <button
            aria-label="Next"
            onClick={(e) => {
              e.stopPropagation()
              onIndex(index + 1)
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/50 text-white rounded-full p-2"
          >
            <Icon className="w-6 h-6">{icons.chevron}</Icon>
          </button>
        )}
      </div>
    </div>
  )
}

function Comments({
  taskId,
  comments,
  attachments,
  onChanged,
  onError,
}: {
  taskId: string
  comments: Comment[]
  attachments: Attachment[]
  onChanged: () => void
  onError: (m: string) => void
}) {
  const { memberById, workspace, refresh } = useTasks()
  const [body, setBody] = useState('')
  const [posting, setPosting] = useState(false)
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const canModerate = workspace.role === 'owner' || workspace.role === 'admin'

  async function post() {
    if (!body.trim()) return
    setPosting(true)
    try {
      await api(`/api/tasks/${taskId}/comments`, { json: { body } })
      setBody('')
      onChanged()
      refresh()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setPosting(false)
    }
  }

  async function saveEdit() {
    if (!editing) return
    try {
      await api(`/api/tasks/comments/${editing.id}`, { method: 'PATCH', json: { body: editing.body } })
      setEditing(null)
      onChanged()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/tasks/comments/${id}`, { method: 'DELETE' })
      setConfirmDelete(null)
      onChanged()
      refresh()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  return (
    <div>
      <h3 className="text-sm font-semibold text-gray-800 mb-2">
        Comments {comments.length > 0 && <span className="font-normal text-gray-500">{comments.length}</span>}
      </h3>
      <ol className="space-y-3 mb-3">
        {comments.map((c) => {
          const author = c.author_member_id ? memberById.get(c.author_member_id) : null
          const mine = c.author_member_id === workspace.memberId
          const linked = attachments.filter((a) => a.comment_id === c.id)
          return (
            <li key={c.id} className="flex gap-2">
              <Avatar member={author} />
              <div className="flex-1 min-w-0">
                <div className="text-xs text-gray-500">
                  <span className="font-semibold text-gray-800">{author?.display_name ?? 'Someone'}</span> · {formatDateTime(c.created_at)}
                  {c.updated_at !== c.created_at && ' (edited)'}
                </div>
                {editing?.id === c.id ? (
                  <div className="space-y-1 mt-1">
                    <textarea
                      autoFocus
                      value={editing.body}
                      onChange={(e) => setEditing({ id: c.id, body: e.target.value })}
                      rows={3}
                      className="w-full border border-gray-300 rounded px-2 py-1 text-sm"
                    />
                    <div className="flex gap-2 text-xs">
                      <button className="px-2 py-1 rounded bg-blue-600 text-white" onClick={saveEdit}>
                        Save
                      </button>
                      <button className="px-2 py-1 rounded hover:bg-gray-100" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-sm text-gray-900 whitespace-pre-wrap break-words">
                    <Linkified text={c.body} />
                  </div>
                )}
                {linked.length > 0 && (
                  <div className="text-xs text-gray-500 mt-1">
                    {linked.map((a) => (
                      <a key={a.id} href={a.url ?? undefined} target="_blank" rel="noopener noreferrer" className="mr-2 underline">
                        {a.filename}
                      </a>
                    ))}
                  </div>
                )}
                {(mine || canModerate) && editing?.id !== c.id && (
                  <div className="flex gap-3 text-xs mt-0.5">
                    {mine && (
                      <button className="text-gray-500 hover:text-gray-900" onClick={() => setEditing({ id: c.id, body: c.body })}>
                        Edit
                      </button>
                    )}
                    {confirmDelete === c.id ? (
                      <>
                        <button className="text-red-700 font-medium" onClick={() => remove(c.id)}>
                          Delete comment
                        </button>
                        <button className="text-gray-500" onClick={() => setConfirmDelete(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button className="text-gray-500 hover:text-red-700" onClick={() => setConfirmDelete(c.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      <div className="flex gap-2 items-end">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) post()
          }}
          rows={2}
          placeholder="Add a comment — called, left voicemail, quoted $…"
          className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm focus:border-blue-600 outline-none"
        />
        <button
          disabled={posting || !body.trim()}
          onClick={post}
          className="px-3 py-2 rounded-md bg-blue-600 text-white text-sm disabled:opacity-50"
        >
          Post
        </button>
      </div>
    </div>
  )
}

function Followers({
  taskId,
  followers,
  onChanged,
  onError,
}: {
  taskId: string
  followers: string[]
  onChanged: () => void
  onError: (m: string) => void
}) {
  const { members, memberById, workspace } = useTasks()
  const following = followers.includes(workspace.memberId)

  async function set(memberId: string, on: boolean) {
    try {
      await api(`/api/tasks/${taskId}/followers`, { json: { member_id: memberId, following: on } })
      onChanged()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  const addable = members.filter((m) => m.active && !followers.includes(m.id))

  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <h3 className="text-sm font-semibold text-gray-800 flex-1">Followers</h3>
        <button className="text-xs text-blue-700 hover:underline" onClick={() => set(workspace.memberId, !following)}>
          {following ? 'Unfollow' : 'Follow'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {followers.map((id) => {
          const m = memberById.get(id)
          return (
            <span key={id} className="inline-flex items-center gap-1 bg-gray-100 rounded-full pl-0.5 pr-2 py-0.5 text-xs text-gray-800">
              <Avatar member={m} />
              {m?.display_name ?? 'Unknown'}
              <button aria-label={`Remove ${m?.display_name ?? 'follower'}`} className="text-gray-400 hover:text-gray-900" onClick={() => set(id, false)}>
                ×
              </button>
            </span>
          )
        })}
        {addable.length > 0 && (
          <select
            value=""
            onChange={(e) => e.target.value && set(e.target.value, true)}
            className="text-xs border border-dashed border-gray-300 rounded-full px-2 py-1 bg-white text-gray-600"
            aria-label="Add follower"
          >
            <option value="">+ Add</option>
            {addable.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  )
}

function History({ activity, sections }: { activity: Activity[]; sections: { id: string; name: string }[] }) {
  const { memberById } = useTasks()
  if (!activity.length) return null
  const name = (id: unknown) => (typeof id === 'string' ? memberById.get(id)?.display_name ?? 'someone' : 'nobody')
  const section = (id: unknown) => (typeof id === 'string' ? sections.find((s) => s.id === id)?.name ?? 'another section' : 'No section')

  function describe(a: Activity): string {
    const p = a.payload ?? {}
    switch (a.kind) {
      case 'created':
        return p.repeats_from ? 'created this repeat' : 'created this task'
      case 'assigned':
        return p.to ? `assigned it to ${name(p.to)}` : 'unassigned it'
      case 'due_changed':
        return p.to ? `changed the due date to ${p.to}` : 'removed the due date'
      case 'moved':
        return `moved it to ${section(p.to)}`
      case 'completed':
        return 'completed it'
      case 'reopened':
        return 'marked it incomplete'
      case 'attachment_added':
        return `attached ${String(p.filename ?? 'a file')}`
      case 'attachment_removed':
        return `removed ${String(p.filename ?? 'a file')}`
      default:
        return typeof p.text === 'string' ? p.text : a.kind.replace(/_/g, ' ')
    }
  }

  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-gray-600 hover:text-gray-900">History ({activity.length})</summary>
      <ol className="mt-2 space-y-1 text-xs text-gray-600">
        {activity.map((a) => (
          <li key={a.id}>
            <span className="font-medium text-gray-800">{a.actor_member_id ? name(a.actor_member_id) : 'Someone'}</span> {describe(a)} ·{' '}
            {formatDateTime(a.created_at)}
          </li>
        ))}
      </ol>
    </details>
  )
}

function DeleteTask({
  id,
  onDeleted,
  onError,
  isSelfCreated,
}: {
  id: string
  onDeleted: () => void
  onError: (m: string) => void
  isSelfCreated: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  async function del() {
    setBusy(true)
    try {
      await api(`/api/tasks/${id}`, { method: 'DELETE' })
      onDeleted()
    } catch (e) {
      onError((e as Error).message)
      setBusy(false)
    }
  }
  return confirm ? (
    <div className="flex flex-wrap items-center gap-2 text-red-700">
      Delete this task, its subtasks, comments and files? This can&apos;t be undone.
      <button disabled={busy} className="px-2 py-1 rounded bg-red-600 text-white" onClick={del}>
        Delete task
      </button>
      <button className="px-2 py-1 rounded text-gray-700 hover:bg-gray-100" onClick={() => setConfirm(false)}>
        Cancel
      </button>
    </div>
  ) : (
    <button className="text-gray-500 hover:text-red-700" onClick={() => setConfirm(true)} title={isSelfCreated ? undefined : 'Usually better to mark it complete'}>
      Delete task
    </button>
  )
}
