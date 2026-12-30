import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { signedInFrame } from './fixtures'
import { phoneHead } from './phone-head'
import { backPathOf, phoneFrameOn, phoneNavOf, phonePageOf, undoShownOn, usedShownOn } from './phone-nav'
import { DEPARTMENT_TONES } from '../../lib/department/model'
import { BasketScanView } from '../scan/view/BasketScanView'
import { FloorFrameView, saysOwnCall } from './view/FloorFrameView'

/**
 * owb-fl-lm1 (look match; P/floor.js floorApp) — the phone's floor frame: which pages the bar holds for a worker and a team leader (owr-s5-3:
 * no Chat while the site's floor chat is OFF; Chat before Me, with the device's unread, while it is ON), which page a path marks, Back, where the phone frame stands at all (a PHONE of the basket world; never a tablet,
 * sign-in or the notice), and the head drawn in both languages: the department's pill, the person's letters, the language, the bar.
 */

const SCAN = ['production.scan', 'floor.work']

describe('the phone frame stands on a device of the basket world only', () => {
  it('a PHONE of a person who scans, signed in, on any floor page but sign-in, the notice, enrolment and the line TV', () => {
    const on = (path: string, extra: Partial<Parameters<typeof phoneFrameOn>[0]> = {}) => phoneFrameOn({ mode: 'PHONE', signedIn: true, pinMustChange: false, permissions: SCAN, path, ...extra })
    expect(['/floor', '/floor/scan', '/floor/me', '/floor/board', '/floor/chains', '/floor/basket/B-0405', '/floor/myday', '/floor/sync'].every((path) => on(path))).toBe(true)
    expect(['/floor/sign-in', '/floor/notice', '/floor/enrol', '/floor/display'].some((path) => on(path))).toBe(false)
    // owr-s5-4 (R6 D8): a tablet with no production station (no station's mode, a warehouse) keeps today's frame; a production
    // station's tablet takes it on its basket pages (frame/tablet.vitest.test.ts holds that side).
    expect(on('/floor', { mode: 'STATION' })).toBe(false)
    expect(on('/floor', { mode: 'STATION', stationMode: 'warehouse' })).toBe(false)
    expect(on('/floor', { mode: 'STATION', stationMode: 'sewing' })).toBe(true)
    expect(on('/floor', { signedIn: false })).toBe(false)
    expect(on('/floor', { pinMustChange: true })).toBe(false)
    expect(on('/floor', { permissions: ['floor.work'] })).toBe(false)
  })
})

describe('the bar: Baskets · Scan · Me for a worker, Baskets · Board · Scan · Me for a team leader, no Chat while the gate is OFF', () => {
  it('a worker: the bar and the tab row; Chains in the tab row only when the device stands on a chain', () => {
    const nav = phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null })
    expect(nav.bar).toEqual(['home', 'scan', 'me'])
    expect(nav.tabs).toEqual(['home', 'scan', 'me'])
    expect(phoneNavOf({ leader: false, onChain: true, path: '/floor', from: null }).tabs).toEqual(['home', 'scan', 'chains', 'me'])
    expect(nav.current).toBe('home')
    expect(nav.back).toBe(false)
  })

  it('a team leader: Board in the bar, Baskets board and Chains in the tab row', () => {
    const nav = phoneNavOf({ leader: true, onChain: false, path: '/floor/board', from: null })
    expect(nav.bar).toEqual(['home', 'board', 'scan', 'me'])
    expect(nav.tabs).toEqual(['home', 'board', 'scan', 'chains', 'me'])
    expect(nav.current).toBe('board')
    // owr-s5-3: the site's floor chat not ON (not read yet, or OFF) — no chat tab, today's bar.
    expect([...nav.bar, ...nav.tabs]).not.toContain('chat')
    expect(phoneNavOf({ leader: true, onChain: false, path: '/floor/board', from: null, chat: null }).tabs).not.toContain('chat')
    expect(nav.chatUnread).toBeUndefined()
  })

  it('owr-s5-3: the gate ON — Chat before Me in the bar and the tab row (P/floor.js:112), with the device\'s unread', () => {
    const worker = phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null, chat: 0 })
    expect(worker.bar).toEqual(['home', 'scan', 'chat', 'me'])
    expect(worker.tabs).toEqual(['home', 'scan', 'chat', 'me'])
    expect(worker.chatUnread).toBe(0)
    const leader = phoneNavOf({ leader: true, onChain: false, path: '/floor/chat', from: null, chat: 3 })
    expect(leader.bar).toEqual(['home', 'board', 'scan', 'chat', 'me'])
    expect(leader.tabs).toEqual(['home', 'board', 'scan', 'chains', 'chat', 'me'])
    expect(leader).toMatchObject({ current: 'chat', back: false, chatUnread: 3 })
    // A worker still has no Board (prototype isWorker); a chat open keeps the tab marked.
    expect(phoneNavOf({ leader: false, onChain: false, path: '/floor/chat?key=everybody', from: null, chat: 1 })).toMatchObject({ current: 'chat', back: false })
    expect(phoneNavOf({ leader: false, onChain: false, path: '/floor/chat', from: null, chat: 1 }).tabs).not.toContain('board')
  })

  it('a basket page marks the page it came from and shows Back there; another page shows Back and marks none', () => {
    const basket = phoneNavOf({ leader: true, onChain: false, path: '/floor/basket/B-0405', from: 'board' })
    expect(basket).toMatchObject({ current: 'board', back: true })
    expect(backPathOf('board')).toBe('/floor/board')
    expect(phoneNavOf({ leader: false, onChain: false, path: '/floor/basket/B-0405', from: 'board' }).current).toBe('home')
    expect(phoneNavOf({ leader: false, onChain: false, path: '/floor/myday', from: 'me' })).toMatchObject({ current: null, back: true })
    expect(backPathOf(null)).toBe('/floor')
    expect(phonePageOf('/floor/scan?code=1')).toBe('scan')
  })
})

