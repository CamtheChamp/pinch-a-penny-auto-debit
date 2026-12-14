import {
  addDays,
  buildSnippet,
  completeTask,
  dueStatus,
  escapeLike,
  formatDue,
  groupMyTasks,
  isAttachmentPathFor,
  isRecurrenceRule,
  isYmd,
  parseSearchFilters,
  resolveDuePreset,
  searchTerms,
  storeDayStartIso,
  planSearch,
  positionAtEnd,
  positionBetween,
  todayInStoreTz,
  validateTaskPatch,
  type TaskRecord,
} from '../lib/tasks'

const WS = '11111111-1111-4111-8111-111111111111'
const TASK = '22222222-2222-4222-8222-222222222222'
const ME = '33333333-3333-4333-8333-333333333333'

function task(over: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: TASK,
    workspace_id: WS,
    project_id: '44444444-4444-4444-8444-444444444444',
    section_id: '55555555-5555-4555-8555-555555555555',
    parent_task_id: null,
    title: 'Sales Tax Due',
    notes: 'File on the portal',
    assignee_member_id: ME,
    due_on: '2026-12-05',
    completed_at: null,
    completed_by_member_id: null,
    recurrence: null,
    is_pinned: false,
    position: 2048,
    created_by_member_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

describe('dates', () => {
  it('todayInStoreTz uses Florida time, not UTC', () => {
    // 02:30 UTC on Dec 15 is still Dec 14 in Florida.
    expect(todayInStoreTz(new Date('2026-12-15T02:30:00Z'))).toBe('2026-12-14')
    expect(todayInStoreTz(new Date('2026-12-15T16:00:00Z'))).toBe('2026-12-15')
  })

  it('addDays crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
  })

  it('dueStatus buckets relative to today', () => {
    const today = '2026-12-14'
    expect(dueStatus(null, today)).toBeNull()
    expect(dueStatus('2026-12-13', today)).toBe('overdue')
    expect(dueStatus('2026-12-14', today)).toBe('today')
    expect(dueStatus('2026-12-15', today)).toBe('tomorrow')
    expect(dueStatus('2026-12-21', today)).toBe('this_week')
    expect(dueStatus('2026-12-22', today)).toBe('later')
  })

  it('formatDue gives short labels', () => {
    const today = '2026-12-14' // a Monday
    expect(formatDue('2026-12-14', today)).toBe('Today')
    expect(formatDue('2026-12-15', today)).toBe('Tomorrow')
    expect(formatDue('2026-12-13', today)).toBe('Yesterday')
    expect(formatDue('2026-12-18', today)).toBe('Fri')
    expect(formatDue('2026-12-30', today)).toBe('Dec 30')
    expect(formatDue('2027-01-07', today)).toBe('Jan 7, 2027')
  })

  it('isYmd rejects impossible dates', () => {
    expect(isYmd('2028-02-29')).toBe(true)
    expect(isYmd('2027-02-29')).toBe(false)
    expect(isYmd('2026-13-01')).toBe(false)
    expect(isYmd('12/14/2026')).toBe(false)
  })
})

describe('groupMyTasks', () => {
  it('puts each task in the right bucket, sorted by due date then title', () => {
    const today = '2026-12-14'
    const g = groupMyTasks(
      [
        { title: 'b later', due_on: '2027-03-01' },
        { title: 'overdue 2', due_on: '2026-12-01' },
        { title: 'overdue 1', due_on: '2026-11-20' },
        { title: 'today', due_on: '2026-12-14' },
        { title: 'soon', due_on: '2026-12-16' },
        { title: 'z none', due_on: null },
        { title: 'a none', due_on: null },
      ],
      today,
    )
    expect(g.overdue.map((t) => t.title)).toEqual(['overdue 1', 'overdue 2'])
    expect(g.today.map((t) => t.title)).toEqual(['today'])
    expect(g.upcoming.map((t) => t.title)).toEqual(['soon'])
    expect(g.later.map((t) => t.title)).toEqual(['b later'])
    expect(g.no_date.map((t) => t.title)).toEqual(['a none', 'z none'])
  })
})

describe('positions', () => {
  it('positionBetween handles every neighbour combination', () => {
    expect(positionBetween(1024, 2048)).toBe(1536)
    expect(positionBetween(1024, null)).toBe(2048)
    expect(positionBetween(null, 1024)).toBe(0)
    expect(positionBetween(undefined, undefined)).toBe(0)
  })
  it('positionAtEnd appends', () => {
    expect(positionAtEnd([])).toBe(1024)
    expect(positionAtEnd([5, 3000, 12])).toBe(4024)
  })
})

