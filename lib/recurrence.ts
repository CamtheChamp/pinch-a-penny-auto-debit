/**
 * Recurrence rules for repeating tasks.
 *
 * When a repeating task is completed, the next copy's due date comes from
 * `nextDueDate(rule, currentDueOn)`. The Asana importer uses
 * `fromAsanaRecurrence` to convert Asana's `recurrence` field into this
 * app's own rule shape.
 *
 * All date math is done on plain calendar dates (YYYY-MM-DD) via UTC day
 * numbers, never on local `Date` times, so results cannot drift with the
 * server's or browser's time zone or with daylight-saving changes.
 *
 * Semantics: the next occurrence is found in the period (week, month or year)
 * that is `interval` periods after the period containing `fromDueOn`. For a
 * weekly rule with several weekdays, a later weekday in the same week comes
 * first. The rule's own day (not the clamped day of `fromDueOn`) is used every
 * time, so "the 31st" goes Jan 31 -> Feb 28 -> Mar 31 rather than sticking at 28.
 */

/** 0 = Sunday ... 6 = Saturday (same as Asana and JS `getUTCDay`). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** 1-4 = first..fourth, 'last' = last occurrence in the month. */
export type NthWeekday = 1 | 2 | 3 | 4 | 'last'

export type RecurrenceRule =
  | { kind: 'never' }
  /** Every `interval` weeks on each of `daysOfWeek` (sorted, unique, non-empty). */
  | { kind: 'weekly'; interval: number; daysOfWeek: Weekday[] }
  /** Every `interval` months on `dayOfMonth` (1-31, clamped to month end). */
  | { kind: 'monthly_date'; interval: number; dayOfMonth: number }
  /** Every `interval` months on the `nth` `weekday` of the month. */
  | { kind: 'monthly_weekday'; interval: number; weekday: Weekday; nth: NthWeekday }
  /** Every `interval` years on `month` (1-12) / `dayOfMonth` (clamped, so Feb 29 -> Feb 28). */
  | { kind: 'yearly'; interval: number; month: number; dayOfMonth: number }

/** Asana's `recurrence` field as returned by its API. */
export interface AsanaRecurrence {
  type: string
  data?: {
    days_of_week?: number[]
    frequency?: number
    date?: number
    month?: number
    nth_weekday?: number
    original_due_date?: string
    [key: string]: unknown
  } | null
}

// ---------------------------------------------------------------------------
// Calendar helpers (UTC day numbers — no time zones involved)
// ---------------------------------------------------------------------------

interface Ymd {
  year: number
  month: number // 1-12
  day: number
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseYmd(s: string): Ymd {
  const m = DATE_RE.exec(s)
  if (!m) throw new Error(`Invalid date "${s}": expected YYYY-MM-DD`)
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Invalid date "${s}"`)
  }
  return { year, month, day }
}

function formatYmd({ year, month, day }: Ymd): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** Days since 1970-01-01. Date.UTC is pure arithmetic on the calendar — no local time. */
function toDayNumber({ year, month, day }: Ymd): number {
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000)
}

function fromDayNumber(n: number): Ymd {
  const d = new Date(n * 86_400_000)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

function weekdayOf(ymd: Ymd): Weekday {
  // 1970-01-01 was a Thursday (4).
  return ((((toDayNumber(ymd) + 4) % 7) + 7) % 7) as Weekday
}

/** Move a year/month forward by `months`, returning the new year and month (1-12). */
function addMonths(year: number, month: number, months: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + months
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

function nthWeekdayOfMonth(year: number, month: number, weekday: Weekday, nth: NthWeekday): Ymd {
  if (nth === 'last') {
    const last: Ymd = { year, month, day: daysInMonth(year, month) }
    const back = (weekdayOf(last) - weekday + 7) % 7
    return { year, month, day: last.day - back }
  }
  const first: Ymd = { year, month, day: 1 }
  const forward = (weekday - weekdayOf(first) + 7) % 7
  return { year, month, day: 1 + forward + (nth - 1) * 7 }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * The due date of the next occurrence after `fromDueOn` (YYYY-MM-DD), or null
 * for a rule that does not repeat.
 */
export function nextDueDate(rule: RecurrenceRule, fromDueOn: string): string | null {
  const from = parseYmd(fromDueOn)

  switch (rule.kind) {
    case 'never':
      return null

    case 'weekly': {
      const days = rule.daysOfWeek.length > 0 ? [...rule.daysOfWeek].sort((a, b) => a - b) : [weekdayOf(from)]
      const fromDay = toDayNumber(from)
      const fromWeekday = weekdayOf(from)
      const laterThisWeek = days.find((d) => d > fromWeekday)
      if (laterThisWeek !== undefined) {
        return formatYmd(fromDayNumber(fromDay + (laterThisWeek - fromWeekday)))
      }
      const weekStart = fromDay - fromWeekday // the Sunday of from's week
      return formatYmd(fromDayNumber(weekStart + 7 * rule.interval + days[0]))
    }

    case 'monthly_date': {
      const { year, month } = addMonths(from.year, from.month, rule.interval)
      return formatYmd({ year, month, day: Math.min(rule.dayOfMonth, daysInMonth(year, month)) })
    }

    case 'monthly_weekday': {
      const { year, month } = addMonths(from.year, from.month, rule.interval)
      return formatYmd(nthWeekdayOfMonth(year, month, rule.weekday, rule.nth))
    }

    case 'yearly': {
      const year = from.year + rule.interval
      return formatYmd({ year, month: rule.month, day: Math.min(rule.dayOfMonth, daysInMonth(year, rule.month)) })
    }
  }
}

function positiveInt(value: unknown, fallback: number, field: string): number {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid Asana recurrence ${field}: ${JSON.stringify(value)}`)
  }
  return value
}