describe('the Undo bar (row 24): not on Me, Scan and Chains; at the foot above the dock and the bar', () => {
  it('stands on the homes, the Board and a basket; never on Me, Scan or Chains', () => {
    expect(['/floor', '/floor/board', '/floor/basket/B-0405'].every(undoShownOn)).toBe(true)
    expect(['/floor/me', '/floor/scan', '/floor/chains', /* owr-s5-3, P/fsteps.js fundoBar */ '/floor/chat'].some(undoShownOn)).toBe(false)
  })
  it('"All used?" on a phone: on the basket list only; on a wider glass wherever the Undo bar stands', () => {
    expect(['/floor', '/floor/board', '/floor/basket/B-0405', '/floor/me'].map((path) => usedShownOn(path, true))).toEqual([true, false, false, false])
    expect(['/floor', '/floor/board', '/floor/basket/B-0405', '/floor/me'].map((path) => usedShownOn(path, false))).toEqual([true, true, true, false])
  })
})

describe('the head and the bar drawn', () => {
  afterEach(() => phoneHead.reset())
  const frame = (path: string, leader = false) => ({ ...signedInFrame('tile.baskets'), phone: { nav: phoneNavOf({ leader, onChain: false, path, from: null }), person: 'w-1' } })
  const draw = (locale: (typeof LOCALES)[number], model = frame('/floor')) =>
    renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(FloorFrameView, { frame: model }, 'job')))

  it('"All used?" on a phone is the first card of the page, never at the foot over it; on a wider glass it stands at the foot', () => {
    const words = { locale: 'en' as const, messages: messagesFor('en', ['floor', 'floor-basket', 'floor-issue', 'floor-warehouse']) }
    const lining = { itemId: 'i-1', itemColourId: null, name: 'Mesh lining', colour: null, uom: 'M', planned: '5.0000', quantity: '5.0000', byHide: false, hideIds: [], hides: [] }
    const used = { bundleId: 'b-1', code: 'BN-0405', personId: 'w-1', step: 'ask' as const, materials: [lining], gone: [], left: [], actId: null, busy: false, failed: null }
    const places = (usedInPage: boolean) => {
      const drawn = renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: { ...frame('/floor'), used, usedInPage } }, 'the page itself')))
      expect(drawn.split('Mesh lining')).toHaveLength(2)
      return drawn.indexOf('Mesh lining') < drawn.indexOf('the page itself')
    }
    expect([places(true), places(false)]).toEqual([true, false])
  })

  it('a report or a press that waits stands above the page, but on the pages about help below it: nothing pushes "Someone is hurt" down', () => {
    const words = { locale: 'en' as const, messages: messagesFor('en', ['floor', 'floor-incident', 'floor-warehouse']) }
    const at = (helpFirst: boolean, hurtHere: { number: string; waits: null; failed: boolean } | null = null) => {
      const press = { key: 'k', person: 'w-1', what: 'delivery' as const, id: 'd', path: '/floor/receive', name: 'PO-1', body: {}, typed: {}, at: '2030-01-01T00:00:00Z' }
      const model = { ...signedInFrame('tile.help'), helpFirst, hurtHere, presses: { waiting: [press], arrived: null }, unsent: { line: { what: 'report' as const, count: 1, id: 'key-1' }, arrived: null, opens: true } }
      const drawn = renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: model }, 'the page itself')))
      return ['the page itself', 'PO-1', 'Your report is not sent yet'].map((said) => drawn.indexOf(said))
    }
    for (const helpFirst of [true, false]) {
      const [page, press, report] = at(helpFirst)
      expect(Math.min(page!, press!, report!)).toBeGreaterThan(-1)
      expect([page! < press!, page! < report!], String(helpFirst)).toEqual([helpFirst, helpFirst])
    }
    // And where the red button stands because Help does not open without a network.
    const [page, press, report] = at(false, { number: '1122', waits: null, failed: false })
    expect([page! < press!, page! < report!]).toEqual([true, true])
    expect(readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')).toContain('helpFirst: ABOUT_HELP.has(pathname)')
  })

  it('their own call for a person hurt is on every page until it is closed: who has it, who comes, who is there; one tap opens it', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/case 'call-own':\s*followCall\(action\.callId\)\s*return router\.push\(HELP\)/)
    const words = { locale: 'en' as const, messages: messagesFor('en', ['floor', 'floor-basket', 'floor-chat', 'floor-calls', 'floor-tasks']) }
    const sentAt = new Date(Date.now() - 3 * 60_000).toISOString()
    const own = { id: 'c-1', status: 'SENT' as const, sentAt, place: 'SEW-01 · Sewing 1', heard: { at: 'FLOOR' as const, now: true, names: ['Tilde Demo'] }, seenBy: null, comers: [] }
    const tilde = (here: string | null) => [{ by: { kind: 'WORKER' as const, name: 'Tilde Demo' }, at: sentAt, here }]
    const at = (path: string, call: object | null, says = false, second: object | null = null) => {
      const nav = phoneNavOf({ leader: true, onChain: false, path, from: null, chat: 0 })
      const model = { ...signedInFrame('tile.baskets'), calls: { list: [], sent: {}, cards: {}, number: '1122', unsent: null, own: [...(call ? [{ ...own, ...call }] : []), ...(second ? [{ ...own, ...second }] : [])] }, phone: { nav, person: 'w-1' } }
      return renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: says ? saysOwnCall(model, 'c-1') : model }, 'the page itself'))).replace(/<!-- -->/g, '')
    }
    for (const path of ['/floor', '/floor/chat', '/floor/scan', '/floor/me', '/floor/board', '/floor/help']) {
      expect(at(path, {}), path).toMatch(/<button[^>]*>[^]*Help is called\. 3 min ago[^]*Nobody has answered yet\. Shout for help now, and call 1122\.[^]*Sent to Tilde Demo[^]*<\/button>[^]*the page itself/)
      expect(at(path, null), path).not.toContain('Help is called')
    }
    expect(at('/floor', { comers: tilde(null) })).toContain('Tilde Demo is coming, since 3 min. Not there yet.')
    expect(at('/floor', { comers: tilde(sentAt) })).toMatch(/data-tone="success"[^]*Tilde Demo is there\./)
    // Somebody else closed it: never silence.
    const nav = phoneNavOf({ leader: false, onChain: false, path: '/floor/me', from: null })
    const over = { ...signedInFrame('tile.me'), calls: { list: [], sent: {}, cards: {}, number: '1122', unsent: null, own: [], ownClosed: { id: 'c-1', by: 'OFFICE' as const } }, phone: { nav, person: 'w-1' } }
    expect(renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: over }, 'the page itself')))).toMatch(/data-tone="danger"[^]*The office closed this call\.[^]*Still hurt\? Press again\.[^]*the page itself/)
    // A call that names nobody, on a tablet of many: who is signed in now gets its card, and no line of the same call beside it.
    const twice = { ...signedInFrame('tile.me'), calls: { list: [{ id: 'c-1', status: 'SENT', type: { code: 'SAFETY', kind: 'OTHER', labelIt: 'Sicurezza', labelEn: 'Safety', labelI18n: {} }, group: null, hurt: true, place: { told: 'STATION', name: 'SEW-01', maybe: null }, basket: null, note: null, by: null, device: null, sentAt, escalated: false, mine: false, here: false, comers: [], rung: 0, again: false, before: null, closed: null }], sent: {}, cards: {}, number: '1122', unsent: null, own: [own, { ...own, id: 'c-2' }], ownClosed: null }, phone: { nav, person: 'w-1' } } as unknown as Parameters<typeof FloorFrameView>[0]['frame']
    const drawn = renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: twice }, 'the page itself')))
    expect(drawn.match(/Help is called/g)).toHaveLength(1)
    expect(drawn.match(/class="fw-call"/g)).toHaveLength(1)
    // Nobody has it: never a comfort.
    expect(at('/floor', { heard: { at: 'FLOOR', now: false, names: [] } })).toMatch(/data-tone="danger"[^]*Nobody has this on the phone now/)
    // The page that shows the call itself does not say it twice; another one of theirs stays, and with two of them each says its place.
    expect(at('/floor/help', {}, true)).not.toContain('Help is called')
    expect(at('/floor/help', { id: 'c-2' }, true)).toContain('Help is called')
    expect(at('/floor', {}, false, { id: 'c-2', place: 'Packing' })).toMatch(/SEW-01 · Sewing 1: [^]*Sent to Tilde Demo[^]*Packing: [^]*Sent to Tilde Demo/)
  })

  it('their own call for a person hurt that the office has not yet is said on every page, first, also when nobody else calls them', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    // Only the two pages that say it themselves are left out.
    expect(app).toContain('const SAYS_UNSENT: ReadonlySet<string> = new Set([TASK_ROUTES.help, TASK_ROUTES.incident])')
    expect(app).toContain('unsent: SAYS_UNSENT.has(pathname) || redHere ? null : (hurtWaits?.ticks ?? null)')
    const words = { locale: 'en' as const, messages: messagesFor('en', ['floor', 'floor-basket', 'floor-chat', 'floor-calls', 'floor-tasks']) }
    for (const path of ['/floor', '/floor/chat', '/floor/scan', '/floor/me', '/floor/board', '/floor/basket/B-0405']) {
      const at = (unsent: 'saved' | null) => {
        const nav = phoneNavOf({ leader: true, onChain: false, path, from: null, chat: 0 })
        const model = { ...signedInFrame('tile.baskets'), online: false, calls: { list: [], sent: {}, cards: {}, number: '1122', unsent }, phone: { nav, person: 'w-1' } }
        return renderToString(createElement(I18nProvider, words, createElement(FloorFrameView, { frame: model }, 'the page itself'))).replace(/<!-- -->/g, '')
      }
      expect(at('saved'), path).toMatch(/NOT SENT YET[^]*Call 1122\. Call out loud\.[^]*the page itself/)
      expect(at(null), path).not.toContain('NOT SENT YET')
    }
    // One word for the device on one screen: under the call and in the line at the foot.
    const on = (device: 'phone' | 'tablet' | undefined) => {
      const model = { ...signedInFrame('tile.baskets'), online: false, device, calls: { list: [], sent: {}, cards: {}, number: '1122', unsent: 'saved' as const } }
      return renderToString(createElement(I18nProvider, { ...words, messages: messagesFor('en', ['floor', 'floor-basket', 'floor-calls', 'floor-tasks', 'floor-offline']) }, createElement(FloorFrameView, { frame: model }, 'job')))
    }
    for (const [device, said] of [['phone', 'this phone'], ['tablet', 'this tablet'], [undefined, 'this device']] as const) {
      expect(on(device).match(/aved on this \w+/g), said).toEqual([`aved on ${said}`, `aved on ${said}`])
    }
  })

  for (const locale of LOCALES) {
    it(`in ${locale}: the department's pill, the red Help in the head, the bar's words, no Chat, no key left`, () => {
      phoneHead.noteDepartment('w-1', { id: 'd-3', number: 3, name: 'Patch & print', shortName: 'Patch & print', tone: 'pink', icon: 'layers' })
      const html = draw(locale)
      const words = CATALOGUE[locale]['floor']!
      expect(html).toContain('fw-floor-phone')
      expect(html).toContain('fw-dept-tone-pink')
      expect(html).toContain('fw-fhead-dn')
      for (const key of ['nav.baskets', 'nav.scan', 'nav.me']) expect(html).toContain(`>${words[key]!}<`)
      expect(html.slice(html.indexOf('fw-fhead-help'), html.indexOf('fw-fhead-who'))).toContain(`>${words['frame.help']!}<`)
      expect(html.toLowerCase()).not.toContain('>chat<')
      expect(html).not.toMatch(/(?:^|[\s>"])(?:nav|frame|dept)\.[a-zA-Z]+/)
    })
  }

  it('owr-s5-3: the gate ON — the Chat tab in both languages, its number drawn and said; 0 draws no number', () => {
    for (const locale of LOCALES) {
      const on = { ...signedInFrame('tile.baskets'), phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null, chat: 4 }), person: 'w-1' } }
      const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-chat']) }, createElement(FloorFrameView, { frame: on }, 'job')))
      expect(html).toContain(`>${CATALOGUE[locale]['floor']!['nav.chat']!}<`)
      // ONE red number for the floor's tabs (owr-s5-4's `.fw-fnb`, P/floor.js `.nb`): the Chat tab's in the tab row and the bar.
      expect(html.match(/class="fw-fnb fw-dept-tone-red"/g)).toHaveLength(2)
      expect(html).toContain('>4<')
      expect(html).not.toMatch(/(?:^|[\s>"])tab\.new/)
    }
    const quiet = { ...signedInFrame('tile.baskets'), phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null, chat: 0 }), person: 'w-1' } }
    expect(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-chat']) }, createElement(FloorFrameView, { frame: quiet }, 'job')))).not.toContain('fw-fnb')
  })

  it('no department yet: the pill says to pick one; a leader\'s bar holds the Board; a basket page shows Back', () => {
    const none = draw('en')
    expect(none).toContain('Pick a department')
    const leader = draw('en', frame('/floor/basket/B-0405', true))
    expect(leader).toContain('>Board<')
    expect(leader).toContain('aria-label="Back"')
  })

  it('the foot: the Undo bar first, then the screen\'s own actions, then the bottom bar', () => {
    const model = { ...frame('/floor/basket/B-0405'), undo: { entry: null, busy: false, said: 'moved' as const } }
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, createElement(FloorFrameView, { frame: model, actions: createElement('span', { className: 'dock-mark' }) }, 'job')))
    const at = ['fw-fdock', 'dock-mark', 'fw-fbar'].map((mark) => html.indexOf(mark))
    expect(at.every((index) => index > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  // owr-s5-4 (R6 D8): a tablet's task pages (Operation, Clock …) and every tablet outside the basket world keep today's header.
  it('a frame without the phone\'s part (a tablet\'s task page) keeps today\'s header: Help and the title, no bar', () => {
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, createElement(FloorFrameView, { frame: signedInFrame('tile.baskets') }, 'job')))
    expect(html).toContain('>Help<')
    expect(html).not.toContain('fw-fbar')
  })
})

