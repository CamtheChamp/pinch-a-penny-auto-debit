import type { Metadata, Viewport } from 'next'
import './globals.css'
import NavRail, { type NavProject } from '@/app/components/NavRail'
import UserMenu from '@/app/components/UserMenu'
import { getServerSupabase } from '@/lib/supabase-server'
import { getActiveWorkspace, hasAccountingAccess } from '@/lib/workspace'

export const metadata: Metadata = {
  title: 'PennyWise Ledger',
  description: 'Parse and process Preauthorized Debit PDF reports for QuickBooks Online',
  // Installable on phones (Add to Home Screen) — staff use Tasks from the field.
  appleWebApp: { capable: true, title: 'PennyWise', statusBarStyle: 'default' },
}

export const viewport: Viewport = {
  themeColor: '#0078D4',
}

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let userEmail: string | null = null
  let accountingEnabled = false
  let tasksEnabled = false
  let projects: NavProject[] = []
  try {
    const supabase = await getServerSupabase()
    const { data: { user } } = await supabase.auth.getUser()
    userEmail = user?.email ?? null
    if (user) {
      const [accounting, workspace] = await Promise.all([
        hasAccountingAccess(supabase, user.id),
        getActiveWorkspace(supabase, user),
      ])
      accountingEnabled = accounting
      tasksEnabled = workspace !== null
      if (workspace) {
        // Open projects for the nav's Tasks section (same order as the project list).
        const { data } = await supabase
          .from('task_projects')
          .select('id, name')
          .eq('workspace_id', workspace.id)
          .eq('archived', false)
          .order('position', { ascending: true })
          .order('name', { ascending: true })
        projects = (data ?? []) as NavProject[]
      }
    }
  } catch {
    // Public pages (e.g. /eula, /privacy) render through this same layout
    // without env vars guaranteed at build time — tolerate gracefully.
  }

  return (
    <html lang="en">
      <body className="min-h-screen bg-gray-100 text-gray-900">
        <header className="bg-white border-b border-gray-200 px-6 h-14 flex items-center gap-3 shadow-sm">
          <span className="flex items-center justify-center w-8 h-8 rounded bg-blue-600 text-white font-bold text-sm shrink-0">
            PW
          </span>
          <span className="font-semibold text-base text-gray-900 whitespace-nowrap">PennyWise Ledger</span>
          <span className="flex-1" />
          <span className="text-gray-400 text-xs font-mono whitespace-nowrap">v{VERSION}</span>
          {userEmail && (
            <>
              <span className="hidden sm:inline text-gray-300">|</span>
              <UserMenu email={userEmail} />
            </>
          )}
        </header>

        <div className="flex flex-col md:flex-row min-h-[calc(100vh-56px)]">
          {userEmail && <NavRail accountingEnabled={accountingEnabled} tasksEnabled={tasksEnabled} projects={projects} />}
          <div className="flex-1 flex flex-col min-w-0">
            <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">{children}</main>
            <footer className="border-t border-gray-200 py-4 text-center text-xs text-gray-400">
              PennyWise Ledger &nbsp;·&nbsp;
              <a href="mailto:pcameronwhite@gmail.com" className="underline hover:text-gray-600">Contact Support</a>
            </footer>
          </div>
        </div>
      </body>
    </html>
  )
}
