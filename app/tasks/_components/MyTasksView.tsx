'use client'

import { useCallback, useEffect, useState } from 'react'
import { groupMyTasks, MY_TASK_BUCKETS } from '@/lib/tasks'
import { api } from './api'
import { useTasks } from './context'
import type { TaskItem } from './types'
import TaskRow from './TaskRow'

export default function MyTasksView() {
  const { workspace, members, today, version, refresh } = useTasks()
  const [member, setMember] = useState(workspace.memberId)
  const [tasks, setTasks] = useState<TaskItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    try {
      const r = await api<{ tasks: TaskItem[] }>(`/api/tasks/mine?member=${member}`)
      setTasks(r.tasks)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [member])

  useEffect(() => {
    load()
  }, [load, version])

  async function toggle(t: TaskItem) {
    setBusy((b) => new Set(b).add(t.id))
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', json: { completed: !t.completed_at } })
      refresh()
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

  const groups = tasks ? groupMyTasks(tasks, today) : null
  const isMe = member === workspace.memberId

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h1 className="text-xl font-semibold text-gray-900 flex-1">{isMe ? 'My Tasks' : 'Tasks for'}</h1>
        <select
          value={member}
          onChange={(e) => setMember(e.target.value)}
          className="border border-gray-300 rounded-md px-2 py-2 text-sm bg-white"
          aria-label="Whose tasks"
        >
          {members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === workspace.memberId ? `Me (${m.display_name})` : m.display_name}
              </option>
            ))}
        </select>
      </div>

      {error && <div className="text-sm text-red-700 mb-3">{error}</div>}
      {!groups && !error && <div className="text-sm text-gray-500 py-6 text-center">Loading…</div>}
      {groups && tasks?.length === 0 && (
        <div className="bg-white border border-gray-200 rounded-lg p-6 text-sm text-gray-600 text-center">
          Nothing assigned{isMe ? ' to you' : ''}. 🎉
        </div>
      )}

      <div className="space-y-5">
        {groups &&
          MY_TASK_BUCKETS.filter((b) => groups[b.key].length).map((b) => (
            <section key={b.key}>
              <h2 className={`text-sm font-semibold mb-1 ${b.key === 'overdue' ? 'text-red-700' : 'text-gray-800'}`}>
                {b.label} <span className="font-normal text-gray-500">{groups[b.key].length}</span>
              </h2>
              <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                {groups[b.key].map((t) => (
                  <TaskRow key={t.id} task={t} showProject busy={busy.has(t.id)} onToggle={toggle} />
                ))}
              </div>
            </section>
          ))}
      </div>
    </div>
  )
}
