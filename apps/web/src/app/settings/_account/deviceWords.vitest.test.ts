import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALERT_CLASS_META, inQuietHours } from '@/lib/notifications/browser-notifications'
import { deviceOf, outcomeOf, PASSWORD_MIN, placeOf } from './deviceWords'

describe('my account', () => {
  it('names a device the way a person does', () => {
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')).toEqual({ words: 'Chrome on Mac', phone: false })
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toEqual({ words: 'Safari on iPhone', phone: true })
    expect([deviceOf(null).words, deviceOf('Chrome 126 on macOS').words]).toEqual(['Unknown device', 'Chrome on Mac'])
    expect([placeOf({ ipCity: 'Vicenza', ipCountry: 'IT', ipAddress: null }), placeOf({ ipCity: null, ipCountry: null, ipAddress: null })]).toEqual(['Vicenza, IT', 'Place not known'])
    expect([outcomeOf('success').words, outcomeOf('something_new').words]).toEqual(['Signed in', 'something new'])
  })
  it('quiet hours go over midnight, and the same two times are no quiet hours', () => {
    const at = (h: number, m = 0) => new Date(2027, 0, 7, h, m), night = { from: '22:00', to: '07:00' }
    expect([inQuietHours(night, at(23)), inQuietHours(night, at(6, 59)), inQuietHours(night, at(7)), inQuietHours(night, at(12)), inQuietHours({ from: '13:00', to: '14:00' }, at(13, 30)), inQuietHours({ from: '08:00', to: '08:00' }, at(8)), inQuietHours(null, at(2))]).toEqual([true, true, false, false, true, false, false])
  })
  it('the window says the length that the server asks for', () => {
    const server = readFileSync(join(__dirname, '../../../../../api/src/lib/auth/password.ts'), 'utf8')
    expect(Number(/MIN_PASSWORD_LENGTH = (\d+)/.exec(server)?.[1])).toBe(PASSWORD_MIN)
  })
  it('every switch of "My alerts" is fired by a page: five stood there that nothing ever sent', () => {
    const src = join(__dirname, '../../..'), callers = ['components/sign-in/SignInBar.tsx', 'components/dashboard/GlobalDlqBanner.tsx', 'components/dashboard/GlobalAccountHealthBanner.tsx', 'components/dashboard/CompetitiveAlertWatcher.tsx'].map((f) => readFileSync(join(src, f), 'utf8')).join('\n')
    for (const kind of Object.keys(ALERT_CLASS_META)) expect({ kind, fired: callers.includes(`'${kind}'`) }).toEqual({ kind, fired: true })
  })
})
