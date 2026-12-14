import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getServerSupabase } from '@/lib/supabase-server'
import { getActiveWorkspace } from '@/lib/workspace'
import TasksApp, { type TasksView } from './TasksApp'

// Server entry shared by /tasks, /tasks/my and /tasks/settings: checks the
// session and membership, then hands off to the client app (which loads its
// data through the workspace-scoped /api/tasks routes).
export default async function TasksPage({ view }: { view: TasksView }) {
  const supabase = await getServerSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ws = await getActiveWorkspace(supabase, user)
  if (!ws) {
    return (
      <div className="max-w-xl">
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Tasks</h1>
        <div className="bg-white border border-gray-200 rounded-lg p-6 text-sm text-gray-600">
          You aren&apos;t a member of a workspace yet. Ask the store owner to invite your email address.
        </div>
      </div>
    )
  }

  return (
    <Suspense fallback={<div className="text-sm text-gray-500 py-8 text-center">Loading tasks…</div>}>
      <TasksApp view={view} />
    </Suspense>
  )
}