function intInRange(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid Asana recurrence ${field}: ${JSON.stringify(value)}`)
  }
  return value
}

function weekdays(value: unknown): Weekday[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Invalid Asana recurrence days_of_week: ${JSON.stringify(value)}`)
  }
  const unique = new Set(value.map((d) => intInRange(d, 0, 6, 'days_of_week') as Weekday))
  return [...unique].sort((a, b) => a - b)
}

/**
 * Convert Asana's `recurrence` field (`{ type, data }`) into a RecurrenceRule.
 * `data.original_due_date` is ignored. Throws on a shape this app does not
 * support, so the importer can report the task instead of guessing.
 */
export function fromAsanaRecurrence(asana: AsanaRecurrence | null | undefined): RecurrenceRule {
  if (!asana || asana.type === 'never') return { kind: 'never' }
  const data = asana.data ?? {}
  const interval = positiveInt(data.frequency, 1, 'frequency')

  switch (asana.type) {
    case 'weekly':
      return { kind: 'weekly', interval, daysOfWeek: weekdays(data.days_of_week) }

    case 'monthly':
      if (data.nth_weekday !== undefined && data.nth_weekday !== null) {
        const nth = intInRange(data.nth_weekday, 1, 5, 'nth_weekday')
        const days = weekdays(data.days_of_week)
        if (days.length !== 1) {
          throw new Error(`Unsupported Asana monthly recurrence with several weekdays: ${JSON.stringify(data.days_of_week)}`)
        }
        return {
          kind: 'monthly_weekday',
          interval,
          weekday: days[0],
          nth: nth === 5 ? 'last' : (nth as 1 | 2 | 3 | 4),
        }
      }
      return { kind: 'monthly_date', interval, dayOfMonth: intInRange(data.date, 1, 31, 'date') }

    case 'yearly': {
      const month = intInRange(data.month, 0, 11, 'month') + 1 // Asana months are 0-based
      const dayOfMonth = intInRange(data.date, 1, 31, 'date')
      // Feb 29 is allowed (clamped in non-leap years); Apr 31 etc. never exist.
      if (dayOfMonth > daysInMonth(2000, month)) {
        throw new Error(`Invalid Asana yearly recurrence: month ${month}, date ${dayOfMonth}`)
      }
      return { kind: 'yearly', interval, month, dayOfMonth }
    }

    default:
      throw new Error(`Unsupported Asana recurrence type: ${JSON.stringify(asana.type)}`)
  }
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const NTH_NAMES: Record<string, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', last: 'last' }

function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function every(interval: number, single: string, plural: string): string {
  return interval === 1 ? single : `Every ${interval} ${plural}`
}

/** A short English label, e.g. "Every 2 weeks on Wednesday" or "Monthly on the last Friday". */
export function describeRecurrence(rule: RecurrenceRule): string {
  switch (rule.kind) {
    case 'never':
      return 'Does not repeat'
    case 'weekly':
      return `${every(rule.interval, 'Weekly', 'weeks')} on ${joinList(rule.daysOfWeek.map((d) => WEEKDAY_NAMES[d]))}`
    case 'monthly_date':
      return `${every(rule.interval, 'Monthly', 'months')} on the ${ordinal(rule.dayOfMonth)}`
    case 'monthly_weekday':
      return `${every(rule.interval, 'Monthly', 'months')} on the ${NTH_NAMES[rule.nth]} ${WEEKDAY_NAMES[rule.weekday]}`
    case 'yearly':
      return `${every(rule.interval, 'Yearly', 'years')} on ${MONTH_NAMES[rule.month - 1]} ${rule.dayOfMonth}`
  }
}
