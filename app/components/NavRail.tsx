'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'

// Left navigation: two collapsible sections, Tasks (on top) and Finance.
// Tasks lists My Tasks, every open project and Members; Finance holds the
// accounting (QuickBooks) pages, shown only with user_profiles.accounting_enabled.
// On phones the same content opens as a slide-out menu.

export interface NavProject {
  id: string
  name: string
}

interface NavProps {
  accountingEnabled: boolean
  tasksEnabled: boolean
  projects: NavProject[]
}

type SectionKey = 'tasks' | 'finance'
const OPEN_KEY = 'nav:open'

const svg = (children: ReactNode, cls = 'w-5 h-5') => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={`${cls} shrink-0`} aria-hidden>
    {children}
  </svg>
)

const ICONS = {
  tasks: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="m8.5 12.2 2.4 2.4 4.6-5" />
    </>
  ),
  finance: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="1.5" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6.5 9.5v5M17.5 9.5v5" />
    </>
  ),
  myTasks: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  members: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.8a3 3 0 0 1 0 5.4M17 14a5.5 5.5 0 0 1 3.5 5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
}

const FINANCE_LINKS: { href: string; label: string; icon: ReactNode }[] = [
  { href: '/', label: 'Upload', icon: <path d="M12 4v10m0-10 4 4m-4-4-4 4M5 16v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2" /> },
  {
    href: '/reports',
    label: 'Reports',
    icon: (
      <>
        <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
        <path d="M8 8h8M8 11.5h8M8 15h5" />
      </>
    ),
  },
  {
    href: '/mappings',
    label: 'Mappings',
    icon: (
      <path d="M4 7h6m4 0h6M4 12h16M4 17h6m4 0h6M4 7a1 1 0 1 0 2 0 1 1 0 1 0-2 0Zm14 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0ZM4 17a1 1 0 1 0 2 0 1 1 0 1 0-2 0Zm14 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0Z" />
    ),
  },
  {
    href: '/settings',
    label: 'QBO Settings',
    icon: (
      <>
        <circle cx="12" cy="12" r="2.75" />
        <path d="M12 3.5v2.2m0 12.6v2.2M3.5 12h2.2m12.6 0h2.2M5.8 5.8l1.55 1.55m9.3 9.3 1.55 1.55M5.8 18.2l1.55-1.55m9.3-9.3 1.55-1.55" />
      </>
    ),
  },
  { href: '/audit', label: 'Audit Log', icon: <path d="M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm9 0v4h4M9 13h6M9 16.5h6" /> },
]

function isFinanceActive(href: string, pathname: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/')
}

/** Where the user is, for the active highlight and the phone menu bar label. */
function useLocation(projects: NavProject[]) {
  const pathname = usePathname()
  const params = useSearchParams()
  const projectId = pathname === '/tasks' ? params.get('project') : null
  const inTasks = pathname === '/tasks' || pathname.startsWith('/tasks/')
  const financeLink = FINANCE_LINKS.find((l) => isFinanceActive(l.href, pathname))
  let label = ''
  if (pathname === '/tasks/my') label = 'My Tasks'
  else if (pathname === '/tasks/settings') label = 'Members'
  else if (projectId) label = projects.find((p) => p.id === projectId)?.name ?? 'Tasks'
  else if (inTasks) label = 'Tasks'
  else if (financeLink) label = financeLink.label
  return { pathname, projectId, inTasks, inFinance: !!financeLink, label, search: params.toString() }
}

function SectionHeader({ label, icon, open, onToggle }: { label: string; icon: ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="w-full flex items-center gap-3 px-5 py-2.5 text-sm font-semibold text-gray-900 hover:bg-gray-100 transition-colors"
    >
      {svg(icon)}
      <span className="flex-1 text-left">{label}</span>
      {svg(ICONS.chevron, `w-4 h-4 text-gray-500 transition-transform ${open ? 'rotate-90' : ''}`)}
    </button>
  )
}

function SubLink({
  href,
  label,
  icon,
  active,
  muted,
  onNavigate,
}: {
  href: string
  label: string
  icon?: ReactNode
  active?: boolean
  muted?: boolean
  onNavigate?: () => void
}) {
  return (
    <Link
      href={href}
      title={label}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={`relative flex items-center gap-2.5 pl-12 pr-4 py-2 text-sm transition-colors ${
        active ? 'text-blue-700 bg-blue-50 font-medium' : muted ? 'text-gray-500 hover:bg-gray-100 hover:text-gray-800' : 'text-gray-700 hover:bg-gray-100'
      }`}
    >
      {active && <span className="absolute left-0 top-1 bottom-1 w-0.5 bg-blue-600 rounded-full" />}
      {icon ? svg(icon, 'w-4 h-4') : <span className={`w-1.5 h-1.5 mx-[5px] rounded-full shrink-0 ${active ? 'bg-blue-600' : 'bg-gray-400'}`} />}
      <span className="truncate">{label}</span>
    </Link>
  )
}

