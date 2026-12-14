import { isAccountingPath, isAllowedEmail, parseEmailOtpType, postSignInPath, isApiPath } from '../lib/access'

describe('isAllowedEmail', () => {
  it('matches case-insensitively and trims', () => {
    expect(isAllowedEmail('  Boss@Example.com ', 'a@x.com, boss@example.com')).toBe(true)
    expect(isAllowedEmail('nobody@example.com', 'a@x.com, boss@example.com')).toBe(false)
  })
  it('falls back to the owner only when the list is empty', () => {
    expect(isAllowedEmail('pcameronwhite@gmail.com', '')).toBe(true)
    expect(isAllowedEmail('someone@else.com', '   ')).toBe(false)
  })
  it('ignores empty entries from trailing commas', () => {
    expect(isAllowedEmail('', 'a@x.com,')).toBe(false)
  })
})

describe('isAccountingPath', () => {
  it.each([
    '/', '/reports', '/reports/abc', '/reports/', '/mappings', '/settings', '/audit',
    '/api/upload', '/api/reports', '/api/reports/1', '/api/mappings/9', '/api/settings',
    '/api/qbo/connect', '/api/qbo/callback', '/api/qbo/push/1',
  ])('gates %s', (p) => expect(isAccountingPath(p)).toBe(true))

  it.each([
    '/tasks', '/tasks/123', '/login', '/auth/callback', '/eula', '/privacy',
    '/api/tasks', '/reportsx', '/api/qbox', '/settingsfoo',
  ])('does not gate %s', (p) => expect(isAccountingPath(p)).toBe(false))
})

describe('isApiPath', () => {
  it('detects api routes', () => {
    expect(isApiPath('/api/reports')).toBe(true)
    expect(isApiPath('/apiary')).toBe(false)
  })
})

describe('parseEmailOtpType', () => {
  it('accepts known email link types only', () => {
    expect(parseEmailOtpType('email')).toBe('email')
    expect(parseEmailOtpType('magiclink')).toBe('magiclink')
    expect(parseEmailOtpType('sms')).toBeNull()
    expect(parseEmailOtpType(null)).toBeNull()
  })
})

describe('postSignInPath', () => {
  it('sends task-only users to /tasks', () => {
    expect(postSignInPath(true)).toBe('/reports')
    expect(postSignInPath(false)).toBe('/tasks')
  })
})
