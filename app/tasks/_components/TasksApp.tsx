'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { TasksContext, type TasksContextValue } from './context'
import type { Member, Project, WorkspaceInfo } from './types'
import { Icon, icons } from './ui'
import SearchBox from './SearchBox'
import ProjectView from './ProjectView'
import MyTasksView from './MyTasksView'
import TaskDetail from './TaskDetail'
import MembersSettings from './MembersSettings'
import SearchView from './SearchView'

interface WorkspacePayload {
  workspace: WorkspaceInfo
  members: Member[]
  projects: Project[]
  today: string
}

export type TasksView = 'project' | 'my' | 'settings' | 'search'

export default function TasksApp({ view }: { view: TasksView }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [data, setData] = useState<WorkspacePayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const pushedTask = useRef(false)

  const reloadWorkspace = useCallback(async () => {
    try {
      setData(await api<WorkspacePayload>('/api/tasks/workspace'))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    reloadWorkspace()
  }, [reloadWorkspace])

  const taskId = params.get('task')

  // The panel outlives ?task= briefly so it can slide out (also on the phone's
  // back button). Switching straight from one task to another doesn't re-slide.
  const [panel, setPanel] = useState<{ id: string; open: boolean; animate: boolean } | null>(null)
  useEffect(() => {
    if (taskId) setPanel((p) => ({ id: taskId, open: true, animate: !p || !p.open }))
    else setPanel((p) => (p ? { ...p, open: false } : null))
  }, [taskId])

  const openTask = useCallback(
    (id: string | null) => {
      const p = new URLSearchParams(params.toString())
      if (id) {
        p.set('task', id)
        // push, so the phone's back button closes the panel
        router.push(`${pathname}?${p}`, { scroll: false })
        pushedTask.current = true
      } else if (pushedTask.current) {
        pushedTask.current = false
        router.back()
      } else {
        p.delete('task')
        const qs = p.toString()
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
      }
    },
    [params, pathname, router],
  )

  const refresh = useCallback(() => setVersion((v) => v + 1), [])

  const ctx = useMemo<TasksContextValue | null>(() => {
    if (!data) return null
    return {
      workspace: data.workspace,
      members: data.members,
      memberById: new Map(data.members.map((m) => [m.id, m])),
      projects: data.projects,
      projectById: new Map(data.projects.map((p) => [p.id, p])),
      today: data.today,
      openTask,
      version,
      refresh,
      reloadWorkspace,
    }
  }, [data, openTask, version, refresh, reloadWorkspace])

  if (error) {
    return <div className="bg-white border border-red-200 rounded-lg p-4 text-sm text-red-700">Couldn&apos;t load Tasks: {error}</div>
  }
  if (!ctx) {
    return <div className="text-sm text-gray-500 py-8 text-center">Loading tasks…</div>
  }

  return (
    <TasksContext.Provider value={ctx}>
      <div className="-mt-4 sm:mt-0">
        {/* My Tasks, projects and Members live in the left nav. */}
        {view !== 'search' && (
          <div className="mb-4">
            <SearchBox />
          </div>
        )}

        {view === 'project' && <ProjectView />}
        {view === 'my' && <MyTasksView />}
        {view === 'settings' && <MembersSettings />}
        {view === 'search' && <SearchView />}
      </div>

      {panel && (
        <TaskDetail
          key={panel.id}
          id={panel.id}
          open={panel.open}
          animateIn={panel.animate}
          onClose={() => openTask(null)}
          onExited={() => setPanel((p) => (p && !p.open ? null : p))}
        />
      )}
    </TasksContext.Provider>
  )
}
