'use client'

import { describeRecurrence, type NthWeekday, type RecurrenceRule, type Weekday } from '@/lib/recurrence'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const NTH: { value: NthWeekday; label: string }[] = [
  { value: 1, label: 'First' },
  { value: 2, label: 'Second' },
  { value: 3, label: 'Third' },
  { value: 4, label: 'Fourth' },
  { value: 'last', label: 'Last' },
]

type Kind = RecurrenceRule['kind']

function parts(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() as Weekday
  const nth = Math.min(4, Math.ceil(d / 7)) as 1 | 2 | 3 | 4
  return { month: m, day: d, weekday, nth }
}

/** A sensible starting rule for a kind, based on the task's due date. */
function seed(kind: Kind, dueOn: string): RecurrenceRule {
  const p = parts(dueOn)
  switch (kind) {
    case 'weekly':
      return { kind, interval: 1, daysOfWeek: [p.weekday] }
    case 'monthly_date':
      return { kind, interval: 1, dayOfMonth: p.day }
    case 'monthly_weekday':
      return { kind, interval: 1, weekday: p.weekday, nth: p.nth }
    case 'yearly':
      return { kind, interval: 1, month: p.month, dayOfMonth: p.day }
    default:
      return { kind: 'never' }
  }
}

const field = 'border border-gray-300 rounded px-2 py-1 text-sm bg-white'

export default function RecurrenceEditor({
  rule,
  dueOn,
  onChange,
}: {
  rule: RecurrenceRule | null
  dueOn: string
  onChange: (rule: RecurrenceRule | null) => void
}) {
  const r: RecurrenceRule = rule ?? { kind: 'never' }
  const set = (next: RecurrenceRule) => onChange(next.kind === 'never' ? null : next)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select value={r.kind} onChange={(e) => set(seed(e.target.value as Kind, dueOn))} className={field} aria-label="Repeat">
          <option value="never">Doesn&apos;t repeat</option>
          <option value="weekly">Weekly</option>
          <option value="monthly_date">Monthly on a date</option>
          <option value="monthly_weekday">Monthly on a weekday</option>
          <option value="yearly">Yearly</option>
        </select>
        {r.kind !== 'never' && (
          <label className="flex items-center gap-1 text-sm text-gray-700">
            every
            <input
              type="number"
              min={1}
              max={52}
              value={r.interval}
              onChange={(e) => set({ ...r, interval: Math.max(1, Math.min(52, Number(e.target.value) || 1)) })}
              className={`${field} w-16`}
            />
            {r.kind === 'weekly' ? 'week(s)' : r.kind === 'yearly' ? 'year(s)' : 'month(s)'}
          </label>
        )}
      </div>

      {r.kind === 'weekly' && (
        <div className="flex flex-wrap gap-1">
          {WEEKDAYS.map((name, i) => {
            const on = r.daysOfWeek.includes(i as Weekday)
            return (
              <button
                key={name}
                type="button"
                onClick={() => {
                  const days = on ? r.daysOfWeek.filter((d) => d !== i) : [...r.daysOfWeek, i as Weekday]
                  if (days.length) set({ ...r, daysOfWeek: [...days].sort((a, b) => a - b) })
                }}
                className={`px-2 py-1 rounded text-xs border ${on ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-700'}`}
              >
                {name}
              </button>
            )
          })}
        </div>
      )}

      {r.kind === 'monthly_date' && (
        <label className="flex items-center gap-1 text-sm text-gray-700">
          on day
          <input
            type="number"
            min={1}
            max={31}
            value={r.dayOfMonth}
            onChange={(e) => set({ ...r, dayOfMonth: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })}
            className={`${field} w-16`}
          />
        </label>
      )}

      {r.kind === 'monthly_weekday' && (
        <div className="flex items-center gap-2">
          <select
            value={String(r.nth)}
            onChange={(e) => set({ ...r, nth: (e.target.value === 'last' ? 'last' : Number(e.target.value)) as NthWeekday })}
            className={field}
          >
            {NTH.map((n) => (
              <option key={n.label} value={String(n.value)}>
                {n.label}
              </option>
            ))}
          </select>
          <select value={r.weekday} onChange={(e) => set({ ...r, weekday: Number(e.target.value) as Weekday })} className={field}>
            {WEEKDAYS.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}

      {r.kind === 'yearly' && (
        <div className="flex items-center gap-2">
          <select value={r.month} onChange={(e) => set({ ...r, month: Number(e.target.value) })} className={field}>
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            max={31}
            value={r.dayOfMonth}
            onChange={(e) => set({ ...r, dayOfMonth: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })}
            className={`${field} w-16`}
          />
        </div>
      )}

      {r.kind !== 'never' && <p className="text-xs text-gray-500">{describeRecurrence(r)}. Completing it creates the next one.</p>}
    </div>
  )
}