function NavContent({ accountingEnabled, tasksEnabled, projects, onNavigate }: NavProps & { onNavigate?: () => void }) {
  const { pathname, projectId, inTasks, inFinance } = useLocation(projects)
  // The section you're in is always open; others remember their last state
  // (Tasks starts open, Finance starts closed).
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({ tasks: true, finance: inFinance })

  useEffect(() => {
    let saved: Partial<Record<SectionKey, boolean>> = {}
    try {
      saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}')
    } catch {}
    setOpen({ tasks: inTasks || (saved.tasks ?? true), finance: inFinance || (saved.finance ?? false) })
  }, [inTasks, inFinance])

  function toggle(key: SectionKey) {
    setOpen((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      localStorage.setItem(OPEN_KEY, JSON.stringify(next))
      return next
    })
  }

  return (
    <div className="py-3 space-y-1">
      {tasksEnabled && (
        <div>
          <SectionHeader label="Tasks" icon={ICONS.tasks} open={open.tasks} onToggle={() => toggle('tasks')} />
          {open.tasks && (
            <div className="pb-2">
              <SubLink href="/tasks/my" label="My Tasks" icon={ICONS.myTasks} active={pathname === '/tasks/my'} onNavigate={onNavigate} />
              <div className="pl-12 pr-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Projects</div>
              {projects.map((p) => (
                <SubLink key={p.id} href={`/tasks?project=${p.id}`} label={p.name} active={projectId === p.id} onNavigate={onNavigate} />
              ))}
              <SubLink href="/tasks?newProject=1" label="New project" icon={ICONS.plus} muted onNavigate={onNavigate} />
              <div className="h-2" />
              <SubLink href="/tasks/settings" label="Members" icon={ICONS.members} active={pathname === '/tasks/settings'} onNavigate={onNavigate} />
            </div>
          )}
        </div>
      )}

      {accountingEnabled && (
        <div>
          <SectionHeader label="Finance" icon={ICONS.finance} open={open.finance} onToggle={() => toggle('finance')} />
          {open.finance && (
            <div className="pb-2">
              {FINANCE_LINKS.map((l) => (
                <SubLink
                  key={l.href}
                  href={l.href}
                  label={l.label}
                  icon={l.icon}
                  active={isFinanceActive(l.href, pathname)}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function NavRail(props: NavProps) {
  const { pathname, label, search } = useLocation(props.projects)
  const [drawer, setDrawer] = useState(false)

  // Close the phone menu whenever the page changes.
  useEffect(() => {
    setDrawer(false)
  }, [pathname, search])

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  if (!props.accountingEnabled && !props.tasksEnabled) return null

  return (
    <>
      <nav aria-label="Main" className="hidden md:block w-60 shrink-0 bg-white border-r border-gray-200">
        <div className="sticky top-0 max-h-screen overflow-y-auto">
          <NavContent {...props} />
        </div>
      </nav>

      <div className="md:hidden bg-white border-b border-gray-200 px-2 h-11 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setDrawer(true)}
          aria-label="Open menu"
          aria-expanded={drawer}
          className="flex items-center gap-2 px-2 py-1.5 rounded-md text-sm font-medium text-gray-800 hover:bg-gray-100"
        >
          {svg(ICONS.menu)}
          Menu
        </button>
        {label && <span className="text-sm text-gray-500 truncate">· {label}</span>}
      </div>

      {drawer && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <nav aria-label="Main" className="w-72 max-w-[85vw] h-full bg-white shadow-xl overflow-y-auto">
            <div className="flex items-center justify-between px-5 h-14 border-b border-gray-200">
              <span className="font-semibold text-gray-900">Menu</span>
              <button type="button" onClick={() => setDrawer(false)} aria-label="Close menu" className="p-1.5 rounded hover:bg-gray-100">
                {svg(ICONS.close)}
              </button>
            </div>
            <NavContent {...props} onNavigate={() => setDrawer(false)} />
          </nav>
          <div className="flex-1 bg-black/30" onClick={() => setDrawer(false)} />
        </div>
      )}
    </>
  )
}