describe('owb-fl-lm6 — the frame as the prototype draws it (G1, G3, G7, row 3)', () => {
  const css = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

  it('G1: the head is the department\'s SOLID step with white words — every tone has one in light, the DS rule in dark; no raw colour', () => {
    // owb-fl-lm10: ONE table for the floor and the office (lib/dept-solid), loaded with the phone's frame
    const solid = css('../../lib/dept-solid/dept-solid.css')
    for (const tone of DEPARTMENT_TONES) expect(solid, tone).toMatch(new RegExp(`\\n\\.fw-dept-tone-${tone} \\{\\n  --fw-dept-solid: `))
    expect(solid).toContain(":root.dark [class*='fw-dept-tone-'] {\n  --fw-dept-solid: var(--fw-dept-rule);")
    expect(solid).toContain("[class*='fw-dept-tone-'] {\n  --fw-dept-on: var(--nds-white);")
    expect(solid).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|hsla?\(/i)
    expect(css('./view/PhoneBars.tsx')).toContain("import '../../../lib/dept-solid/dept-solid.css'")
    const phone = css('./phone.css')
    expect(phone).not.toContain('--fw-dept-solid:')
    expect(phone).toContain('background: var(--fw-dept-solid, var(--nds-primary));\n  color: var(--nds-white);')
    expect(phone).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|hsla?\(/i)
  })

  it('G1: on a basket page the ▾ gives its room beside ‹ (the pill says "3 Patch & print" whole at 390 px)', () => {
    expect(css('./phone.css')).toContain('.fw-fhead .fw-fhead-btn + .fw-fhead-dept .fw-fhead-chev {\n    display: none;')
  })

  it('G3: the phone\'s frame on a PC fills its width (no 1100 px cap); G7: a floor window\'s title is 20 px bold, no grab bar', () => {
    const floor = css('../floor.css')
    expect(floor).toContain('.fw-floor-phone .fw-floor-job {\n  max-width: none;')
    expect(floor).toContain('.nds-modal.fw-floor-dialog .nds-modal-h .t {\n  font-size: 20px;')
    expect(floor).toContain('.nds-backdrop.sheet > .nds-modal.fw-floor-dialog > .nds-modal-grab {\n  display: none;')
  })

  for (const locale of LOCALES) {
    it(`row 3, ${locale}: the number field shows the grey example "B-0412"`, () => {
      const frame = { ...signedInFrame('tile.scan'), phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor/scan', from: null }), person: 'w-1' } }
      const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(BasketScanView, { model: { frame }, onCode: () => undefined })))
      expect(html).toContain('placeholder="B-0412"')
    })
  }
})
