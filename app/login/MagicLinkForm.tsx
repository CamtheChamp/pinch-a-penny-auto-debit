'use client'

import { useState, type FormEvent } from 'react'
import { getBrowserSupabase } from '@/lib/supabase-browser'

// Email magic-link sign-in (Supabase email OTP) for staff without a Google
// account (Yahoo, university addresses, ...). Who may actually get in is
// decided in /auth/callback (ALLOWED_EMAILS or a workspace invite), so this
// form always shows the same "check your email" message — it never reveals
// whether an address is invited.
export default function MagicLinkForm() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const address = email.trim().toLowerCase()
    if (!address) return
    setState('sending')
    setErrorMsg(null)
    const supabase = getBrowserSupabase()
    const { error } = await supabase.auth.signInWithOtp({
      email: address,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        shouldCreateUser: true,
      },
    })
    if (error) {
      setState('error')
      setErrorMsg(
        error.status === 429
          ? 'Too many sign-in emails were requested. Wait a minute and try again.'
          : 'Could not send the sign-in email. Try again in a moment.',
      )
      return
    }
    setState('sent')
  }

  if (state === 'sent') {
    return (
      <div className="bg-green-50 border border-green-200 rounded-lg px-4 py-3 text-sm text-green-800 space-y-1">
        <p className="font-medium">Check your email</p>
        <p>
          If <span className="font-medium">{email.trim().toLowerCase()}</span> has been invited, a sign-in link is on its
          way. The link works once and expires after a while.
        </p>
        <button type="button" onClick={() => setState('idle')} className="text-green-900 underline text-xs">
          Use a different email
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <label htmlFor="magic-email" className="block text-sm font-medium text-gray-700">
        Email address
      </label>
      <input
        id="magic-email"
        type="email"
        required
        autoComplete="email"
        inputMode="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <button
        type="submit"
        disabled={state === 'sending'}
        className="w-full bg-blue-600 text-white rounded-lg px-4 py-2.5 text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
      >
        {state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
      </button>
      {state === 'error' && errorMsg && <p className="text-sm text-red-700">{errorMsg}</p>}
    </form>
  )
}
