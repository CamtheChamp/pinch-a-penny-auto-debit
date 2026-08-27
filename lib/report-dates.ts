export function normalizeReportDate(date: string | null | undefined): string | null {
  if (!date) return null

  const parts = date.trim().split(/[/-]/)
  if (parts.length !== 3) return date.trim()

  const [month, day, year] = parts
  const monthNumber = Number.parseInt(month, 10)
  const dayNumber = Number.parseInt(day, 10)

  if (!Number.isFinite(monthNumber) || !Number.isFinite(dayNumber) || !year) {
    return date.trim()
  }

  // Compare on a 2-digit year so "8/20/2026" and "8/20/26" are the same report.
  // These reports are always current-century, so the last two digits are enough.
  const normalizedYear = /^\d{4}$/.test(year.trim()) ? year.trim().slice(-2) : year.trim()

  return `${monthNumber}/${dayNumber}/${normalizedYear}`
}

export function sameReportDate(a: string | null | undefined, b: string | null | undefined): boolean {
  const normalizedA = normalizeReportDate(a)
  const normalizedB = normalizeReportDate(b)
  return !!normalizedA && !!normalizedB && normalizedA === normalizedB
}
