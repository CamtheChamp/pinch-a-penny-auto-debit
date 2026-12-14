// Pure access-control helpers (no Next/Supabase imports) so they can be unit
// tested and shared by middleware, the auth callback and layouts.

const FAILSAFE_OWNER_EMAIL = 'pcameronwhite@gmail.com'

/** ALLOWED_EMAILS allowlist (accounting tenants). Falls back to the owner if unset. */
export function isAllowedEmail(email: string, rawAllowList: string | undefined = process.env.ALLOWED_EMAILS): boolean {
  const allowed = rawAllowList && rawAllowList.trim().length > 0
    ? rawAllowList.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [FAILSAFE_OWNER_EMAIL]
  return allowed.includes(email.trim().toLowerCase())
}

/** Exact-match accounting pages. `/` is the Upload page. */
const ACCOUNTING_PAGES = ['/', '/reports', '/mappings', '/settings', '/audit']
/** Accounting API prefixes (everything under them is gated). */
const ACCOUNTING_API_PREFIXES = ['/api/upload', '/api/reports', '/api/mappings', '/api/settings', '/api/qbo']

function underPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/')
}

/**
 * Paths that require user_profiles.accounting_enabled. Pages match their
 * subpaths too (e.g. /reports/123), except `/` which is exact.
 */
export function isAccountingPath(pathname: string): boolean {
  const p = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  if (p === '/') return true
  if (ACCOUNTING_PAGES.some((page) => page !== '/' && underPrefix(p, page))) return true
  return ACCOUNTING_API_PREFIXES.some((prefix) => underPrefix(p, prefix))
}

export function isApiPath(pathname: string): boolean {
  return underPrefix(pathname, '/api')
}

/** Email OTP link types Supabase can put in a token_hash link. */
const EMAIL_OTP_TYPES = ['email', 'magiclink', 'signup', 'invite', 'recovery', 'email_change'] as const
export type EmailLinkType = (typeof EMAIL_OTP_TYPES)[number]

export function parseEmailOtpType(raw: string | null): EmailLinkType | null {
  return raw && (EMAIL_OTP_TYPES as readonly string[]).includes(raw) ? (raw as EmailLinkType) : null
}

/** Where to land a freshly signed-in user. */
export function postSignInPath(accountingEnabled: boolean): string {
  return accountingEnabled ? '/reports' : '/tasks'
}