describe('completeTask', () => {
  const now = new Date('2026-12-14T15:00:00Z')

  it('just completes a one-off task', () => {
    const r = completeTask(task(), ME, now)
    expect(r.update).toEqual({ completed_at: now.toISOString(), completed_by_member_id: ME })
    expect(r.nextOccurrence).toBeNull()
  })

  it('creates the next copy of a monthly task (Sales Tax Due on the 5th)', () => {
    const rule = { kind: 'monthly_date' as const, interval: 1, dayOfMonth: 5 }
    const r = completeTask(task({ recurrence: rule }), ME, now)
    expect(r.nextOccurrence).toMatchObject({
      workspace_id: WS,
      title: 'Sales Tax Due',
      notes: 'File on the portal',
      assignee_member_id: ME,
      due_on: '2027-01-05',
      recurrence: rule,
      completed_at: null,
      created_by_member_id: ME,
    })
  })

  it('uses the last Friday rule for monthly weekday tasks', () => {
    const rule = { kind: 'monthly_weekday' as const, interval: 1, weekday: 5 as const, nth: 'last' as const }
    const r = completeTask(task({ recurrence: rule, due_on: '2026-12-25' }), ME, now)
    expect(r.nextOccurrence?.due_on).toBe('2027-01-29')
  })

  it('counts from today when a repeating task has no due date', () => {
    const rule = { kind: 'weekly' as const, interval: 2, daysOfWeek: [3 as const] }
    const r = completeTask(task({ recurrence: rule, due_on: null }), ME, now, '2026-12-14')
    expect(r.nextOccurrence?.due_on).toBe('2026-12-16')
  })

  it('treats a "never" rule as one-off', () => {
    expect(completeTask(task({ recurrence: { kind: 'never' } }), ME, now).nextOccurrence).toBeNull()
  })
})

describe('planSearch', () => {
  it('uses substring search for phone numbers and addresses', () => {
    expect(planSearch(' 383-9071 ')).toEqual({ fullText: null, like: '%383-9071%' })
    expect(planSearch('1061 Arrington')).toEqual({ fullText: null, like: '%1061 Arrington%' })
  })
  it('uses full text plus substring for word queries', () => {
    expect(planSearch('heater warranty')).toEqual({ fullText: 'heater warranty', like: '%heater warranty%' })
  })
  it('ignores queries that are too short', () => {
    expect(planSearch('a')).toBeNull()
    expect(planSearch('   ')).toBeNull()
  })
  it('escapes LIKE wildcards and strips PostgREST separators', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\')
    expect(planSearch('Smith, (PM)')?.like).toBe('%Smith   PM%')
  })
})

describe('validateTaskPatch', () => {
  it('passes only whitelisted fields', () => {
    const r = validateTaskPatch({ title: 'x', workspace_id: 'evil', project_id: 'evil', created_by_member_id: 'evil' })
    expect(r).toEqual({ ok: true, changes: { title: 'x' }, complete: undefined })
  })
  it('reports completion separately', () => {
    expect(validateTaskPatch({ completed: true })).toEqual({ ok: true, changes: {}, complete: true })
  })
  it('validates types', () => {
    expect(validateTaskPatch({ due_on: '2026-02-30' }).ok).toBe(false)
    expect(validateTaskPatch({ assignee_member_id: 'bob' }).ok).toBe(false)
    expect(validateTaskPatch({ position: 'top' }).ok).toBe(false)
    expect(validateTaskPatch({ recurrence: { kind: 'weekly', interval: 1, daysOfWeek: [] } }).ok).toBe(false)
    expect(validateTaskPatch({}).ok).toBe(false)
    expect(validateTaskPatch(null).ok).toBe(false)
  })
  it('allows clearing fields and stores a "never" rule as null', () => {
    expect(validateTaskPatch({ due_on: null, assignee_member_id: null, recurrence: { kind: 'never' } })).toEqual({
      ok: true,
      changes: { due_on: null, assignee_member_id: null, recurrence: null },
      complete: undefined,
    })
  })
})

describe('isRecurrenceRule', () => {
  it('accepts every supported shape', () => {
    expect(isRecurrenceRule({ kind: 'weekly', interval: 2, daysOfWeek: [3] })).toBe(true)
    expect(isRecurrenceRule({ kind: 'monthly_date', interval: 1, dayOfMonth: 31 })).toBe(true)
    expect(isRecurrenceRule({ kind: 'monthly_weekday', interval: 1, weekday: 5, nth: 'last' })).toBe(true)
    expect(isRecurrenceRule({ kind: 'yearly', interval: 1, month: 3, dayOfMonth: 31 })).toBe(true)
  })
  it('rejects malformed rules', () => {
    expect(isRecurrenceRule({ kind: 'daily', interval: 1 })).toBe(false)
    expect(isRecurrenceRule({ kind: 'monthly_date', interval: 0, dayOfMonth: 5 })).toBe(false)
    expect(isRecurrenceRule({ kind: 'monthly_weekday', interval: 1, weekday: 7, nth: 1 })).toBe(false)
    expect(isRecurrenceRule({ kind: 'yearly', interval: 1, month: 13, dayOfMonth: 1 })).toBe(false)
  })
})

