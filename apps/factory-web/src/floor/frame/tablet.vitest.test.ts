import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { FloorMe } from '../api'
import { BasketDock, dockDraws, type BasketDockModel } from '../basket/dock/BasketDock'
import { basketHome, FRAME, PACKING, QUALITY, STITCHING } from '../basket/fixtures'
import { onBasketDevice, phoneJobsOf, tabletMeJobsOf } from '../basket/home/jobs'
import { BasketHomeView, type BasketHomeViewModel } from '../basket/home/view/BasketHomeView'
import { BASKET_HOME, deptOf, homeOf } from '../basket/model'
import { TILE_RULES } from '../model'
import { meJobsOf } from '../me/model'
import { MeView, type MeModel } from '../me/view/MeView'
import { BASKET_STATION_MODES, basketDeviceOn, phoneFrameOn, phoneNavOf } from './phone-nav'

/**
 * owr-s5-4 step 3 (R6 D8; design § 6 "One layout … Tablet: two columns"; look rows S5-10, S5-11) — a tablet at a production station opens
 * the SAME basket home and basket page as the phone (written, run at the end: the Owner's rule). The phone's frame on its basket pages
 * only (its task pages keep today's frame: Operation's timing and crews, the operator menu), the scan of a basket's card opens the basket
 * page, the home's cards side by side at a tablet's width (two columns at 834 px), the station's tiles on Me (none lost), and the
 * station's Operation screen ONE tap from the basket page (the dock's "Operation").
 */

vi.mock('../basket/help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const SCAN = ['floor.work', 'production.scan', 'plant.report']
const STATION = (workCentreKind: 'SEWING' | 'CUTTING' | 'PACKING' | 'INSPECTION') => ({ id: 's-1', code: 'SEW-01', name: 'Sewing station 1', workCentreKind })
const me = (mode: 'PHONE' | 'STATION' | 'LINE', station: ReturnType<typeof STATION> | null, permissions: readonly string[] = SCAN): Pick<FloorMe, 'device' | 'permissions' | 'notice'> =>
  ({ device: { id: 'd-1', name: 'Tablet', station, mode }, permissions: [...permissions], notice: { due: false, blocksScans: false } }) as unknown as Pick<FloorMe, 'device' | 'permissions' | 'notice'>
const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))

describe('which devices open the basket screens', () => {
  it('a PHONE; a STATION tablet at a production station (owb-fl5\'s Baskets tile\'s modes; the tile is gone); never a warehouse tablet, a line tablet or a line TV', () => {
    expect([...BASKET_STATION_MODES]).toEqual(['sewing', 'cutting', 'packing', 'inspection'])
    expect(TILE_RULES.map((rule) => rule.key as string)).not.toContain('baskets')
    expect(basketDeviceOn('PHONE')).toBe(true)
    for (const mode of BASKET_STATION_MODES) expect(basketDeviceOn('STATION', mode)).toBe(true)
    expect(basketDeviceOn('STATION', 'warehouse')).toBe(false)
    expect(basketDeviceOn('STATION', null)).toBe(false)
    expect(basketDeviceOn('LINE', 'sewing')).toBe(false)
    expect(basketDeviceOn('DISPLAY', 'sewing')).toBe(false)
    expect(onBasketDevice(me('STATION', STATION('SEWING')))).toBe(true)
    expect(onBasketDevice(me('STATION', null))).toBe(false)
    expect(onBasketDevice(me('PHONE', null))).toBe(true)
    expect(onBasketDevice(null)).toBe(false)
  })

  it('the basket home is /floor on both', () => {
    expect(BASKET_HOME).toBe('/floor')
  })
})

