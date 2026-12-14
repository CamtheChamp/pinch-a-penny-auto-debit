import {
  describeRecurrence,
  fromAsanaRecurrence,
  nextDueDate,
  RecurrenceRule,
} from '../lib/recurrence'

/** Apply the rule repeatedly, returning each successive due date. */
function chain(rule: RecurrenceRule, from: string, count: number): string[] {
  const out: string[] = []
  let current = from
  for (let i = 0; i < count; i++) {
    const next = nextDueDate(rule, current)
    if (next === null) throw new Error('rule does not repeat')
    out.push(next)
    current = next
  }
  return out
}

describe('fromAsanaRecurrence', () => {
  it('converts a weekly rule', () => {
    expect(fromAsanaRecurrence({ type: 'weekly', data: { days_of_week: [3], frequency: 2 } })).toEqual({
      kind: 'weekly',
      interval: 2,
      daysOfWeek: [3],
    })
  })

  it('sorts and dedupes weekdays', () => {
    expect(fromAsanaRecurrence({ type: 'weekly', data: { days_of_week: [5, 1, 5], frequency: 1 } })).toEqual({
      kind: 'weekly',
      interval: 1,
      daysOfWeek: [1, 5],
    })
  })

  it('converts a monthly-by-date rule', () => {
    expect(fromAsanaRecurrence({ type: 'monthly', data: { date: 5, frequency: 1 } })).toEqual({
      kind: 'monthly_date',
      interval: 1,
      dayOfMonth: 5,
    })
  })

  it('converts nth_weekday 5 to the last weekday', () => {
    expect(
      fromAsanaRecurrence({ type: 'monthly', data: { days_of_week: [5], nth_weekday: 5, frequency: 1 } }),
    ).toEqual({ kind: 'monthly_weekday', interval: 1, weekday: 5, nth: 'last' })
  })

  it('converts nth_weekday 1-4 as-is', () => {
    expect(
      fromAsanaRecurrence({ type: 'monthly', data: { days_of_week: [0], nth_weekday: 2, frequency: 1 } }),
    ).toEqual({ kind: 'monthly_weekday', interval: 1, weekday: 0, nth: 2 })
  })

  it('converts a yearly rule from 0-based Asana months', () => {
    expect(fromAsanaRecurrence({ type: 'yearly', data: { date: 31, month: 2 } })).toEqual({
      kind: 'yearly',
      interval: 1,
      month: 3,
      dayOfMonth: 31,
    })
  })

  it('ignores original_due_date', () => {
    expect(
      fromAsanaRecurrence({
        type: 'monthly',
        data: { date: 5, frequency: 1, original_due_date: '2024-01-05' },
      }),
    ).toEqual({ kind: 'monthly_date', interval: 1, dayOfMonth: 5 })
  })

  it('converts never, null and undefined to never', () => {
    expect(fromAsanaRecurrence({ type: 'never', data: null })).toEqual({ kind: 'never' })
    expect(fromAsanaRecurrence({ type: 'never' })).toEqual({ kind: 'never' })
    expect(fromAsanaRecurrence(null)).toEqual({ kind: 'never' })
    expect(fromAsanaRecurrence(undefined)).toEqual({ kind: 'never' })
  })

  it('rejects unsupported or malformed shapes', () => {
    expect(() => fromAsanaRecurrence({ type: 'daily', data: {} })).toThrow(/Unsupported/)
    expect(() => fromAsanaRecurrence({ type: 'weekly', data: { days_of_week: [], frequency: 1 } })).toThrow()
    expect(() => fromAsanaRecurrence({ type: 'weekly', data: { days_of_week: [7], frequency: 1 } })).toThrow()
    expect(() => fromAsanaRecurrence({ type: 'monthly', data: { date: 32, frequency: 1 } })).toThrow()
    expect(() => fromAsanaRecurrence({ type: 'monthly', data: { date: 5, frequency: 0 } })).toThrow()
    expect(() => fromAsanaRecurrence({ type: 'yearly', data: { date: 31, month: 3 } })).toThrow() // April 31
    expect(() => fromAsanaRecurrence({ type: 'yearly', data: { date: 1, month: 12 } })).toThrow()
  })

  it('accepts Feb 29 as a yearly date', () => {
    expect(fromAsanaRecurrence({ type: 'yearly', data: { date: 29, month: 1 } })).toEqual({
      kind: 'yearly',
      interval: 1,
      month: 2,
      dayOfMonth: 29,
    })
  })
})

