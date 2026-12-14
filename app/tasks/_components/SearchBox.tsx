'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from './api'
import { useTasks } from './context'
import type { TaskItem } from './types'
import { Icon, icons } from './ui'
import { formatDue } from '@/lib/tasks'

// Searches every project, completed tasks included: phone numbers, addresses,
// customer names, words in notes or comments.
export default function SearchBox() {
  const { openTask, projectById, today } = useTasks()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<TaskItem[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const router = useRouter()

  function seeAll() {
    const term = q.trim()
    if (!term) return
    setOpen(false)
    router.push('/tasks/search?q=' + encodeURIComponent(term))
  }

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setResults(null)
      return
    }
    setLoading(true)
    const ctrl = { cancelled: false }
    const t = setTimeout(async () => {
      try {
        const r = await api<{ results: TaskItem[] }>(`/api/tasks/search?limit=8&q=${encodeURIComponent(term)}`)
        if (!ctrl.cancelled) setResults(r.results)
      } catch {
        if (!ctrl.cancelled) setResults([])
      } finally {
        if (!ctrl.cancelled) setLoading(false)
      }
    }, 250)
    return () => {
      ctrl.cancelled = true
      clearTimeout(t)
    }
  }, [q])

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  return (
    <div ref={box} className="relative">
      <div className="flex items-center gap-2 bg-white border border-gray-300 rounded-md px-3 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600">
        <Icon className="w-4 h-4 text-gray-500">{icons.search}</Icon>
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            else if (e.key === 'Enter') seeAll()
          }}
          placeholder="Search name, phone, address…"
          className="flex-1 py-2 text-sm outline-none bg-transparent min-w-0"
        />
      </div>

      {open && q.trim().length >= 2 && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-[70vh] overflow-y-auto">
          {loading && !results && <div className="px-4 py-3 text-sm text-gray-500">Searching…</div>}
          {results && results.length === 0 && <div className="px-4 py-3 text-sm text-gray-500">No matches.</div>}
          {results?.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setOpen(false)
                openTask(t.id)
              }}
              className="w-full text-left px-4 py-2.5 border-b border-gray-100 last:border-0 hover:bg-gray-50"
            >
              <div className={`text-sm ${t.completed_at ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{t.title || 'Untitled'}</div>
              <div className="text-xs text-gray-500 flex flex-wrap gap-x-2">
                <span>{(t.project_id && projectById.get(t.project_id)?.name) ?? 'No project'}</span>
                {t.completed_at ? <span>· completed {t.completed_at.slice(0, 10)}</span> : t.due_on && <span>· due {formatDue(t.due_on, today)}</span>}
                {t.matched === 'comment' && <span>· matched a comment</span>}
              </div>
            </button>
          ))}
          {results && results.length > 0 && (
            <button type="button" onClick={seeAll} className="w-full text-left px-4 py-2.5 text-sm text-blue-700 font-medium hover:bg-gray-50">
              See all results
            </button>
          )}
        </div>
      )}
    </div>
  )
}