describe('the phone\'s frame on a production station\'s tablet: its basket pages only', () => {
  const on = (path: string, stationMode: string | null = 'sewing', permissions: readonly string[] = SCAN) => phoneFrameOn({ mode: 'STATION', stationMode, signedIn: true, pinMustChange: false, permissions, path })

  it('Baskets, a basket, Board, Scan, Chains and Me take it', () => {
    expect(['/floor', '/floor/basket/B-0405', '/floor/board', '/floor/scan', '/floor/chains', '/floor/me'].every((path) => on(path))).toBe(true)
  })

  it('its task pages keep today\'s frame (Operation: the station\'s timing and crews; Clock, My day, the queue, Call for help …)', () => {
    expect(['/floor/operation', '/floor/clock', '/floor/myday', '/floor/sync', '/floor/help', '/floor/incident', '/floor/cut', '/floor/baskets'].some((path) => on(path))).toBe(false)
    expect(['/floor/sign-in', '/floor/notice', '/floor/enrol'].some((path) => on(path))).toBe(false)
  })

  it('a warehouse tablet, a person who does not scan and a PIN to change keep today\'s frame everywhere', () => {
    expect(on('/floor', 'warehouse')).toBe(false)
    expect(on('/floor', null)).toBe(false)
    expect(on('/floor', 'sewing', ['floor.work'])).toBe(false)
    expect(phoneFrameOn({ mode: 'STATION', stationMode: 'sewing', signedIn: true, pinMustChange: true, permissions: SCAN, path: '/floor' })).toBe(false)
  })
})

describe('the station\'s tiles stand on Me (no job of the station is lost)', () => {
  it('a sewing tablet: its tiles but Scan (the tab); Me keeps Clock in & out on a tablet (its old Home had it), not My day', () => {
    const jobs = phoneJobsOf(me('STATION', STATION('SEWING')))
    expect(jobs).toContain('operation')
    expect(jobs).toContain('mywork')
    expect(jobs).toContain('machine')
    expect(jobs).toContain('clock')
    expect(jobs).toContain('help')
    expect(jobs).toContain('incident')
    expect(jobs).not.toContain('scan')
    // Me.tsx: a tablet takes them all but My day (Me's own tiles open it); a phone's Me leaves out Clock in & out too (meJobsOf).
    expect(jobs.filter((key) => key !== 'myday')).not.toContain('myday')
    expect(jobs.filter((key) => key !== 'myday')).toContain('clock')
    expect(meJobsOf(phoneJobsOf(me('PHONE', null)))).not.toContain('clock')
  })

  it('a cutting tablet keeps Cut a hide, Fabric cutting and Bundles; a packing tablet Garment labels and Pack; an inspection bench Final inspection', () => {
    expect(phoneJobsOf(me('STATION', STATION('CUTTING'), [...SCAN, 'production.cut', 'production.bundles']))).toEqual(expect.arrayContaining(['cut', 'fabriccut', 'bundles', 'operation']))
    expect(phoneJobsOf(me('STATION', STATION('PACKING'), [...SCAN, 'production.serials', 'shipping.pack']))).toEqual(expect.arrayContaining(['labels', 'pack']))
    expect(phoneJobsOf(me('STATION', STATION('INSPECTION'), [...SCAN, 'quality.inspections.view']))).toContain('final')
  })

  it('a phone has no Operation tile (so never the dock\'s Operation); a warehouse tablet none here (its tile Home stays)', () => {
    expect(phoneJobsOf(me('PHONE', null))).not.toContain('operation')
    expect(phoneJobsOf(me('STATION', null))).toEqual([])
  })
})

