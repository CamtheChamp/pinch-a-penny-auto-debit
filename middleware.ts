import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { isAccountingPath, isApiPath } from '@/lib/access'

// /auth/callback handles Google, PKCE magic links (?code) and cross-device
// magic links (?token_hash), so email sign-in needs no extra public path.
// The manifest and icons must load without a session (browsers fetch them
// without cookies when installing the app to a home screen).
const PUBLIC_PATHS = [
  '/login',
  '/auth/callback',
  '/eula',
  '/privacy',
  '/api/qbo/callback',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-icon',
]

const FORBIDDEN_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>403 — PennyWise</title></head>
<body style="font-family:system-ui,sans-serif;background:#f3f4f6;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">
<div style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;max-width:380px;text-align:center">
<h1 style="font-size:18px;margin:0 0 8px">No access to accounting</h1>
<p style="color:#6b7280;font-size:14px;margin:0 0 16px">Your account can use Tasks, but not the QuickBooks pages. Ask the owner if you need access.</p>
<a href="/tasks" style="color:#2563eb;font-size:14px">Go to Tasks</a></div></body></html>`

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request })

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return response

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const { data: { user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))

  if (!user && !isPublic) {
    const loginUrl = new URL('/login', request.url)
    return withSessionCookies(NextResponse.redirect(loginUrl), response)
  }

  // Accounting gate: users without user_profiles.accounting_enabled (task-only
  // staff) get 403 on accounting APIs/pages; `/` (Upload, the old landing
  // page) sends them to /tasks instead. This is an access-policy gate, not the
  // data boundary — accounting rows are still isolated per user by RLS.
  if (user && isAccountingPath(pathname)) {
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('accounting_enabled')
      .eq('user_id', user.id)
      .maybeSingle<{ accounting_enabled: boolean }>()

    if (profile?.accounting_enabled !== true) {
      if (isApiPath(pathname)) {
        return withSessionCookies(
          NextResponse.json({ error: 'Accounting access not enabled for this account' }, { status: 403 }),
          response,
        )
      }
      if (pathname === '/') {
        return withSessionCookies(NextResponse.redirect(new URL('/tasks', request.url)), response)
      }
      return withSessionCookies(
        new NextResponse(FORBIDDEN_HTML, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8' } }),
        response,
      )
    }
  }

  return response
}

// Carry any refreshed Supabase session cookies onto a short-circuit response.
function withSessionCookies(target: NextResponse, source: NextResponse): NextResponse {
  source.cookies.getAll().forEach((c) => target.cookies.set(c))
  return target
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
