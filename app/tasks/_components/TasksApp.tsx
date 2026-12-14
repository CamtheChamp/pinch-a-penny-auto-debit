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

interface WorkspacePayload {
  workspace: WorkspaceInfo
  members: Member[]
  projects: Project[]
  today: string
}

export type TasksView = 'project' | 'my' | 'settings'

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

  const tab = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      className={`px-3 py-1.5 rounded-md text-sm font-medium whitespace-nowrap ${
        active ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-gray-200'
      }`}
    >
      {label}
    </Link>
  )

  return (
    <TasksContext.Provider value={ctx}>
      <div className="-mt-4 sm:mt-0">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <nav className="flex items-center gap-1">
            {tab('/tasks/my', 'My Tasks', view === 'my')}
            {tab('/tasks', 'Projects', view === 'project')}
          </nav>
          <div className="flex-1 min-w-[12rem] order-last sm:order-none basis-full sm:basis-auto">
            <SearchBox />
          </div>
          <Link
            href="/tasks/settings"
            aria-label="Members and settings"
            title="Members and settings"
            className={`p-2 rounded-md ml-auto sm:ml-0 ${view === 'settings' ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-200'}`}
          >
            <Icon className="w-5 h-5">{icons.gear}</Icon>
          </Link>
        </div>

        {view === 'project' && <ProjectView />}
        {view === 'my' && <MyTasksView />}
        {view === 'settings' && <MembersSettings />}
      </div>

      {taskId && <TaskDetail key={taskId} id={taskId} onClose={() => openTask(null)} />}
    </TasksContext.Provider>
  )
}
