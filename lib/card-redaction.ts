// Strips payment card data (card numbers, CVVs, and expiry dates that sit next
// to a card number) out of free text before it is stored anywhere we own.
// Used by the Asana export/import: staff have pasted full card details into
// task notes, and keeping those would put us in PCI scope.
//
// Pure and dependency-free so it can run both under Jest and directly under
// Node's type stripping (scripts/asana-export.ts imports it with a .ts path).

export type RedactionKind = 'card_number' | 'cvv' | 'expiry'

export interface RedactionResult {
  text: string
  redactions: RedactionKind[]
}

export const CARD_PLACEHOLDER = '[REDACTED CARD]'
export const CVV_PLACEHOLDER = '[REDACTED CVV]'
export const EXPIRY_PLACEHOLDER = '[REDACTED EXP]'

export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48
    if (double) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    double = !double
  }
  return sum % 10 === 0
}

// Card layouts only: one unbroken 13–19 digit run, 4-4-4-4(-1..3) groups, or
// Amex 4-6-5. Deliberately does NOT accept arbitrary separators, so runs of
// phone numbers ("407-276-0641 407-488-7293") can't be stitched into a match.
// The first digit must be 2–6 (Mastercard 2/5, Amex 3, Visa 4, Discover 6):
// Asana object ids are 16-digit numbers starting with 1 and appear all over
// comments ("asset_id=1220864981066842"), and ~10% of them would pass Luhn.
// Digits glued to "=" or "/" (URLs, query strings) are never treated as cards.
const CARD_PATTERNS: RegExp[] = [
  /(?<![\d\-=/])[2-6]\d{12,18}(?![\d\-/])/g,
  /(?<![\d\-=/])[2-6]\d{3}([ -])\d{4}\1\d{4}\1\d{4}(?:\1\d{1,3})?(?![\d\-/])/g,
  /(?<![\d\-=/])3\d{3}([ -])\d{6}\1\d{5}(?![\d\-/])/g,
]

// MM/YY or MM/YYYY, optionally prefixed by "exp", "exp:", "expires", or a bare
// "x" (as in "x06/29"). The lookahead rejects full dates such as 12/04/26.
const EXPIRY_PATTERN =
  /(?<![\d/])(?:(?:exp(?:ires|iry|iration)?\.?\s*:?\s*)|x\s?)?(?:0[1-9]|1[0-2])\s*\/\s*(?:\d{4}|\d{2})(?!\s*\/\s*\d)(?!\d)/gi

const CVV_PATTERN = /\b(?:cvv2?|cvc2?|csc|security\s+code)\s*[:#-]?\s*\d{3,4}(?!\d)/gi

// How far after a card number an expiry date is assumed to belong to it.
const EXPIRY_WINDOW = 60

interface Span {
  start: number
  end: number
  kind: RedactionKind
}

export function redactCardData(input: string | null | undefined): RedactionResult {
  if (!input) return { text: input ?? '', redactions: [] }

  const spans: Span[] = []
  for (const pattern of CARD_PATTERNS) {
    pattern.lastIndex = 0
    for (const m of input.matchAll(pattern)) {
      const digits = m[0].replace(/\D/g, '')
      if (digits.length < 13 || digits.length > 19 || !luhnValid(digits)) continue
      const start = m.index ?? 0
      const end = start + m[0].length
      if (spans.some((s) => start < s.end && end > s.start)) continue
      spans.push({ start, end, kind: 'card_number' })
    }
  }

  // Expiry dates are only redacted right after a detected card number;
  // elsewhere an MM/YY could just as easily be an ordinary note.
  for (const card of spans.filter((s) => s.kind === 'card_number')) {
    const windowEnd = Math.min(input.length, card.end + EXPIRY_WINDOW)
    const slice = input.slice(card.end, windowEnd)
    EXPIRY_PATTERN.lastIndex = 0
    for (const m of slice.matchAll(EXPIRY_PATTERN)) {
      const start = card.end + (m.index ?? 0)
      const end = start + m[0].length
      if (spans.some((s) => start < s.end && end > s.start)) continue
      spans.push({ start, end, kind: 'expiry' })
    }
  }

  spans.sort((a, b) => a.start - b.start)
  let out = ''
  let cursor = 0
  for (const s of spans) {
    out += input.slice(cursor, s.start)
    out += s.kind === 'card_number' ? CARD_PLACEHOLDER : EXPIRY_PLACEHOLDER
    cursor = s.end
  }
  out += input.slice(cursor)

  const redactions: RedactionKind[] = spans.map((s) => s.kind)
  CVV_PATTERN.lastIndex = 0
  out = out.replace(CVV_PATTERN, () => {
    redactions.push('cvv')
    return CVV_PLACEHOLDER
  })

  return { text: out, redactions }
}
