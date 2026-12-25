/** F2 — the red bar on every page: what it says when a shop's sign-in ended, and to whom it offers the repair. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { endedWhen, keepState, signInStateOf, signInWords, stateKept, type EndedSignIn, type SignInState } from './signInModel'

/** A winter moment on the shop's clock (UTC + 1). */
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(Date.UTC(y, mo - 1, d, h - 1, mi))
const NOW = at(2026, 12, 24, 9, 12)
const ended = (data: Partial<EndedSignIn> = {}): EndedSignIn => ({ accountId: 'a1', channel: 'EBAY', channelName: 'eBay', accountName: 'Main shop', endedAt: at(2026, 12, 24, 8, 20).toISOString(), waiting: 64, ownedElsewhere: false, ...data })
const state = (rows: EndedSignIn[], data: Partial<SignInState> = {}): SignInState => ({ ended: rows, canRepair: true, whoCan: [], ...data })

describe('the red bar', () => {
  it('one shop: when, what waits, and one button that opens its sign-in', () => {
    expect(signInWords(state([ended()]), NOW)).toEqual({
      title: 'eBay sign-in ended today at 08:20.', effect: '64 changes wait. New orders do not come in.', who: null,
      action: { label: 'Sign in again', href: '/channels?reconnect=a1' },
    })
  })
  it('one account of two on the same channel: by its name, and only its orders', () => {
    expect(signInWords(state([ended({ accountName: 'Outlet', othersWork: true })]), NOW)).toMatchObject({ title: 'eBay (Outlet) sign-in ended today at 08:20.', effect: '64 changes wait. Its new orders do not come in.' })
  })
  it('no bar while all shops work, or before the first answer', () => {
    expect(signInWords(state([]), NOW)).toBeNull()
    expect(signInWords(null, NOW)).toBeNull()
  })
  it('one change is one; none is not said', () => {
    expect(signInWords(state([ended({ waiting: 1 })]), NOW)?.effect).toBe('1 change waits. New orders do not come in.')
    expect(signInWords(state([ended({ waiting: 0 })]), NOW)?.effect).toBe('New orders do not come in.')
  })
  it('a person who may not repair it reads who can, and gets no button', () => {
    expect(signInWords(state([ended()], { canRepair: false, whoCan: ['Olga Owner', 'Adam Admin'] }), NOW)).toMatchObject({ who: 'Olga Owner or Adam Admin can sign in again.', action: null })
    expect(signInWords(state([ended()], { canRepair: false }), NOW)?.who).toBe('An owner of this business can sign in again.')
  })
  it('an account of another business: no button here, whatever the person may do', () => {
    expect(signInWords(state([ended({ ownedElsewhere: true })]), NOW)).toMatchObject({ who: 'The business that owns the account can sign in again.', action: null })
  })
  it('two shops in one bar; two accounts of one channel by their names', () => {
    expect(signInWords(state([ended(), ended({ accountId: 'a2', channel: 'ETSY', channelName: 'Etsy', waiting: 1236 })]), NOW)).toMatchObject({
      title: '2 sign-ins ended: eBay, Etsy.', effect: '1,300 changes wait. New orders do not come in.', action: { label: 'Open Channels', href: '/channels' },
    })
    expect(signInWords(state([ended(), ended({ accountId: 'a2', accountName: 'Outlet' })]), NOW)?.title).toBe('2 sign-ins ended: eBay (Main shop), eBay (Outlet).')
    // A long name is short in the bar, and a long list says how many more: on a phone the bar took a third of the page.
    const long = signInWords(state([ended({ accountName: 'Motorradbekleidung und Zubehör Süddeutschland', othersWork: true })]), NOW)!.title
    expect(long).toBe('eBay (Motorradbekleidung und Zubehör…) sign-in ended today at 08:20.')
    expect(signInWords(state(['a', 'b', 'c', 'd', 'e'].map((id) => ended({ accountId: id, accountName: id }))), NOW)?.title).toBe('5 sign-ins ended: eBay (a), eBay (b), eBay (c) and 2 more.')
  })
  it('the day in words', () => {
    expect(endedWhen(at(2026, 12, 23, 23, 5).toISOString(), NOW)).toBe('yesterday at 23:05')
    expect(endedWhen(at(2026, 12, 1, 8, 20).toISOString(), NOW)).toBe('on 1 Dec at 08:20')
    expect(endedWhen(at(2025, 12, 1, 8, 20).toISOString(), NOW)).toBe('on 1 Dec 2025 at 08:20')
  })
  it('after a reload it stands there at once, from what the browser knew; never from something old or broken', () => {
    const now = NOW.getTime(), known = state([ended()])
    expect(stateKept(keepState(known, now), now + 5_000)).toEqual(known)
    expect(stateKept(keepState(known, now), now + 61 * 60_000)).toBeNull()
    expect(stateKept(keepState(known, now + 60_000), now)).toBeNull()
    for (const text of [null, '', '{', 'null', '{"at":1}', '{"at":"x","state":{"ended":[]}}']) expect(stateKept(text, now)).toBeNull()
  })
  it('an answer that is not one changes nothing', () => {
    expect(signInStateOf({ error: 'x' })).toBeNull()
    expect(signInStateOf({ ended: [] })).toEqual({ ended: [], canRepair: false, whoCan: [] })
  })
})

describe('where it stands', () => {
  const shell = readFileSync(join(process.cwd(), 'src/components/layout/AppShell.tsx'), 'utf8')
  it('at the same place on every page: right under the top bar, over the menu too, so the menu never jumps from page to page', () => {
    const [bare, ...rest] = shell.slice(shell.indexOf('if (noChrome) {')).split('if (noRail) {')
    expect(bare).not.toContain('<SignInBar')
    expect(rest.join('').match(/<AppTopBar \/>\s*<SignInBar \/>/g)).toHaveLength(2)
    expect(rest.join('').match(/<SignInBar/g)).toHaveLength(2)
  })
})