describe('nextDueDate', () => {
  describe('never', () => {
    it('returns null', () => {
      expect(nextDueDate({ kind: 'never' }, '2026-12-14')).toBeNull()
    })
  })

  describe('weekly', () => {
    const everyOtherWednesday = fromAsanaRecurrence({ type: 'weekly', data: { days_of_week: [3], frequency: 2 } })

    it('advances 2 weeks on Wednesday', () => {
      expect(nextDueDate(everyOtherWednesday, '2026-12-16')).toBe('2026-12-30')
    })

    it('rolls over from December to January', () => {
      expect(nextDueDate(everyOtherWednesday, '2026-12-30')).toBe('2027-01-13')
    })

    it('chains every 2 weeks', () => {
      expect(chain(everyOtherWednesday, '2026-12-02', 4)).toEqual([
        '2026-12-16',
        '2026-12-30',
        '2027-01-13',
        '2027-01-27',
      ])
    })

    it('advances 1 week when frequency is 1', () => {
      const weekly: RecurrenceRule = { kind: 'weekly', interval: 1, daysOfWeek: [3] }
      expect(nextDueDate(weekly, '2026-12-30')).toBe('2027-01-06')
    })

    it('handles a 3-week frequency', () => {
      const rule: RecurrenceRule = { kind: 'weekly', interval: 3, daysOfWeek: [1] }
      expect(chain(rule, '2026-12-14', 2)).toEqual(['2027-01-04', '2027-01-25'])
    })

    it('snaps an off-day due date onto the rule weekday, interval weeks later', () => {
      // Thursday 2026-12-17 is in the week starting Sunday 2026-12-13; 2 weeks on is the week of 12-27.
      expect(nextDueDate(everyOtherWednesday, '2026-12-17')).toBe('2026-12-30')
    })

    it('takes a later weekday in the same week before jumping ahead', () => {
      const monWedFri: RecurrenceRule = { kind: 'weekly', interval: 2, daysOfWeek: [1, 3, 5] }
      expect(chain(monWedFri, '2026-12-14', 4)).toEqual(['2026-12-16', '2026-12-18', '2026-12-28', '2026-12-30'])
    })

    it('does not drift across a daylight-saving change', () => {
      // US DST starts 2026-03-08.
      const weekly: RecurrenceRule = { kind: 'weekly', interval: 1, daysOfWeek: [3] }
      expect(nextDueDate(weekly, '2026-03-04')).toBe('2026-03-11')
    })
  })

  describe('monthly on a date', () => {
    const fifth = fromAsanaRecurrence({ type: 'monthly', data: { date: 5, frequency: 1 } })

    it('advances to the 5th of next month', () => {
      expect(nextDueDate(fifth, '2026-11-05')).toBe('2026-12-05')
    })

    it('rolls over from December to January', () => {
      expect(nextDueDate(fifth, '2026-12-05')).toBe('2027-01-05')
    })

    it('clamps the 31st to month end and recovers in longer months', () => {
      const thirtyFirst: RecurrenceRule = { kind: 'monthly_date', interval: 1, dayOfMonth: 31 }
      expect(chain(thirtyFirst, '2027-01-31', 4)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
    })

    it('clamps to Feb 29 in a leap year', () => {
      const thirtyFirst: RecurrenceRule = { kind: 'monthly_date', interval: 1, dayOfMonth: 31 }
      expect(nextDueDate(thirtyFirst, '2028-01-31')).toBe('2028-02-29')
      const thirtieth: RecurrenceRule = { kind: 'monthly_date', interval: 1, dayOfMonth: 30 }
      expect(nextDueDate(thirtieth, '2026-01-30')).toBe('2026-02-28')
    })

    it('handles a multi-month frequency across a year boundary', () => {
      const quarterly: RecurrenceRule = { kind: 'monthly_date', interval: 3, dayOfMonth: 5 }
      expect(chain(quarterly, '2026-11-05', 2)).toEqual(['2027-02-05', '2027-05-05'])
    })
  })

  describe('monthly on the nth weekday', () => {
    const lastFriday = fromAsanaRecurrence({
      type: 'monthly',
      data: { days_of_week: [5], nth_weekday: 5, frequency: 1 },
    })

    it('finds the last Friday in a month with 5 Fridays', () => {
      // October 2026 has Fridays 2, 9, 16, 23, 30.
      expect(nextDueDate(lastFriday, '2026-09-25')).toBe('2026-10-30')
    })

    it('finds the last Friday in a month with 4 Fridays', () => {
      // November 2026 has Fridays 6, 13, 20, 27.
      expect(nextDueDate(lastFriday, '2026-10-30')).toBe('2026-11-27')
    })

    it('rolls over from December (4 Fridays) to January (5 Fridays)', () => {
      expect(nextDueDate(lastFriday, '2026-12-25')).toBe('2027-01-29')
    })

    it('chains across months with 4 and 5 occurrences', () => {
      expect(chain(lastFriday, '2026-12-25', 4)).toEqual(['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30'])
    })

    it('finds the first Sunday', () => {
      const firstSunday = fromAsanaRecurrence({
        type: 'monthly',
        data: { days_of_week: [0], nth_weekday: 1, frequency: 1 },
      })
      expect(nextDueDate(firstSunday, '2026-12-06')).toBe('2027-01-03')
      // February 2026 starts on a Sunday.
      expect(nextDueDate(firstSunday, '2026-01-04')).toBe('2026-02-01')
    })

    it('finds the second Sunday', () => {
      const secondSunday = fromAsanaRecurrence({
        type: 'monthly',
        data: { days_of_week: [0], nth_weekday: 2, frequency: 1 },
      })
      expect(nextDueDate(secondSunday, '2026-12-13')).toBe('2027-01-10')
      expect(nextDueDate(secondSunday, '2026-01-11')).toBe('2026-02-08')
    })

    it('finds the fourth weekday', () => {
      const fourthThursday: RecurrenceRule = { kind: 'monthly_weekday', interval: 1, weekday: 4, nth: 4 }
      expect(nextDueDate(fourthThursday, '2026-10-22')).toBe('2026-11-26')
    })

    it('handles a multi-month frequency', () => {
      const rule: RecurrenceRule = { kind: 'monthly_weekday', interval: 2, weekday: 5, nth: 'last' }
      expect(nextDueDate(rule, '2026-11-27')).toBe('2027-01-29')
    })
  })

  describe('yearly', () => {
    const march31 = fromAsanaRecurrence({ type: 'yearly', data: { date: 31, month: 2 } })

    it('advances to March 31 of the next year', () => {
      expect(nextDueDate(march31, '2026-03-31')).toBe('2027-03-31')
    })

    it('rolls a December date into the next year', () => {
      const dec31: RecurrenceRule = { kind: 'yearly', interval: 1, month: 12, dayOfMonth: 31 }
      expect(nextDueDate(dec31, '2026-12-31')).toBe('2027-12-31')
    })

    it('clamps Feb 29 in non-leap years and restores it in leap years', () => {
      const feb29 = fromAsanaRecurrence({ type: 'yearly', data: { date: 29, month: 1 } })
      expect(chain(feb29, '2024-02-29', 4)).toEqual(['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29'])
    })

    it('treats century years correctly', () => {
      const feb29: RecurrenceRule = { kind: 'yearly', interval: 1, month: 2, dayOfMonth: 29 }
      expect(nextDueDate(feb29, '2099-02-28')).toBe('2100-02-28') // 2100 is not a leap year
      expect(nextDueDate(feb29, '1999-02-28')).toBe('2000-02-29') // 2000 is
    })

    it('honours a multi-year frequency', () => {
      const rule: RecurrenceRule = { kind: 'yearly', interval: 2, month: 3, dayOfMonth: 31 }
      expect(nextDueDate(rule, '2026-03-31')).toBe('2028-03-31')
    })
  })

  it('rejects a malformed date', () => {
    const rule: RecurrenceRule = { kind: 'monthly_date', interval: 1, dayOfMonth: 5 }
    expect(() => nextDueDate(rule, '2026-2-5')).toThrow()
    expect(() => nextDueDate(rule, '2026-02-30')).toThrow()
    expect(() => nextDueDate(rule, '2026-02-05T00:00:00Z')).toThrow()
  })
})

describe('describeRecurrence', () => {
  it.each<[RecurrenceRule, string]>([
    [{ kind: 'never' }, 'Does not repeat'],
    [{ kind: 'weekly', interval: 2, daysOfWeek: [3] }, 'Every 2 weeks on Wednesday'],
    [{ kind: 'weekly', interval: 1, daysOfWeek: [3] }, 'Weekly on Wednesday'],
    [{ kind: 'weekly', interval: 1, daysOfWeek: [1, 3, 5] }, 'Weekly on Monday, Wednesday and Friday'],
    [{ kind: 'monthly_date', interval: 1, dayOfMonth: 5 }, 'Monthly on the 5th'],
    [{ kind: 'monthly_date', interval: 1, dayOfMonth: 1 }, 'Monthly on the 1st'],
    [{ kind: 'monthly_date', interval: 1, dayOfMonth: 22 }, 'Monthly on the 22nd'],
    [{ kind: 'monthly_date', interval: 3, dayOfMonth: 11 }, 'Every 3 months on the 11th'],
    [{ kind: 'monthly_weekday', interval: 1, weekday: 5, nth: 'last' }, 'Monthly on the last Friday'],
    [{ kind: 'monthly_weekday', interval: 1, weekday: 0, nth: 1 }, 'Monthly on the first Sunday'],
    [{ kind: 'monthly_weekday', interval: 1, weekday: 0, nth: 2 }, 'Monthly on the second Sunday'],
    [{ kind: 'yearly', interval: 1, month: 3, dayOfMonth: 31 }, 'Yearly on March 31'],
    [{ kind: 'yearly', interval: 2, month: 2, dayOfMonth: 29 }, 'Every 2 years on February 29'],
  ])('%j -> %s', (rule, label) => {
    expect(describeRecurrence(rule)).toBe(label)
  })
})
