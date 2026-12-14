'use client'

import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { useTasks } from './context'
import type { Member, Role } from './types'
import { Avatar, Icon, icons } from './ui'

interface Invite {
  id: string
  email: string
  role: Role
  created_at: string
}

interface MembersPayload {
  me: { memberId: string; role: Role }
  members: Member[]
  invites: Invite[]
}

export default function MembersSettings() {
  const { workspace, reloadWorkspace } = useTasks()
  const [data, setData] = useState<MembersPayload | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member')
  const isAdmin = workspace.role === 'owner' || workspace.role === 'admin'
  const isOwner = workspace.role === 'owner'

  const load = useCallback(async () => {
    try {
      setData(await api<MembersPayload>('/api/tasks/members'))
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function invite() {
    try {
      await api('/api/tasks/invites', { json: { email, role } })
      setMsg({
        kind: 'ok',
        text: `Invited ${email.trim().toLowerCase()}. Ask them to open ${window.location.origin}/login and sign in with that email (Google, or "Email me a sign-in link").`,
      })
      setEmail('')
      load()
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }

  async function cancelInvite(id: string) {
    try {
      await api(`/api/tasks/invites/${id}`, { method: 'DELETE' })
      load()
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }

  async function update(m: Member, changes: Partial<Pick<Member, 'role' | 'active' | 'display_name'>>) {
    try {
      await api(`/api/tasks/members/${m.id}`, { method: 'PATCH', json: changes })
      await Promise.all([load(), reloadWorkspace()])
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">{workspace.name}</h1>
        <p className="text-sm text-gray-500">
          You are {workspace.role === 'member' ? 'a member' : `an ${workspace.role}`}.
          {!isAdmin && ' Ask an owner or admin to invite people or change roles.'}
        </p>
      </div>

      {msg && (
        <div
          className={`flex items-start gap-2 text-sm rounded-md px-3 py-2 border ${
            msg.kind === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-800'
          }`}
        >
          <span className="flex-1">{msg.text}</span>
          <button onClick={() => setMsg(null)} aria-label="Dismiss">
            <Icon>{icons.close}</Icon>
          </button>
        </div>
      )}

      {isAdmin && (
        <section className="bg-white border border-gray-200 rounded-lg p-4">
          <h2 className="text-sm font-semibold text-gray-800 mb-2">Invite someone</h2>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              invite()
            }}
          >
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="flex-1 min-w-[14rem] border border-gray-300 rounded-md px-3 py-2 text-sm"
            />
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="border border-gray-300 rounded-md px-2 py-2 text-sm bg-white">
              <option value="member">Member</option>
              <option value="admin">Admin</option>
              {isOwner && <option value="owner">Owner</option>}
            </select>
            <button className="px-4 py-2 rounded-md bg-blue-600 text-white text-sm">Invite</button>
          </form>
          <p className="text-xs text-gray-500 mt-2">
            Any email works — Gmail, Yahoo, school addresses. Invited people only see Tasks, never the accounting pages.
          </p>

          {data && data.invites.length > 0 && (
            <div className="mt-4">
              <h3 className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Waiting to sign in</h3>
              <ul className="divide-y divide-gray-100">
                {data.invites.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 py-2 text-sm">
                    <span className="flex-1 truncate">{i.email}</span>
                    <span className="text-xs text-gray-500">{i.role}</span>
                    <button className="text-xs text-red-700 hover:underline" onClick={() => cancelInvite(i.id)}>
                      Cancel
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="bg-white border border-gray-200 rounded-lg">
        <h2 className="text-sm font-semibold text-gray-800 px-4 pt-4 pb-2">Members</h2>
        {!data && <div className="px-4 pb-4 text-sm text-gray-500">Loading…</div>}
        <ul className="divide-y divide-gray-100">
          {data?.members.map((m) => {
            const canEdit = isAdmin && (isOwner || m.role !== 'owner')
            return (
              <li key={m.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${m.active ? '' : 'opacity-60'}`}>
                <Avatar member={m} size="md" />
                <div className="flex-1 min-w-[10rem]">
                  <div className="text-sm font-medium text-gray-900">
                    {m.display_name}
                    {m.id === workspace.memberId && <span className="text-gray-500 font-normal"> (you)</span>}
                  </div>
                  <div className="text-xs text-gray-500">
                    {m.email ?? 'no email'}
                    {!m.signed_up && ' · hasn’t signed in'}
                    {!m.active && ' · inactive'}
                  </div>
                </div>
                {canEdit ? (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) => update(m, { role: e.target.value as Role })}
                      className="border border-gray-300 rounded px-2 py-1 text-xs bg-white"
                      aria-label={`Role for ${m.display_name}`}
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      {isOwner && <option value="owner">Owner</option>}
                    </select>
                    <button
                      className="text-xs text-gray-600 hover:text-gray-900 w-20 text-right"
                      onClick={() => update(m, { active: !m.active })}
                    >
                      {m.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-gray-500 capitalize">{m.role}</span>
                )}
              </li>
            )
          })}
        </ul>
        <p className="text-xs text-gray-500 px-4 py-3 border-t border-gray-100">
          Deactivating someone signs them out of Tasks but keeps their name on everything they did.
        </p>
      </section>
    </div>
  )
}