describe('the basket home on a tablet: the phone\'s home, two columns, its scan field', () => {
  const TABLET_FRAME = { ...FRAME, phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null }), person: 'w-1' } }
  const model = (extra: Partial<BasketHomeViewModel> = {}): BasketHomeViewModel => ({
    frame: TABLET_FRAME,
    pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [STITCHING, QUALITY, PACKING].map((look) => deptOf(look, 'en')!), stations: null, problem: null, busy: false },
    state: 'ready',
    lists: homeOf(basketHome(), []),
    locale: 'en',
    readAt: 0,
    flash: null,
    ...extra,
  })

  it('in the phone\'s frame a tablet keeps its scan field (its hand scanner types into it), never the phone\'s big button', () => {
    const tablet = draw(createElement(BasketHomeView, { model: model({ scanField: true }), onAction: () => undefined }))
    expect(tablet).toContain('fw-floor-phone')
    expect(tablet).toContain('nds-floor-scan')
    expect(tablet).not.toContain('fw-scanbtn')
    const phone = draw(createElement(BasketHomeView, { model: model(), onAction: () => undefined }))
    expect(phone).toContain('fw-scanbtn')
    expect(phone).not.toContain('nds-floor-scan')
  })

  it('the same parts in the same order as the phone: For you → the scan → In this department → Coming next', () => {
    const html = draw(createElement(BasketHomeView, { model: model({ scanField: true }), onAction: () => undefined }))
    const order = ['For you', 'nds-floor-scan', 'In this department', 'fw-bkc-list', 'Coming next'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('the cards side by side from 760 px: auto-fit, one card alone takes the row (P css v2 `.fbaskets` round 36) — two columns at 834 px', () => {
    const css = readFileSync(new URL('../basket/home/view/home.css', import.meta.url), 'utf8')
    expect(css).toContain('@container nds-floor-frame (min-width: 760px) {\n  .fw-bkc-list,\n  .fw-fy-list {\n    grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));')
    expect(css).not.toContain('repeat(auto-fill, minmax(300px, 1fr))')
    // two columns of 300 px fit 834 px less the frame's gutters; three do not (2 × 300 + gap ≤ 834 − 2 × 16 < 3 × 300)
    expect(2 * 300 + 12).toBeLessThanOrEqual(834 - 32)
    expect(3 * 300 + 24).toBeGreaterThan(834 - 32)
  })

  it('the basket page: two columns (the head with the big picture, the rest) from 900 px, as the prototype\'s `.bk`', () => {
    const css = readFileSync(new URL('../basket/basket.css', import.meta.url), 'utf8')
    expect(css).toContain('@container nds-floor-frame (min-width: 900px) {\n  .fw-bk-page {\n    grid-template-columns: minmax(16.25rem, 5fr) minmax(0, 7fr);')
  })
})

describe('the station\'s Operation screen, ONE tap from the basket page (the dock\'s "Operation")', () => {
  const base: BasketDockModel = { dock: { kind: 'start' }, next: deptOf(QUALITY, 'en'), here: deptOf(STITCHING, 'en'), canAsk: false, busy: false, problem: null }

  it('Start: a small square "Operation" before Start, in ONE row', () => {
    const html = draw(createElement(BasketDock, { model: { ...base, operation: true }, onAction: () => undefined }))
    expect(html).toContain('fw-bk-dock-row is-two')
    expect(html).toContain('fw-bk-dock-op')
    expect(html.indexOf('Operation')).toBeLessThan(html.indexOf('Start'))
  })

  it('worked on: Operation · Pause · Not all good · Done in ONE row (four); without Pause, three; at Quality nothing is counted beside Passed', () => {
    const four = draw(createElement(BasketDock, { model: { ...base, dock: { kind: 'working', main: 'done', pause: true, held: false, back: null }, operation: true }, onAction: () => undefined }))
    expect(four).toContain('fw-bk-dock-row is-four')
    expect(['Operation', 'Pause', 'Not all good', 'Done'].map((word) => four.indexOf(word))).toEqual([...['Operation', 'Pause', 'Not all good', 'Done'].map((word) => four.indexOf(word))].sort((a, b) => a - b))
    const three = draw(createElement(BasketDock, { model: { ...base, dock: { kind: 'working', main: 'done', pause: false, held: false, back: null }, operation: true }, onAction: () => undefined }))
    expect(three).toContain('fw-bk-dock-row is-three')
    expect(three).toContain('fw-bk-dock-op')
    const quality = draw(createElement(BasketDock, { model: { ...base, dock: { kind: 'working', main: 'passed', pause: false, held: false, back: null }, operation: true }, onAction: () => undefined }))
    expect(quality).toContain('fw-bk-dock-row is-two')
    expect(quality).not.toContain('Not all good')
  })

  it('a phone (no Operation tile) draws the dock as before; a hold, another department or a changed design draw no Operation', () => {
    expect(draw(createElement(BasketDock, { model: base, onAction: () => undefined }))).not.toContain('fw-bk-dock-op')
    expect(draw(createElement(BasketDock, { model: { ...base, operation: true, dock: { kind: 'takeHere', operationId: 'op-4' } }, onAction: () => undefined }))).not.toContain('fw-bk-dock-op')
    expect(draw(createElement(BasketDock, { model: { ...base, operation: true, dock: { kind: 'sawDesign' } }, onAction: () => undefined }))).not.toContain('fw-bk-dock-op')
    const withOperation = { ...base, operation: true }
    expect(dockDraws(withOperation)).toBe(true)
  })

  it('the tap says "operation", and the basket page opens /floor/operation with the basket\'s code (the Operation screen takes it as a scan)', () => {
    const dock = readFileSync(new URL('../basket/dock/BasketDock.tsx', import.meta.url), 'utf8')
    expect(dock).toContain("onClick={() => onAction('operation')}")
    const page = readFileSync(new URL('../basket/page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("case 'operation':")
    expect(page).toContain('store.openWith(TASK_ROUTES.operation, view.basket.code)')
    expect(page).toContain("const operation = phoneJobsOf(me).includes('operation')")
  })

  for (const locale of LOCALES) {
    it(`the word "Operation" exists in ${locale} (and Urdu: the draft)`, () => {
      expect(CATALOGUE[locale]['floor-basket']!['dock.operation']).toBeTruthy()
      expect(URDU['floor-basket']!['dock.operation']).toBeTruthy()
    })
  }
})

describe('safety on a tablet (B-W2b-137: Call for help and Report an incident must never fall off: they are in the head of every page)', () => {
  const MODES = [['SEWING', SCAN], ['CUTTING', [...SCAN, 'production.cut', 'production.bundles']], ['PACKING', [...SCAN, 'production.serials', 'shipping.pack']], ['INSPECTION', [...SCAN, 'quality.inspections.view', 'quality.incoming.record']]] as const

  it('a tablet\'s Me has no tile for them any more: the red Help of every page holds both ("Someone is hurt" first), notice or not', () => {
    for (const [kind, permissions] of MODES) {
      for (const blocks of [false, true]) {
        const person = { ...me('STATION', STATION(kind), permissions), notice: { due: false, blocksScans: blocks } } as Parameters<typeof tabletMeJobsOf>[0]
        const jobs = tabletMeJobsOf(person)
        for (const key of ['help', 'incident', 'machine', 'myday'] as const) expect(jobs, `${kind} ${blocks} ${key}`).not.toContain(key)
        expect(jobs).toContain('clock')
      }
    }
    // A technician keeps the machine page: it is their list of jobs.
    expect(tabletMeJobsOf(me('STATION', STATION('SEWING'), [...SCAN, 'plant.report', 'plant.jobs.work']))).toContain('machine')
  })

  it('a tablet\'s Me draws its tiles right under the card; a phone keeps its order', () => {
    const model = (jobsFirst: boolean, jobs: MeModel['jobs']): MeModel => ({ name: 'Ada Demo', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record: [], jobs, jobsFirst })
    const html = (m: MeModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model: m, onAction: () => undefined })))
    const tablet = html(model(true, tabletMeJobsOf(me('STATION', STATION('SEWING')))))
    expect(tablet.indexOf('Operation')).toBeGreaterThan(tablet.indexOf('Ada Demo'))
    expect(tablet.indexOf('Operation')).toBeLessThan(tablet.indexOf('My day'))
    expect(tablet).not.toContain('Call for help')
  })

  it('Me is a tab of every basket page (tab row and bar, worker and leader); a task page keeps the frame\'s own Help button', () => {
    for (const leader of [false, true]) {
      for (const path of ['/floor', '/floor/basket/B-0405', '/floor/board', '/floor/scan', '/floor/chains']) {
        const nav = phoneNavOf({ leader, onChain: false, path, from: null })
        expect(nav.tabs).toContain('me')
        expect(nav.bar).toContain('me')
      }
    }
    // a tablet's task page (Operation …) has today's frame: its Help button opens Call for help (FloorApp: signed in → /floor/help)
    expect(phoneFrameOn({ mode: 'STATION', stationMode: 'sewing', signedIn: true, pinMustChange: false, permissions: SCAN, path: '/floor/operation' })).toBe(false)
  })
})