describe('isAttachmentPathFor', () => {
  it('only accepts a file directly inside this workspace/task folder', () => {
    expect(isAttachmentPathFor(`${WS}/${TASK}/abc-photo.jpg`, WS, TASK)).toBe(true)
    expect(isAttachmentPathFor(`${WS}/${TASK}/`, WS, TASK)).toBe(false)
    expect(isAttachmentPathFor(`${WS}/other-task/abc.jpg`, WS, TASK)).toBe(false)
    expect(isAttachmentPathFor(`other-ws/${TASK}/abc.jpg`, WS, TASK)).toBe(false)
    expect(isAttachmentPathFor(`${WS}/${TASK}/../x.jpg`, WS, TASK)).toBe(false)
    expect(isAttachmentPathFor(`${WS}/${TASK}/sub/x.jpg`, WS, TASK)).toBe(false)
    expect(isAttachmentPathFor(42, WS, TASK)).toBe(false)
  })
})

describe('parseSearchFilters', () => {
  const parse = (qs: string) => parseSearchFilters(new URLSearchParams(qs))
  it('applies defaults', () => {
    const r = parse('')
    expect(r.ok && r.filters).toMatchObject({ status: 'all', subtask: 'include', sort: 'modified', limit: 25, offset: 0, projectIds: [] })
  })
  it('defaults to relevance sort with text', () => {
    const r = parse('q=%20%20smith%20%20pool')
    expect(r.ok && r.filters.q).toBe('smith pool')
    expect(r.ok && r.filters.sort).toBe('relevance')
  })
  it('accepts combined valid filters', () => {
    const r = parse(`project_id=${WS},${TASK}&assignee=me&follower=${TASK}&status=open&due=overdue&created_from=2026-01-05&has_attachments=false&is_subtask=only&sort=due&limit=500&offset=10`)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.filters.projectIds).toEqual([WS, TASK])
      expect(r.filters.assignee).toBe('me')
      expect(r.filters.hasAttachments).toBe(false)
      expect(r.filters.limit).toBe(100)
      expect(r.filters.offset).toBe(10)
    }
  })
  it.each([
    'project_id=nope', 'assignee=bob', 'created_by=none', 'status=done', 'due=soon', 'due_from=2026-02-30',
    'is_subtask=maybe', 'sort=random', 'has_attachments=yes', 'limit=0', 'limit=abc', 'offset=-1', 'section_id=1',
  ])('rejects %s', (qs) => {
    expect(parse(qs).ok).toBe(false)
  })
})

describe('resolveDuePreset', () => {
  it('overdue ends yesterday and is open only', () => {
    expect(resolveDuePreset('overdue', '2026-06-10')).toEqual({ from: null, to: '2026-06-09', noDate: false, openOnly: true })
  })
  it('this_week runs through Sunday', () => {
    // 2026-06-10 is a Wednesday
    expect(resolveDuePreset('this_week', '2026-06-10').to).toBe('2026-06-14')
    expect(resolveDuePreset('this_week', '2026-06-14').to).toBe('2026-06-14')
  })
  it('no_date flags null due dates', () => {
    expect(resolveDuePreset('no_date', '2026-06-10').noDate).toBe(true)
  })
})

describe('storeDayStartIso', () => {
  it('uses EDT in summer and EST in winter', () => {
    expect(storeDayStartIso('2026-07-01')).toBe('2026-07-01T04:00:00.000Z')
    expect(storeDayStartIso('2026-01-15')).toBe('2026-01-15T05:00:00.000Z')
  })
})

describe('search terms and snippets', () => {
  it('splits words but keeps digit queries whole', () => {
    expect(searchTerms('Smith, pool!')).toEqual(['Smith', 'pool'])
    expect(searchTerms('407-383-9071')).toEqual(['407-383-9071'])
    expect(searchTerms('a')).toEqual([])
  })
  it('builds a snippet around the match', () => {
    const text = 'x'.repeat(200) + ' call Smith about the filter ' + 'y'.repeat(200)
    const s = buildSnippet(text, ['smith'])!
    expect(s).toContain('Smith')
    expect(s.startsWith('…') && s.endsWith('…')).toBe(true)
    expect(s.length).toBeLessThan(200)
  })
  it('returns the start of the text when nothing matches, null when empty', () => {
    expect(buildSnippet('short note', ['zzz'])).toBe('short note')
    expect(buildSnippet('  ', ['a'])).toBeNull()
  })
})
