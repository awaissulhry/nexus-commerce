import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { asked, doneWords, heldWords, type MyMail } from './myMailsModel'

const one = (over: Partial<MyMail> = {}): MyMail => ({ id: 'orders', label: 'New orders', words: '', mail: false, forMe: true, ask: false, ...over })
it('🔴 an old choice is asked about and never shown as on', () => {
  expect(asked({ mailsLeave: true, items: [one(), one({ id: 'returns', ask: true })] }).map((x) => x.id)).toEqual(['returns'])
  expect([heldWords(one()), heldWords(one({ forMe: false }))]).toEqual([null, 'You may not see this in Nexus, so it cannot be mailed to you'])
  expect(doneWords(one(), true)).toBe('“New orders” comes by mail from now on.')
})
it('🔴 the page says no more that Nexus does not send them yet', () => {
  const page = readFileSync(new URL('./AlertsPage.tsx', import.meta.url), 'utf8')
  expect(page).toContain('<MyMails />')
  expect(page).not.toMatch(/does not send them yet|NotInUse/)
})
