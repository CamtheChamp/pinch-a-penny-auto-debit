import type { NextRequest } from 'next/server'
import { getServerSupabase } from '@/lib/supabase-server'
import { isAllowedEmail, parseEmailOtpType, postSignInPath } from '@/lib/access'
import { hasAccountingAccess } from '@/lib/workspace'

export const dynamic = 'force-dynamic'

// Handles every sign-in method:
//   ?code=...                       Google OAuth, and email magic links opened in
//                                   the SAME browser that requested them (PKCE).
//   ?token_hash=...&type=email      Email magic links from the customized
//                                   Supabase email template — works even when the
//                                   link is opened on another device/browser
//                                   (mail apps' in-app browsers), because it
//                                   needs no PKCE code verifier cookie.
//
// Admission: email in ALLOWED_EMAILS (accounting tenants) OR an active
// workspace membership after accepting any pending workspace_invites.
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const origin = req.nextUrl.origin
  const code = params.get('code')
  const tokenHash = params.get('token_hash')
  const otpType = parseEmailOtpType(params.get('type'))

  const supabase = await getServerSupabase()

  if (params.get('error_code') === 'otp_expired') {
    return Response.redirect(`${origin}/login?error=link_expired`)
  }

  let user = null
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      // Most common cause: magic link opened in a different browser than the
      // one that requested it (no PKCE verifier cookie here).
      return Response.redirect(`${origin}/login?error=link_expired`)
    }
    user = data.user
  } else if (tokenHash && otpType) {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType })
    if (error) return Response.redirect(`${origin}/login?error=link_expired`)
    user = data.user
  } else {
    return Response.redirect(`${origin}/login?error=not_authorized`)
  }

  if (!user?.email) {
    await supabase.auth.signOut()
    return Response.redirect(`${origin}/login?error=not_authorized`)
  }

  // Accept pending invites for this (verified) email and report whether the
  // user now has an active workspace membership. Security definer RPC — the
  // identity comes from the session's auth.uid(), never from a parameter.
  const { data: hasMembership, error: rpcError } = await supabase.rpc('accept_workspace_invites')
  if (rpcError) console.error('accept_workspace_invites failed', rpcError.message)

  if (!isAllowedEmail(user.email) && hasMembership !== true) {
    await supabase.auth.signOut()
    return Response.redirect(`${origin}/login?error=not_authorized`)
  }

  const accounting = await hasAccountingAccess(supabase, user.id)
  return Response.redirect(`${origin}${postSignInPath(accounting)}`)
}
