'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
import { positionBetween } from '@/lib/tasks'
import { api } from './api'
import { useTasks } from './context'
import type { Project, Section, TaskItem } from './types'
import { Icon, icons } from './ui'
import TaskRow from './TaskRow'

interface ProjectPayload {
  project: Project & { notes: string | null }
  sections: Section[]
  tasks: TaskItem[]
  hasMore: boolean
}

const LAST_PROJECT_KEY = 'tasks:lastProject'

function byPinnedThenPosition(a: TaskItem, b: TaskItem) {
  if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1
  return a.position - b.position
}

export default function ProjectView() {
  const { projects, workspace, members, version, refresh, reloadWorkspace } = useTasks()
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const projectId = params.get('project')
  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects])

  const [data, setData] = useState<ProjectPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<string>('all')
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [showCompleted, setShowCompleted] = useState(false)
  const [completed, setCompleted] = useState<TaskItem[]>([])
  const [completedMore, setCompletedMore] = useState(false)
  const [newProject, setNewProject] = useState<string | null>(null)
  const [newSection, setNewSection] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const setProject = useCallback(
    (id: string) => {
      const p = new URLSearchParams(params.toString())
      p.set('project', id)
      p.delete('task')
      p.delete('newProject')
      router.replace(`${pathname}?${p}`, { scroll: false })
    },
    [params, pathname, router],
  )

  // "New project" in the nav links here with ?newProject=1.
  const wantsNewProject = params.get('newProject') === '1'
  useEffect(() => {
    if (wantsNewProject) setNewProject((v) => v ?? '')
  }, [wantsNewProject])

  // No project in the URL → the last one used, else the first.
  useEffect(() => {
    if (projectId || wantsNewProject || !activeProjects.length) return
    const last = localStorage.getItem(LAST_PROJECT_KEY)
    setProject((activeProjects.find((p) => p.id === last) ?? activeProjects[0]).id)
  }, [projectId, wantsNewProject, activeProjects, setProject])

  useEffect(() => {
    if (!projectId) return
    localStorage.setItem(LAST_PROJECT_KEY, projectId)
    try {
      setCollapsed(new Set(JSON.parse(localStorage.getItem(`tasks:collapsed:${projectId}`) ?? '[]')))
    } catch {
      setCollapsed(new Set())
    }
  }, [projectId])

  const load = useCallback(async () => {
    if (!projectId) return
    try {
      setData(await api<ProjectPayload>(`/api/tasks/projects/${projectId}`))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [projectId])

  useEffect(() => {
    load()
  }, [load, version])

  const loadCompleted = useCallback(
    async (offset: number) => {
      if (!projectId) return
      const r = await api<ProjectPayload>(`/api/tasks/projects/${projectId}?view=completed&offset=${offset}`)
      setCompleted((prev) => (offset === 0 ? r.tasks : [...prev, ...r.tasks]))
      setCompletedMore(r.hasMore)
    },
    [projectId],
  )

  useEffect(() => {
    if (showCompleted) loadCompleted(0).catch((e) => setMsg((e as Error).message))
    else setCompleted([])
  }, [showCompleted, loadCompleted, version])

  function toggleCollapsed(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      localStorage.setItem(`tasks:collapsed:${projectId}`, JSON.stringify([...next]))
      return next
    })
  }

  async function toggleTask(t: TaskItem) {
    setBusy((b) => new Set(b).add(t.id))
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { completed: !t.completed_at } })
      refresh()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy((b) => {
        const n = new Set(b)
        n.delete(t.id)
        return n
      })
    }
  }

  const matches = useCallback(
    (t: TaskItem) => {
      if (filter === 'all') return true
      if (filter === 'me') return t.assignee_member_id === workspace.memberId
      if (filter === 'none') return !t.assignee_member_id
      return t.assignee_member_id === filter
    },
    [filter, workspace.memberId],
  )

  const { groups, subCounts } = useMemo(() => {
    const tasks = data?.tasks ?? []
    const subCounts = new Map<string, number>()
    for (const t of tasks) if (t.parent_task_id) subCounts.set(t.parent_task_id, (subCounts.get(t.parent_task_id) ?? 0) + 1)
    const top = tasks.filter((t) => !t.parent_task_id && matches(t))
    const sectionIds = new Set((data?.sections ?? []).map((s) => s.id))
    const groups: { section: Section | null; tasks: TaskItem[] }[] = (data?.sections ?? []).map((s) => ({
      section: s,
      tasks: top.filter((t) => t.section_id === s.id).sort(byPinnedThenPosition),
    }))
    const loose = top.filter((t) => !t.section_id || !sectionIds.has(t.section_id)).sort(byPinnedThenPosition)
    if (loose.length) groups.unshift({ section: null, tasks: loose })
    return { groups, subCounts }
  }, [data, matches])

  // ── drag & drop (desktop) ────────────────────────────────────────────────
  async function moveTask(taskId: string, sectionId: string | null, beforeId: string | null) {
    if (!data) return
    const list = data.tasks
      .filter((t) => !t.parent_task_id && t.id !== taskId && (t.section_id ?? null) === sectionId)
      .sort((a, b) => a.position - b.position)
    const idx = beforeId ? list.findIndex((t) => t.id === beforeId) : list.length
    const at = idx < 0 ? list.length : idx
    const position = positionBetween(list[at - 1]?.position, list[at]?.position)
    setData({ ...data, tasks: data.tasks.map((t) => (t.id === taskId ? { ...t, section_id: sectionId, position } : t)) })
    try {
      await api(`/api/tasks/${taskId}`, { method: 'PATCH', json: { section_id: sectionId, position } })
    } catch (e) {
      setMsg((e as Error).message)
      load()
    }
  }

  const dragStart = (e: DragEvent, t: TaskItem) => {
    e.dataTransfer.setData('text/plain', t.id)
    e.dataTransfer.effectAllowed = 'move'
    setDragId(t.id)
  }
  const dragOverRow = (e: DragEvent, t: TaskItem) => {
    if (!dragId) return
    e.preventDefault()
    setDropTarget(t.id)
  }
  const dropOnRow = (e: DragEvent, t: TaskItem) => {
    e.preventDefault()
    if (dragId && dragId !== t.id) moveTask(dragId, t.section_id ?? null, t.id)
    setDragId(null)
    setDropTarget(null)
  }
  const dropOnSection = (e: DragEvent, sectionId: string | null) => {
    e.preventDefault()
    if (dragId) moveTask(dragId, sectionId, null)
    setDragId(null)
    setDropTarget(null)
  }

  // ── project / section management ─────────────────────────────────────────
  async function createProject() {
    const name = newProject?.trim()
    if (!name) return
    try {
      const p = await api<Project>('/api/tasks/projects', { json: { name } })
      await reloadWorkspace()
      setNewProject(null)
      setProject(p.id)
      router.refresh() // nav project list
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  async function renameProject(name: string) {
    if (!data || !name.trim() || name.trim() === data.project.name) return setRenaming(null)
    try {
      await api(`/api/tasks/projects/${data.project.id}`, { method: 'PATCH', json: { name } })
      setRenaming(null)
      await reloadWorkspace()
      load()
      router.refresh() // nav project list
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  async function archiveProject() {
    if (!data) return
    try {
      await api(`/api/tasks/projects/${data.project.id}`, { method: 'PATCH', json: { archived: true } })
      setConfirmArchive(false)
      localStorage.removeItem(LAST_PROJECT_KEY)
      await reloadWorkspace()
      router.replace(pathname)
      router.refresh() // nav project list
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  async function addSection() {
    const name = newSection?.trim()
    if (!name || !data) return
    try {
      await api('/api/tasks/sections', { json: { project_id: data.project.id, name } })
      setNewSection(null)
      load()
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  // ── render ───────────────────────────────────────────────────────────────
  if (!activeProjects.length && newProject === null) {
    return (
      <div className="bg-white border border-gray-200 rounded-lg p-6 text-sm text-gray-600">
        No projects yet.{' '}
        <button className="text-blue-700 underline" onClick={() => setNewProject('')}>
          Create the first one
        </button>
        .
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {newProject !== null ? (
          <form
            className="flex gap-2 flex-1"
            onSubmit={(e) => {
              e.preventDefault()
              createProject()
            }}
          >
            <input
              autoFocus
              value={newProject}
              onChange={(e) => setNewProject(e.target.value)}
              placeholder="New project name"
              className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm"
            />
            <button className="px-3 py-2 rounded-md bg-blue-600 text-white text-sm">Create</button>
            <button
              type="button"
              className="px-3 py-2 rounded-md text-sm text-gray-700 hover:bg-gray-200"
              onClick={() => {
                setNewProject(null)
                if (wantsNewProject) router.replace(pathname)
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <span className="flex-1" />
        )}
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="border border-gray-300 rounded-md px-2 py-2 text-sm bg-white"
          aria-label="Filter by assignee"
        >
          <option value="all">Everyone</option>
          <option value="me">Assigned to me</option>
          <option value="none">Unassigned</option>
          {members
            .filter((m) => m.active && m.id !== workspace.memberId)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
        </select>
      </div>

      {msg && (
        <div className="mb-3 flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-sm rounded-md px-3 py-2">
          <span className="flex-1">{msg}</span>
          <button onClick={() => setMsg(null)} aria-label="Dismiss">
            <Icon>{icons.close}</Icon>
          </button>
        </div>
      )}
      {error && <div className="text-sm text-red-700 mb-3">Couldn&apos;t load this project: {error}</div>}
      {!data && !error && <div className="text-sm text-gray-500 py-6 text-center">Loading…</div>}

      {data && (
        <>
          <div className="flex items-center gap-2 mb-3">
            {renaming !== null ? (
              <input
                autoFocus
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                onBlur={() => renameProject(renaming)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') renameProject(renaming)
                  if (e.key === 'Escape') setRenaming(null)
                }}
                className="text-xl font-semibold border border-gray-300 rounded px-2 py-0.5 flex-1"
              />
            ) : (
              <h1 className="text-xl font-semibold text-gray-900 flex-1 truncate" onDoubleClick={() => setRenaming(data.project.name)}>
                {data.project.name}
              </h1>
            )}
            <button className="text-xs text-gray-600 hover:text-gray-900" onClick={() => setRenaming(data.project.name)}>
              Rename
            </button>
            {confirmArchive ? (
              <span className="text-xs flex items-center gap-1">
                Archive project?
                <button className="px-2 py-1 rounded bg-red-600 text-white" onClick={archiveProject}>
                  Archive
                </button>
                <button className="px-2 py-1 rounded hover:bg-gray-200" onClick={() => setConfirmArchive(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button className="text-xs text-gray-600 hover:text-gray-900" onClick={() => setConfirmArchive(true)}>
                Archive
              </button>
            )}
          </div>

          <div className="space-y-4">
            {groups.map(({ section, tasks }) => (
              <SectionGroup
                key={section?.id ?? 'none'}
                section={section}
                tasks={tasks}
                projectId={data.project.id}
                collapsed={collapsed.has(section?.id ?? 'none')}
                onToggleCollapsed={() => toggleCollapsed(section?.id ?? 'none')}
                subCounts={subCounts}
                busy={busy}
                onToggleTask={toggleTask}
                onChanged={load}
                onError={setMsg}
                defaultAssignee={filter === 'me' ? workspace.memberId : filter !== 'all' && filter !== 'none' ? filter : null}
                dnd={{
                  dragging: !!dragId,
                  dropTarget,
                  onDragStart: dragStart,
                  onDragOverRow: dragOverRow,
                  onDropRow: dropOnRow,
                  onDropSection: dropOnSection,
                  onDragEnd: () => {
                    setDragId(null)
                    setDropTarget(null)
                  },
                }}
              />
            ))}
          </div>

          <div className="mt-4">
            {newSection !== null ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  addSection()
                }}
              >
                <input
                  autoFocus
                  value={newSection}
                  onChange={(e) => setNewSection(e.target.value)}
                  placeholder="Section name"
                  className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm"
                />
                <button className="px-3 py-2 rounded-md bg-blue-600 text-white text-sm">Add</button>
                <button type="button" className="px-3 py-2 rounded-md text-sm hover:bg-gray-200" onClick={() => setNewSection(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <button className="text-sm text-gray-700 hover:text-gray-900 flex items-center gap-1" onClick={() => setNewSection('')}>
                <Icon>{icons.plus}</Icon> Add section
              </button>
            )}
          </div>

          <div className="mt-6">
            <button className="text-sm text-blue-700 hover:underline" onClick={() => setShowCompleted((v) => !v)}>
              {showCompleted ? 'Hide completed tasks' : 'Show completed tasks'}
            </button>
            {showCompleted && (
              <div className="mt-2 bg-white border border-gray-200 rounded-lg overflow-hidden">
                {completed.length === 0 && <div className="px-3 py-3 text-sm text-gray-500">No completed tasks.</div>}
                {completed.map((t) => (
                  <TaskRow key={t.id} task={t} busy={busy.has(t.id)} onToggle={toggleTask} />
                ))}
                {completedMore && (
                  <button
                    className="w-full py-2 text-sm text-blue-700 hover:bg-gray-50"
                    onClick={() => loadCompleted(completed.length).catch((e) => setMsg((e as Error).message))}
                  >
                    Load more
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

interface DndHandlers {
  dragging: boolean
  dropTarget: string | null
  onDragStart: (e: DragEvent, t: TaskItem) => void
  onDragOverRow: (e: DragEvent, t: TaskItem) => void
  onDropRow: (e: DragEvent, t: TaskItem) => void
  onDropSection: (e: DragEvent, sectionId: string | null) => void
  onDragEnd: () => void
}

function SectionGroup({
  section,
  tasks,
  projectId,
  collapsed,
  onToggleCollapsed,
  subCounts,
  busy,
  onToggleTask,
  onChanged,
  onError,
  defaultAssignee,
  dnd,
}: {
  section: Section | null
  tasks: TaskItem[]
  projectId: string
  collapsed: boolean
  onToggleCollapsed: () => void
  subCounts: Map<string, number>
  busy: Set<string>
  onToggleTask: (t: TaskItem) => void
  onChanged: () => void
  onError: (m: string) => void
  defaultAssignee: string | null
  dnd: DndHandlers
}) {
  const [title, setTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const [menu, setMenu] = useState(false)
  const [rename, setRename] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  async function addTask() {
    const t = title.trim()
    if (!t) return
    setAdding(true)
    try {
      await api('/api/tasks', {
        json: { project_id: projectId, section_id: section?.id ?? null, title: t, assignee_member_id: defaultAssignee },
      })
      setTitle('')
      onChanged()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setAdding(false)
    }
  }

  async function saveRename() {
    if (!section || rename === null) return
    const name = rename.trim()
    setRename(null)
    setMenu(false)
    if (!name || name === section.name) return
    try {
      await api(`/api/tasks/sections/${section.id}`, { method: 'PATCH', json: { name } })
      onChanged()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  async function deleteSection() {
    if (!section) return
    try {
      await api(`/api/tasks/sections/${section.id}`, { method: 'DELETE' })
      setConfirmDelete(false)
      setMenu(false)
      onChanged()
    } catch (e) {
      onError((e as Error).message)
    }
  }

  return (
    <section
      onDragOver={(e) => dnd.dragging && e.preventDefault()}
      onDrop={(e) => dnd.onDropSection(e, section?.id ?? null)}
      onDragEnd={dnd.onDragEnd}
    >
      <div className="flex items-center gap-1 mb-1">
        <button className="flex items-center gap-1 text-sm font-semibold text-gray-800 min-w-0" onClick={onToggleCollapsed}>
          <Icon className={`w-4 h-4 shrink-0 transition-transform ${collapsed ? '' : 'rotate-90'}`}>{icons.chevron}</Icon>
          {rename !== null ? (
            <input
              autoFocus
              value={rename}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRename(e.target.value)}
              onBlur={saveRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveRename()
                if (e.key === 'Escape') setRename(null)
              }}
              className="border border-gray-300 rounded px-1 font-semibold"
            />
          ) : (
            <span className="truncate">{section?.name ?? 'No section'}</span>
          )}
          <span className="text-gray-500 font-normal ml-1">{tasks.length}</span>
        </button>
        {section && (
          <button className="ml-1 px-1.5 text-gray-500 hover:text-gray-900" aria-label="Section actions" onClick={() => setMenu((m) => !m)}>
            ⋯
          </button>
        )}
        {menu && section && (
          <span className="flex items-center gap-2 text-xs ml-1">
            <button className="text-gray-700 hover:underline" onClick={() => setRename(section.name)}>
              Rename
            </button>
            {confirmDelete ? (
              <>
                <span className="text-gray-600">Delete? Its tasks move to “No section”.</span>
                <button className="px-2 py-0.5 rounded bg-red-600 text-white" onClick={deleteSection}>
                  Delete
                </button>
                <button className="px-2 py-0.5 rounded hover:bg-gray-200" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button className="text-red-700 hover:underline" onClick={() => setConfirmDelete(true)}>
                Delete section
              </button>
            )}
          </span>
        )}
      </div>

      {!collapsed && (
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {tasks.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              subtaskCount={subCounts.get(t.id)}
              busy={busy.has(t.id)}
              onToggle={onToggleTask}
              draggable
              onDragStart={dnd.onDragStart}
              onDragOver={dnd.onDragOverRow}
              onDrop={dnd.onDropRow}
              dropHint={dnd.dropTarget === t.id}
            />
          ))}
          <form
            className="flex items-center gap-3 px-3 py-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              addTask()
            }}
          >
            <Icon className="w-4 h-4 text-gray-400 ml-1">{icons.plus}</Icon>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={adding}
              placeholder="Add task"
              className="flex-1 py-1.5 text-sm outline-none bg-transparent placeholder:text-gray-500"
            />
          </form>
        </div>
      )}
    </section>
  )
}
