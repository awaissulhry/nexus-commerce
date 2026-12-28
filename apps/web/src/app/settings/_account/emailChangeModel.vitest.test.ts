import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isIdentityPath } from '@/lib/workspaces/paths'
import { TEAM } from '../../_outside/teamWords'
import { emailHeld, waitsWords } from './emailChangeModel'

const file = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const good = { mail: ' New@shop.example ', password: 'x', code: '' }
describe('change your e-mail', () => {
  it('holds the button until all is there, and says what is missing', () => {
    expect(emailHeld({ mail: '', password: '', code: '' }, 'a@shop.example', false)).toBe('Type the new e-mail first')
    for (const mail of ['nobody', 'a@b', 'a@b.example, c@d.example', 'Name <a@b.example>']) expect(emailHeld({ ...good, mail }, 'a@shop.example', false)).toBe('This is not an e-mail address yet')
    expect(emailHeld(good, 'new@SHOP.example', false)).toBe('This is your e-mail already')
    expect(emailHeld({ ...good, password: '' }, 'a@shop.example', false)).toBe('Type your password')
    expect(emailHeld(good, 'a@shop.example', false)).toBeNull()
    expect(emailHeld(good, 'a@shop.example', true)).toBe('Type the 6 numbers')
    expect(emailHeld({ ...good, code: '123456' }, 'a@shop.example', true)).toBeNull()
  })
  it('says where a link waits', () => {
    expect(waitsWords(null, () => '')).toBe('You sign in with it.')
    expect(waitsWords({ mail: 'n@shop.example', until: '2026-12-28T10:00:00Z' }, () => 'today 11:00')).toBe('You sign in with it. A link waits at n@shop.example until today 11:00.')
  })
  it('🔴 the page of the link opens without a sign-in and without a business, and asks for a press', () => {
    expect(isIdentityPath('/confirm-email')).toBe(true)
    const page = file('../../confirm-email/ConfirmEmail.tsx')
    // Reading the link (a mail program may do that by itself) never uses it up.
    expect(page.split('useEffect(')[1].split(']')[0]).toMatch(/void read\(\)/)
    expect(page.match(/post\('confirm'\)/g)).toHaveLength(1)
    expect(file('../../confirm-email/page.tsx')).toMatch(/no-referrer/)
    for (const lang of ['en', 'it'] as const) expect(Object.keys(TEAM[lang].address)).toEqual(Object.keys(TEAM.en.address))
  })
  it('🔴 nothing says any more that the e-mail cannot be changed', () => expect(file('./MyAccount.tsx')).not.toMatch(/cannot change it yet/))
})
