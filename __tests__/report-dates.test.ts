import { normalizeReportDate, sameReportDate } from '../lib/report-dates'

// These two functions decide whether two reports are "the same date". They drive
// prerequisite-chain linking, duplicate-upload rejection, and retroactive
// resolution of reports waiting on a prerequisite. A false negative here means a
// report silently never links to its predecessor.

describe('normalizeReportDate', () => {
  it('strips leading zeros from month and day', () => {
    expect(normalizeReportDate('6/08/26')).toBe('6/8/26')
    expect(normalizeReportDate('06/08/26')).toBe('6/8/26')
  })

  it('leaves an already-normalized date alone', () => {
    expect(normalizeReportDate('6/8/26')).toBe('6/8/26')
  })

  it('accepts dash separators and normalizes to slashes', () => {
    expect(normalizeReportDate('6-08-26')).toBe('6/8/26')
  })

  it('reduces a 4-digit year to 2 digits', () => {
    expect(normalizeReportDate('8/20/2026')).toBe('8/20/26')
  })

  it('returns null for null/undefined/empty', () => {
    expect(normalizeReportDate(null)).toBeNull()
    expect(normalizeReportDate(undefined)).toBeNull()
    expect(normalizeReportDate('')).toBeNull()
  })

  it('passes through a value that is not a 3-part date', () => {
    expect(normalizeReportDate('not-a-date')).toBe('not-a-date')
  })
})

describe('sameReportDate', () => {
  it('matches across leading-zero differences', () => {
    expect(sameReportDate('6/8/26', '6/08/26')).toBe(true)
  })

  it('matches across separator differences', () => {
    expect(sameReportDate('8-20-26', '8/20/26')).toBe(true)
  })

  it('matches across 2- vs 4-digit years', () => {
    expect(sameReportDate('8/20/2026', '8/20/26')).toBe(true)
  })

  it('does not match genuinely different dates', () => {
    expect(sameReportDate('8/20/26', '8/21/26')).toBe(false)
    expect(sameReportDate('8/20/26', '9/20/26')).toBe(false)
    expect(sameReportDate('8/20/26', '8/20/25')).toBe(false)
  })

  it('never matches when either side is missing', () => {
    expect(sameReportDate(null, '8/20/26')).toBe(false)
    expect(sameReportDate('8/20/26', null)).toBe(false)
    expect(sameReportDate(null, null)).toBe(false)
    expect(sameReportDate(undefined, undefined)).toBe(false)
  })
})
