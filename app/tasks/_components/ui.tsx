'use client'

import type { ReactNode } from 'react'
import type { Member } from './types'

const AVATAR_COLORS = [
  'bg-blue-600', 'bg-green-600', 'bg-purple-600', 'bg-red-600',
  'bg-amber-600', 'bg-teal-600', 'bg-pink-600', 'bg-indigo-600',
]

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

export function Avatar({ member, size = 'sm' }: { member: Pick<Member, 'id' | 'display_name'> | null | undefined; size?: 'sm' | 'md' }) {
  const dim = size === 'md' ? 'w-8 h-8 text-xs' : 'w-6 h-6 text-[10px]'
  if (!member) {
    return <span className={`${dim} inline-flex items-center justify-center rounded-full border border-dashed border-gray-400 text-gray-400 shrink-0`}>?</span>
  }
  return (
    <span
      title={member.display_name}
      className={`${dim} ${AVATAR_COLORS[hash(member.id) % AVATAR_COLORS.length]} inline-flex items-center justify-center rounded-full text-white font-semibold shrink-0`}
    >
      {initials(member.display_name)}
    </span>
  )
}

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g

/** Plain text with clickable links; newlines kept by the caller's whitespace-pre-wrap. */
export function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_RE)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline break-all">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  )
}

export function Icon({ children, className = 'w-4 h-4' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {children}
    </svg>
  )
}

export const icons = {
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  comment: <path d="M4 5h16v11H9l-5 4z" />,
  clip: <path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />,
  repeat: <path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" />,
  pin: <path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" />,
  subtask: <path d="M6 4v10a3 3 0 0 0 3 3h9m-3-3 3 3-3 3" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z" /></>,
  camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  trash: <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />,
  back: <path d="m15 6-6 6 6 6" />,
}

export function CheckCircle({ done, onClick, busy }: { done: boolean; onClick: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      aria-label={done ? 'Mark incomplete' : 'Mark complete'}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={`w-6 h-6 shrink-0 rounded-full border-2 flex items-center justify-center transition-colors ${
        done ? 'bg-green-600 border-green-600 text-white' : 'border-gray-400 text-transparent hover:border-green-600 hover:text-green-600'
      } ${busy ? 'opacity-50' : ''}`}
    >
      <Icon className="w-3.5 h-3.5">{icons.check}</Icon>
    </button>
  )
}

const DT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
export function formatDateTime(iso: string): string {
  return DT.format(new Date(iso))
}

export function formatBytes(n: number | null): string {
  if (n === null) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
