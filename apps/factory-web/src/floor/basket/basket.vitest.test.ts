import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { Camera, Eye, Image as ImageIcon, Layers, Ruler, ShieldCheck, SlidersHorizontal, Spline, UnfoldVertical } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { homeTiles, TILE_RULES } from '../model'
import { readScan } from '../scan/scan-model'
import { basketPageFor, FLOOR_NAMESPACES, TASK_ROUTES } from '../tasks/routes'
import { basketHomeSchema, basketReadSchema, FOR_YOU_KINDS, WORK_STATES } from './api'
import { BasketDock, dockDraws, type BasketDockModel } from './dock/BasketDock'
import { qcFirstWords, qcNeedsOf, qcPointIcon } from './dock/QcCard'
import { atQuality, basketHome, basketRead, FRAME, PACKING, QUALITY, route, STITCHING } from './fixtures'
import { HELP_READY } from './help'
import { memorySeenStore, SEEN_KEPT, seenKeyOf, unseenForYou, withSeen } from './home/seen'
import { BasketHomeView, type BasketHomeViewModel } from './home/view/BasketHomeView'
import { DepartmentTiles } from './home/view/DepartmentPick'
import { phoneNavOf } from '../frame/phone-nav'
import { BASKET_HOME, basketPath, deptOf, dockOf, elsewhereOf, homeOf, previousStepOf, qualityOf, readyOf, stepBarOf, stepDone, peekFlash, clearFlash, putFlash, viewOf, type BasketView, type DockInput } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'

/**
 * owb-fl5 — the basket on a phone (written, run at the end: Owner rule "checks only at the end"). The home's lists and the device-only
 * "seen", the step bar, the dock's state machine (hold → no Start; a changed design → "I saw the new design" first; Quality → Passed
 * held until 8 of 8; the last step → Packed; another department → Take it here / Not on its route; a leader from a list → Change the
 * step only once fl6's window exists), the phone's scan router, the Baskets tile, every word in it and en, and the render at 390 px:
 * the dock is the frame's sticky foot, so it is on the first screen whatever the page's length.
 */

// fl8's help parts read the floor app (its queue, its person): a render of the page alone draws their places empty (the page's own
// rule — no tile row while HELP_READY is false — is what is held here; fl8 holds its parts in its own tests).
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, PhotoWindow: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const view = (read = basketRead()): BasketView => viewOf(read)!
const input = (read = basketRead(), extra: Partial<DockInput> = {}): DockInput => {
  const v = view(read)
  return { view: v, scanned: false, leader: false, designPending: false, stepsReady: false, quality: qualityOf(v.quality, v.quality?.steps ?? []), ...extra }
}

describe('the home: ONE For you list, the baskets here, Coming next', () => {
  it('For you is newest first; a news line opened on this device is hidden, a waiting problem never', () => {
    const home = basketHome()
    const lists = homeOf(home, [])
    expect(lists.forYou.map((item) => item.kind)).toEqual(['CHANGED_DESIGN', 'ANSWER', 'PROBLEM'])
    const seen = home.forYou.map(seenKeyOf)
    expect(homeOf(home, seen).forYou.map((item) => item.kind)).toEqual(['PROBLEM'])
  })

  it('In this department: Do this first on top, then a problem, then the ones worked on, then by code', () => {
    expect(homeOf(basketHome(), []).here.map((row) => row.code)).toEqual(['B-0418', 'B-0409', 'B-0402', 'B-0431'])
  })

  it('Coming next is read only and sorted by code', () => {
    expect(homeOf(basketHome(), []).next.map((row) => row.code)).toEqual(['B-0433', 'B-0440'])
  })

  // owr-s5-4 (R6 D8): moved from "a tablet at /floor/baskets" — a production station's tablet opens the same basket home at /floor.
  it('the basket home is /floor on every device of the basket screens (a phone, a production station\'s tablet); a basket at /floor/basket/<code>', () => {
    expect(BASKET_HOME).toBe('/floor')
    expect(basketPath('B-0431')).toBe('/floor/basket/B-0431')
  })

  it('the line after a Done is said once', () => {
    putFlash({ code: 'B-0431', to: null, moved: false, saved: false })
    expect(peekFlash()?.code).toBe('B-0431')
    clearFlash()
    expect(peekFlash()).toBeNull()
  })
})

describe('"seen" lives on the device only (lead settle 12)', () => {
  it('a key per kind, basket and time; news kinds only', () => {
    expect(seenKeyOf({ kind: 'ANSWER', bundleId: 'b1', at: 't1' })).toBe('ANSWER:b1:t1')
    expect(seenKeyOf({ kind: 'HANDOVER', bundleId: null, at: 't1' })).toBe('HANDOVER:-:t1')
    const items = [{ kind: 'ASK', bundleId: 'b1', at: 't1' }, { kind: 'SOLVED', bundleId: 'b1', at: 't1' }]
    expect(unseenForYou(items, ['ASK:b1:t1', 'SOLVED:b1:t1']).map((item) => item.kind)).toEqual(['ASK'])
  })

  it('keeps at most SEEN_KEPT keys, the oldest fall off; one person never reads another\'s', async () => {
    let keys: string[] = []
    for (let index = 0; index < SEEN_KEPT + 5; index++) keys = withSeen(keys, `k${index}`)
    expect(keys).toHaveLength(SEEN_KEPT)
    expect(keys[0]).toBe('k5')
    const store = memorySeenStore()
    await store.mark('w1', 'ANSWER:b1:t1')
    expect(await store.read('w1')).toEqual(['ANSWER:b1:t1'])
    expect(await store.read('w2')).toEqual([])
  })
})

describe('the step bar: "Step 4 / 6", the route\'s colours, "4 Stitching → 5 Quality"', () => {
  it('counts the step it is at and names the next', () => {
    const bar = stepBarOf(view(), 'en')
    expect([bar.at, bar.total, bar.now?.dept?.no, bar.next?.dept?.no, bar.ready, bar.own]).toEqual([4, 6, 4, 5, false, false])
    expect(bar.steps.map((step) => step.dept?.tone)).toEqual(['blue', 'orange', 'pink', 'cyan', 'purple', 'yellow'])
  })

  it('a skipped step is not counted; an own route says so; every step reported = ready to ship', () => {
    const steps = route(3).map((step) => (step.operationId === 'op-5' ? { ...step, state: 'SKIPPED' as const } : step))
    const bar = stepBarOf(view(basketRead({ route: { own: true, steps } })), 'en')
    expect([bar.at, bar.total, bar.next?.dept?.no, bar.own]).toEqual([4, 5, 6, true])
    const ready = stepBarOf(view(basketRead({ route: { own: false, steps: route(6) } })), 'en')
    expect([ready.at, ready.now, ready.next, ready.ready]).toEqual([null, null, null, true])
    expect(readyOf(route(6))).toBe(true)
  })

  it('waiting for its first step: the first step is where it is', () => {
    const bar = stepBarOf(view(basketRead({ route: { own: false, steps: route(0, 'NEXT') } })), 'en')
    expect([bar.at, bar.now?.dept?.no]).toEqual([1, 1])
  })

  it('a department in the page\'s language; a step with none says its name', () => {
    expect(deptOf(STITCHING, 'it')?.name).toBe('Stitching')
    expect(deptOf(null, 'en')).toBeNull()
  })
})

describe('the dock: ONE next action', () => {
  it('waiting and paused alike: Start (owb-fl-lm6, P/fplus.js floorDock)', () => {
    expect(dockOf(input())).toEqual({ kind: 'start' })
    expect(dockOf(input(basketRead({ work: { state: 'PAUSED', mine: true } })))).toEqual({ kind: 'start' })
    const html = draw(createElement(BasketDock, { model: { dock: { kind: 'start' }, next: null, here: null, now: deptOf(STITCHING, 'en'), canAsk: false, busy: false, problem: null }, onAction: () => undefined }), 'en')
    expect(html).toContain('>Start<')
    expect(html).not.toContain('Resume')
    expect(Object.keys(CATALOGUE.en['floor-basket'] ?? {})).not.toContain('dock.resume')
  })

  it('a hold: no Start, the reason (pick B)', () => {
    const dock = dockOf(input(basketRead({ hold: { kind: 'HOLD', words: 'The customer changes the collar.' } })))
    expect(dock).toEqual({ kind: 'hold', hold: 'HOLD', words: 'The customer changes the collar.' })
  })

  it('a changed design: "I saw the new design" comes before Start; once marked, Start', () => {
    expect(dockOf(input(basketRead(), { designPending: true })).kind).toBe('sawDesign')
    expect(dockOf(input(basketRead(), { designPending: false })).kind).toBe('start')
  })

  it('working: Pause beside Done (a worker: Pause only on the own work), Done shows where it goes', () => {
    expect(dockOf(input(basketRead({ work: { state: 'WORKING', mine: true } })))).toEqual({ kind: 'working', main: 'done', pause: true, held: false, back: null })
    expect(dockOf(input(basketRead({ work: { state: 'WORKING', mine: false } })))).toMatchObject({ kind: 'working', pause: false })
  })

  it('owr-s5-16 (look W-6; P/fplus.js:134 floorDock): the team leader gets Pause beside Done on a basket another worker holds', () => {
    expect(dockOf(input(basketRead({ work: { state: 'WORKING', mine: false } }), { leader: true }))).toEqual({ kind: 'working', main: 'done', pause: true, held: false, back: null })
    expect(dockOf(input(basketRead({ work: { state: 'WORKING', mine: true } }), { leader: true }))).toMatchObject({ kind: 'working', pause: true })
  })

  it('Quality: Passed is held until 8 of 8; "Not good: send back" goes to the step before', () => {
    const seven = dockOf(input(atQuality(7)))
    expect(seven).toMatchObject({ kind: 'working', main: 'passed', held: true })
    expect(seven.kind === 'working' ? seven.back?.operationId : null).toBe('op-4')
    expect(dockOf(input(atQuality(8)))).toMatchObject({ kind: 'working', main: 'passed', held: false })
    expect(dockOf(input(atQuality(8, { can: { start: true, done: true, moveForward: true, moveBack: false, route: false, give: false, flag: false, late: false } })))).toMatchObject({ back: null })
    expect(previousStepOf(view(atQuality(0)))?.department?.number).toBe(4)
  })

  it('the last step: Packed (Done makes it ready to ship)', () => {
    const last = basketRead({ route: { own: false, steps: route(5) }, work: { state: 'WORKING', mine: true }, next: { operationId: null, department: null } })
    expect(dockOf(input(last))).toMatchObject({ kind: 'working', main: 'packed' })
  })

  it('scanned in another department, on its route: Take it here; not on its route: no Take it here (settle 8)', () => {
    const onRoute = basketRead({ here: { departmentId: 'dept-3', sameDepartment: false, onRoute: true, takeHereOperationId: 'op-3' } })
    expect(dockOf(input(onRoute, { scanned: true }))).toEqual({ kind: 'takeHere', operationId: 'op-3' })
    const off = basketRead({ here: { departmentId: 'dept-9', sameDepartment: false, onRoute: false, takeHereOperationId: null } })
    expect(dockOf(input(off, { scanned: true }))).toEqual({ kind: 'offRoute' })
    expect(elsewhereOf(view(off))).toBe(true)
  })

  it('a team leader who opens it from a list gets Change the step, only once fl6\'s window exists (never a dead button)', () => {
    const elsewhere = basketRead({ here: { departmentId: 'dept-3', sameDepartment: false, onRoute: true, takeHereOperationId: 'op-3' } })
    expect(dockOf(input(elsewhere, { leader: true, scanned: false, stepsReady: false }))).toEqual({ kind: 'none' })
    expect(dockOf(input(elsewhere, { leader: true, scanned: false, stepsReady: true }))).toEqual({ kind: 'changeStep' })
    expect(dockOf(input(elsewhere, { leader: true, scanned: true }))).toEqual({ kind: 'takeHere', operationId: 'op-3' })
    // All departments: no department is "here". The person goes to the basket; it never goes back to the one picked before.
    expect(dockOf(input(elsewhere, { leader: true, scanned: true, all: true }))).toEqual({ kind: 'workThere' })
    expect(dockOf(input(elsewhere, { leader: true, all: true }))).not.toEqual({ kind: 'workThere' })
  })

  it('no department picked on the phone: the basket\'s own step (a phone scan opens its next step, settle 2)', () => {
    const none = basketRead({ here: { departmentId: null, sameDepartment: false, onRoute: true, takeHereOperationId: null } })
    expect(elsewhereOf(view(none))).toBe(false)
    expect(dockOf(input(none)).kind).toBe('start')
  })

  it('a restricted basket or one ready to ship: nothing to do', () => {
    expect(dockOf(input(basketRead({ restricted: 'RESTRICTED' })))).toEqual({ kind: 'none' })
    expect(dockOf(input(basketRead({ route: { own: false, steps: route(6) } })))).toEqual({ kind: 'none' })
  })

  it('the dock draws nothing for nothing; "Not on its route" alone only with fl8\'s ask', () => {
    const base: BasketDockModel = { dock: { kind: 'none' }, next: null, here: null, canAsk: false, busy: false, problem: null }
    expect(dockDraws(base)).toBe(false)
    expect(dockDraws({ ...base, dock: { kind: 'offRoute' } })).toBe(false)
    expect(dockDraws({ ...base, dock: { kind: 'offRoute' }, canAsk: true })).toBe(true)
    expect(dockDraws({ ...base, problem: 'That did not go through.' })).toBe(true)
  })
})

describe('the quality check', () => {
  it('counts the steps done of the required; a tick or a photo on this phone counts at once', () => {
    const read = atQuality(6)
    const steps = read.quality!.steps
    expect(qualityOf(read.quality, steps)).toEqual({ done: 6, total: 8, complete: false })
    expect(qualityOf(read.quality, stepDone(stepDone(steps, 'front'), 'back'))).toEqual({ done: 8, total: 8, complete: true })
    expect(qualityOf(read.quality, [])).toEqual({ done: 6, total: 8, complete: false })
    expect(qualityOf(null, [])).toBeNull()
  })

  it('each point has its own icon, as the prototype; a published step its own; a photo the camera (owb-fl-lm5)', () => {
    const icons = atQuality(0).quality!.steps.map((step) => qcPointIcon(step))
    // 'Clean and complete' is an eye now: the shield is the armour's, one of the points of the final check.
    expect(icons).toEqual([Spline, Ruler, ImageIcon, Layers, SlidersHorizontal, Eye, Camera, Camera])
    expect(qcPointIcon({ code: 'ARMOUR', icon: null, photo: false })).toBe(ShieldCheck)
    expect(qcPointIcon({ code: 'SEAMS', icon: null, photo: false })).toBe(ShieldCheck)
    expect(qcPointIcon({ code: 'STITCH', icon: 'zip', photo: false })).toBe(UnfoldVertical)
  })
})

describe('the read', () => {
  it('a refusal comes with no basket: nothing to draw', () => {
    const refused = basketReadSchema.parse({ refusal: { code: 'NOT_AT_SITE', message: 'This basket is at another site.' } })
    expect(viewOf(refused)).toBeNull()
  })

  it('a whole read parses as it is; row flags take a yes/no or the object the server sends in its place', () => {
    expect(viewOf(basketReadSchema.parse(basketRead()))?.basket.code).toBe('B-0431')
    const home = basketHome()
    const row = { ...home.here[0]!, flags: { first: false, late: { days: 2, reason: 'MATERIAL' }, problem: null } }
    expect(basketHomeSchema.parse({ ...home, here: [row] }).here[0]!.flags).toEqual({ first: false, late: true, problem: false })
  })

  it('the floor face: a customer CODE, never a name; no money field', () => {
    const shape = JSON.stringify(basketReadSchema.parse(basketRead()))
    expect(shape).toContain('SEED-C1')
    expect(shape).not.toMatch(/price|cost|amount|partyName|customerName/i)
  })
})

describe('the scan router of the basket screens; no Baskets tile (lead settle 9; owr-s5-4)', () => {
  const TAG = tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')
  const BUNDLE = formatScanId({ type: 'BUNDLE', tenantTag: TAG, ref: 431 })

  // owr-s5-4 (R6 D8): moved from "on a tablet the Operation screen stays" — a production station's tablet opens the basket page too (the
  // Operation screen is one tap from it, the dock's Operation); a warehouse tablet and a tablet with no station keep taskForScan.
  it('a basket\'s card on a phone and on a production station\'s tablet opens its page; any other tablet keeps today\'s router (taskForScan)', () => {
    const read = readScan(BUNDLE, TAG)
    const page = `/floor/basket/${encodeURIComponent(read.code)}`
    expect(basketPageFor('PHONE', read)).toBe(page)
    for (const mode of ['sewing', 'cutting', 'packing', 'inspection'] as const) expect(basketPageFor('STATION', read, mode)).toBe(page)
    expect(basketPageFor('STATION', read)).toBeNull()
    expect(basketPageFor('STATION', read, 'warehouse')).toBeNull()
    expect(basketPageFor('LINE', read, null)).toBeNull()
    expect(basketPageFor('PHONE', readScan('WO-00001', TAG))).toBeNull()
    expect(basketPageFor('STATION', readScan('WO-00001', TAG), 'sewing')).toBeNull()
  })

  // owr-s5-4 (R6 D8): moved from "a tablet gets ONE new tile, Baskets" — no tablet showed it any more (a production station's tablet
  // opens the basket home at /floor itself), so the tile, its route and its page are gone (nothing unused stays).
  it('no device shows a Baskets tile: its rule, its route and /floor/baskets are gone; the basket home is /floor', () => {
    expect(TILE_RULES.map((rule) => rule.key as string)).not.toContain('baskets')
    expect(Object.keys(TASK_ROUTES)).not.toContain('baskets')
    expect(Object.values(TASK_ROUTES)).not.toContain('/floor/baskets')
    const all = ['floor.work', 'production.scan']
    for (const mode of ['sewing', 'cutting', 'packing', 'inspection', 'warehouse'] as const) expect(homeTiles(mode, all, false).map((tile) => tile.key as string), mode).not.toContain('baskets')
    expect(homeTiles(null, all, false, 'PHONE').map((tile) => tile.key as string)).not.toContain('baskets')
    expect(existsSync(fileURLToPath(new URL('../../app/(floor)/floor/baskets/page.tsx', import.meta.url)))).toBe(false)
    expect(BASKET_HOME).toBe('/floor')
    expect(FLOOR_NAMESPACES).toContain('floor-basket')
  })
})

// ---- the words ------------------------------------------------------------------------------------------------------------------

const DIR = fileURLToPath(new URL('.', import.meta.url))
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') && !entry.name.endsWith('fixtures.ts') ? [path] : []
  })
}

/**
 * owr-s5-40 (pin moved: the scanner reads the catalogue `fw` is bound to): the floor-basket keys a source names — every `tb('…')`, and
 * a `fw('…')` only where `fw` is bound to floor-basket (`const fw = useFloorWords(BASKET_NS | 'floor-basket')`, or no binding before it:
 * the older dock / steps use). A `fw` bound to another catalogue (floor-help2, floor, floor-chat) names ITS words; they are checked there.
 */
function basketKeysOf(source: string): string[] {
  const keys = [...source.matchAll(/\btb\(\s*'([A-Za-z0-9_.]+)'/g)].map((match) => match[1]!)
  for (const part of source.split(/(?=const fw = useFloorWords\()/)) {
    const bound = /^const fw = useFloorWords\(\s*([^)]+?)\s*\)/.exec(part)?.[1]
    if (bound === undefined || bound === 'BASKET_NS' || bound === "'floor-basket'") keys.push(...[...part.matchAll(/\bfw\(\s*'([A-Za-z0-9_.]+)'/g)].map((match) => match[1]!))
  }
  return keys
}

describe('every word of the basket screens exists in it and en', () => {
  it('names only keys of floor-basket (literal and built)', () => {
    const keys = new Set<string>()
    for (const file of sources(DIR)) for (const key of basketKeysOf(readFileSync(file, 'utf8'))) keys.add(key)
    const built = [
      ...WORK_STATES.map((state) => `state.${state}`),
      'state.READY',
      ...FOR_YOU_KINDS.map((kind) => `item.${kind}`),
      ...['HOLD', 'QUALITY_HOLD', 'FIRST_PIECE'].map((kind) => `needs.hold.${kind}`),
      ...['RESTRICTED', 'OTHER_TEAM'].map((kind) => `lock.${kind}`),
      ...['done', 'passed', 'packed', 'start'].map((main) => `dock.${main}`),
      ...['noStation', 'offline', 'failed'].map((problem) => `dept.${problem}`),
    ]
    const has = (key: string) => LOCALES.every((locale) => {
      const words = CATALOGUE[locale]['floor-basket'] ?? {}
      return key in words || (`${key}_one` in words && `${key}_other` in words)
    })
    expect(keys.size).toBeGreaterThan(40)
    expect([...keys, ...built].filter((key) => !has(key))).toEqual([])
  })
})

// ---- the render: 390 px, both languages, no key left, the dock in the frame's sticky foot ----------------------------------------

const draw = (element: ReactElement, locale: (typeof LOCALES)[number]) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-counts']) }, element))
const LEFT_KEY = /(?:^|[\s>"])(?:homePage|item|state|flag|dept|page|facts|needs|lock|stepBar|dock|elsewhere|qc)\.[a-zA-Z]+/

const pageModel = (read = basketRead(), extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v = view(read)
  const quality = qualityOf(v.quality, v.quality?.steps ?? [])
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
  return {
    frame: { ...FRAME, title: 'Basket B-0431' },
    state: 'ready',
    refusal: null,
    read,
    view: v,
    bar: stepBarOf(v, 'en'),
    readAt: 0,
    speechLang: 'en-GB',
    scanned: false,
    leader: false,
    stepsReady: STEPS_READY,
    helpReady: HELP_READY,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: HELP_READY, busy: false, problem: null },
    qc: dock.kind === 'working' && quality ? { steps: v.quality?.steps ?? [], progress: quality, back: null, busy: false } : null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  }
}

describe('the basket page at 390 px', () => {
  for (const locale of LOCALES) {
    it(`draws in ${locale} with no key left; the dock is the frame's foot (on the first screen)`, () => {
      const html = draw(createElement(BasketPageView, { model: pageModel(), onAction: () => undefined }), locale)
      expect(html.match(LEFT_KEY)?.[0] ?? null).toBeNull()
      const foot = html.indexOf('nds-floor-frame-actions')
      expect(foot).toBeGreaterThan(0)
      expect(html.indexOf(CATALOGUE[locale]['floor-basket']!['dock.start']!, foot)).toBeGreaterThan(foot)
      expect(html).toContain('<bdi>B-0431</bdi>')
      expect(html).toContain('SEED-C1')
    })
  }

  it('at Quality the card lists the points and the photos; Passed stays green and enabled, with no line under it (owb-fl-lm6, lead settle)', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(atQuality(7)), onAction: () => undefined }), 'en')
    expect(html).toContain('Quality check')
    expect(html).toContain('7 / 8')
    expect(html).not.toContain('First tick')
    expect(html).not.toContain('aria-disabled="true"')
    // The live region stands, empty, until a tap: a screen reader says the message when it comes.
    expect(html).toMatch(/<p class="fw-bk-dock-say" role="status" aria-live="polite"><\/p>/)
  })

  it('a tap on Passed before the check is complete says what is still open, with the real counts, over the dock', () => {
    const read = atQuality(7)
    const needs = qcNeedsOf(read.quality?.steps ?? [], read.quality)
    // Seven of the eight are done: it asks for the one that is left, never for all of them again.
    expect(needs).toEqual({ points: 0, photos: 1 })
    expect(qcNeedsOf(atQuality(1).quality?.steps ?? [], null)).toEqual({ points: 5, photos: 2 })
    const all = { points: 6, photos: 2 }
    const t = (locale: (typeof LOCALES)[number]) => (key: string, params?: Record<string, string | number>) => {
      const words = CATALOGUE[locale]['floor-basket'] ?? {}
      const plural = params && typeof params['count'] === 'number' ? (params['count'] === 1 ? `${key}_one` : `${key}_other`) : key
      return (words[plural] ?? words[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))
    }
    expect(qcFirstWords(t('en'), all)).toBe('First tick the 6 points and take the 2 photos.')
    expect(qcFirstWords(t('it'), all)).toBe('Prima spunta 6 punti e scatta 2 foto.')
    expect(qcFirstWords(t('en'), { points: 6, photos: 0 })).toBe('First tick the 6 points.')
    expect(qcFirstWords(t('en'), needs)).toBe('First take the 1 photo.')
    // Nothing done yet: all of them.
    expect(qcNeedsOf((read.quality?.steps ?? []).map((step) => ({ ...step, done: false })), null)).toEqual({ points: 6, photos: 2 })
    // No steps in the read: its counts.
    expect(qcNeedsOf([], { ticks: { required: 4, done: 3 }, photos: { required: 1, done: 1 } })).toEqual({ points: 1, photos: 0 })
    expect(qcNeedsOf([], { ticks: { required: 4 }, photos: { required: 1 } })).toEqual({ points: 4, photos: 1 })
    const dock = dockOf(input(read))
    const html = draw(createElement(BasketDock, { model: { dock, next: deptOf(PACKING, 'en'), here: null, canAsk: false, busy: false, problem: null, said: 'First tick the 6 points and take the 2 photos.' }, onAction: () => undefined }), 'en')
    expect(html).toContain('role="status" aria-live="polite">First tick the 6 points and take the 2 photos.</p>')
    expect(html).not.toContain('aria-disabled="true"')
  })

  it('the head: Working in cyan (as the leader rows), no Problem chip; its size big with its pieces; the facts: no size and no colour chip (owb-fl-lm6 rows 1, 4, 12)', () => {
    const read = basketRead({ work: { state: 'WORKING', mine: true }, flags: { ...basketRead().flags!, problem: { callId: 'c1', typeCode: 'MATERIAL', state: 'SENT', minutes: 4, escalated: false, withCustomer: false } } })
    const html = draw(createElement(BasketPageView, { model: pageModel(read), onAction: () => undefined }), 'en')
    expect(html).toMatch(/class="fw-bk-flag fw-bk-flag-tone fw-dept-tone-cyan"><span aria-hidden="true"><svg[^]*?<\/span>Working<\/span>/)
    expect(html).not.toContain('>Problem<')
    expect(html).toContain('Suit · No. 19')
    expect(html).toContain('Kangaroo')
    // The size stands once, in the head (the size chip), and not among the facts.
    expect(html.match(/>52</g)).toHaveLength(1)
    expect(html).toMatch(/class="fw-ck-size"[^>]*><span>Size<\/span><bdi>52<\/bdi><\/span>/)
    expect(html).not.toContain('Red and black')
  })

  it('another department: Take it here carries no warning line (owb-fl-lm6 row 9)', () => {
    const read = basketRead({ here: { departmentId: 'dept-3', sameDepartment: false, onRoute: true, takeHereOperationId: 'op-3' } })
    const v = view(read)
    const dock = dockOf({ view: v, scanned: true, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })
    expect(dock.kind).toBe('takeHere')
    const html = draw(createElement(BasketPageView, { model: pageModel(read, { elsewhere: true, scanned: true, dock: { dock, next: null, here: deptOf(STITCHING, 'en'), canAsk: false, busy: false, problem: null } }), onAction: () => undefined }), 'en')
    expect(html).toContain('This basket is in another department.')
    expect(html).toContain('Take it here')
    expect(html).not.toContain('warning.')
    const docked = draw(createElement(BasketDock, { model: { dock, next: null, here: deptOf(STITCHING, 'en'), canAsk: false, busy: false, problem: null }, onAction: () => undefined }), 'en')
    expect(docked).not.toContain('fw-bk-dock-note')
  })

  it('the step bar says "Change" only once fl6\'s window exists; until fl8 no tile row', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(basketRead()), onAction: () => undefined }), 'en')
    if (STEPS_READY) expect(html).toContain('Change')
    else expect(html).not.toContain('>Change<')
    if (!HELP_READY) expect(html).not.toContain('fw-bk-tiles')
  })

  it('a dock with Pause, "Not all good" and Done keeps them in ONE row; Quality and Packing have no "Not all good"', () => {
    const model: BasketDockModel = { dock: { kind: 'working', main: 'done', pause: true, held: false, back: null }, next: deptOf(QUALITY, 'en'), here: null, canAsk: false, busy: false, problem: null }
    const html = draw(createElement(BasketDock, { model, onAction: () => undefined }), 'en')
    expect(html).toContain('fw-bk-dock-row is-three')
    expect(html).toContain('Pause')
    expect(html.indexOf('Not all good')).toBeGreaterThan(html.indexOf('Pause'))
    expect(html.indexOf('Not all good')).toBeLessThan(html.indexOf('Done'))
    expect(html).toContain('Quality')
    for (const main of ['passed', 'packed'] as const) expect(draw(createElement(BasketDock, { model: { ...model, dock: { kind: 'working', main, pause: true, held: false, back: null } }, onAction: () => undefined }), 'en'), main).not.toContain('Not all good')
  })
})

describe('the basket home at 390 px', () => {
  const homeModel = (extra: Partial<BasketHomeViewModel> = {}): BasketHomeViewModel => ({
    frame: FRAME,
    pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [STITCHING, QUALITY, PACKING].map((look) => deptOf(look, 'en')!), stations: null, problem: null, busy: false },
    state: 'ready',
    lists: homeOf(basketHome(), []),
    locale: 'en',
    readAt: 0,
    flash: null,
    ...extra,
  })
  // owb-fl-lm1: a PHONE's frame (the head, the bar) — the home's big Scan a basket in place of the tablet's scan field.
  const PHONE_FRAME = { ...FRAME, phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null }), person: 'w-1' } }

  for (const locale of LOCALES) {
    it(`draws in ${locale}: For you, the scan, the baskets here, Coming next; no key left`, () => {
      const html = draw(createElement(BasketHomeView, { model: homeModel(), onAction: () => undefined }), locale)
      expect(html.match(LEFT_KEY)?.[0] ?? null).toBeNull()
      const words = CATALOGUE[locale]['floor-basket']!
      const order = ['homePage.forYou', 'homePage.scan', 'homePage.here', 'homePage.next'].map((key) => html.indexOf(words[key]!))
      expect(order.every((at) => at > 0)).toBe(true)
      expect([...order].sort((a, b) => a - b)).toEqual(order)
    })
  }

  it('a phone: For you → the big Scan a basket → In this department (cards) → Coming next → Chains; no "Other jobs", no scan field', () => {
    const html = draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, chain: { name: 'Team wear', step: { name: 'Sleeves and finish', department: STITCHING, done: 36, total: 96 }, stepsDone: 1, steps: 6 } }), onAction: () => undefined }), 'en')
    const order = ['For you', 'fw-scanbtn', 'In this department', 'fw-bkc-list', 'Coming next', 'Team wear'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // owb-fl-lm7 (P/floor.js linesCard): this device's step, then that step's done / all pieces.
    expect(html).toContain('Sleeves and finish')
    expect(html).toContain('36/96')
    expect(html.indexOf('Sleeves and finish')).toBeLessThan(html.indexOf('36/96'))
    expect(html).not.toContain('nds-floor-scan')
    expect(html).not.toContain('Other jobs')
    expect(html).toContain('fw-bkc-go')
  })

  it('"Done today" stands only when this person reported something today', () => {
    const home = (doneToday: number | null) => draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, doneToday }), onAction: () => undefined }), 'en')
    expect(home(5)).toContain('Done today: 5')
    for (const none of [0, null]) expect(home(none)).not.toContain('Done today')
  })

  it('S5 N25: the baskets given to this person today stand first, once each, with the chip "Given to you"; none given: no such part', () => {
    const home = basketHome()
    const given = { ...home.here[0]!, givenToYou: true }
    const lists = homeOf({ ...home, given: [given] }, [])
    expect(lists.given.map((row) => row.code)).toEqual([given.code])
    expect(lists.here.map((row) => row.code)).not.toContain(given.code)
    // The first of them is the page's first card, with its button; the others stand under it, none twice.
    const waiting = { ...given, state: 'WAITING' as const, worker: null }
    const second = { ...waiting, bundleId: 'given-2', code: 'B-0999' }
    const html = draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, lists: { ...lists, given: [waiting, second], here: [] } }), onAction: () => undefined }), 'en')
    const at = (text: string) => html.indexOf(text)
    expect(at('fw-bk-mine')).toBeGreaterThan(0)
    expect(at('Start')).toBeGreaterThan(at('fw-bk-mine'))
    expect(at('fw-bk-mine')).toBeLessThan(at('Scan a basket'))
    expect(at('id="fw-bk-given"')).toBeGreaterThan(at('Start'))
    expect(at('id="fw-bk-given"')).toBeLessThan(at('In this department'))
    expect(html).toContain('No other basket here now')
    // One alone: its card says "Given to you"; no part of its own with nothing in it.
    const one = draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, lists: { ...lists, given: [waiting] } }), onAction: () => undefined }), 'en')
    expect(one).toContain('Given to you')
    expect(one).not.toContain('id="fw-bk-given"')
    // The one I work on goes on; it is not started again.
    const working = draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, lists: { ...lists, given: [{ ...waiting, state: 'WORKING', worker: { name: 'Ada', mine: true } }] } }), onAction: () => undefined }), 'en')
    expect(working).toContain('Go on')
    expect(draw(createElement(BasketHomeView, { model: homeModel(), onAction: () => undefined }), 'en')).not.toContain('fw-bk-given')
  })

  it('baskets of another team wait here: ONE line with how many and "Help: take it", one tap to Scan on a phone; none: no line', () => {
    const otherTeam = (count: number, extra: Partial<BasketHomeViewModel> = {}, home = basketHome()) =>
      draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, lists: homeOf({ ...home, otherTeam: count }, []), ...extra }), onAction: () => undefined }), 'en')
    const one = otherTeam(1)
    expect(one).toContain('1 basket of another team waits here')
    expect(one).toContain('Take it for the other team')
    expect(otherTeam(3)).toContain('3 baskets of another team wait here')
    expect(otherTeam(0)).not.toContain('another team')
    // A button on a phone; with the scan field on the page (a tablet) the line only says it.
    expect(one).toMatch(/<button[^>]*class="fw-fy [^>]*>(?:(?!<\/button>).)*another team/)
    expect(otherTeam(1, { scanField: true })).toMatch(/<div class="fw-fy [^>]*>(?:(?!<\/div>).)*another team/)
    // "No basket here now" is not said while one waits.
    const empty = basketHome({ here: [], comingNext: [] })
    expect(otherTeam(1, {}, empty)).not.toContain('No basket here now')
    expect(otherTeam(0, {}, empty)).toContain('No basket here now')
    // Who checks has every basket here in "To check": the line still stands, in its own section, and without it the section is not drawn.
    const checks = { waits: [{ ...basketHome().here[0]!, check: { state: 'RELEASE' as const } }], released: [] }
    const checker = otherTeam(1, {}, { ...empty, checks })
    expect(checker).toContain('fw-bk-check')
    expect(checker).toContain('1 basket of another team waits here')
    expect(otherTeam(0, {}, { ...empty, checks })).not.toContain('fw-bk-here')
  })

  it('a basket that only named people may open stands here: how many, and the team leader; never "No basket here now"', () => {
    const empty = basketHome({ here: [], comingNext: [] })
    const say = (onlyNamed: number, locale: 'en' | 'it' = 'en') => draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, lists: homeOf({ ...empty, onlyNamed }, []) }), onAction: () => undefined }), locale)
    expect(say(1)).toContain('1 basket here is only for named people')
    expect(say(1)).toContain('Ask your team leader')
    expect(say(1)).not.toContain('No basket here now')
    expect(say(2)).toContain('2 baskets here are only for named people')
    expect(say(2, 'it')).toContain('2 cesti qui sono solo per persone indicate')
    expect(say(0)).toContain('No basket here now')
  })

  it('owb-fl-lm7: a Chains part with no step of this device says how many steps are done of how many', () => {
    const html = draw(createElement(BasketHomeView, { model: homeModel({ frame: PHONE_FRAME, chain: { name: 'Team wear', step: null, stepsDone: 1, steps: 6 } }), onAction: () => undefined }), 'en')
    expect(html).toContain('1/6')
    expect(html).not.toContain('fw-hchain-op')
  })

  it('the department window: the note, three tiles a row in each department\'s colour, the one in force ringed, no second Close', () => {
    const pick = { ...homeModel().pick, open: true }
    // The DS window draws into <body> in a browser only: its body is drawn here; its note is the catalogue's.
    const html = draw(createElement(DepartmentTiles, { model: pick, onAction: () => undefined }), 'en')
    expect(CATALOGUE.en['floor-basket']!['dept.note']).toBe('This device stands in one department. Tap to change it.') // pin moved (fix round 21 Dec, FR-4 R3 #11): true on a tablet and on a phone
    expect(CATALOGUE.en['floor-basket']!['dept.close']).toBeUndefined()
    expect(html).toContain('fw-dpick')
    expect(html.match(/fw-dpick-tile/g)?.length).toBe(3)
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('fw-dpick-on')
  })

  it('an empty department says what it is and the next step; no department says to pick one', () => {
    const empty = draw(createElement(BasketHomeView, { model: homeModel({ lists: { forYou: [], given: [], here: [], next: [] } }), onAction: () => undefined }), 'en')
    expect(empty).toContain('No basket here now')
    const none = draw(createElement(BasketHomeView, { model: homeModel({ lists: { forYou: [], given: [], here: [], next: [] }, pick: { ...homeModel().pick, current: null } }), onAction: () => undefined }), 'en')
    expect(none).toContain('Pick your department first')
  })
})

// owb-fl-lm11 (S5 LM round 3; LF look/S5.md row 4; P/floor.js floorBasket `spec`): the leather chip is always there — what the basket
// is made of, or the open "Not decided yet" (dashed, in the warning tone: `data-open`) when the read names none.
describe('the facts\' leather chip (look row 4)', () => {
  const facts = (html: string) => html.slice(html.indexOf('fw-bk-facts'), html.indexOf('</ul>', html.indexOf('fw-bk-facts')))
  const withLeather = (leather: string | null) => {
    const read = basketRead()
    const basket = read.basket!
    return { ...read, basket: { ...basket, words: { ...basket.words, leather } } }
  }

  it('names the material when the read names it; no open chip then', () => {
    const html = facts(draw(createElement(BasketPageView, { model: pageModel(withLeather('Black')), onAction: () => undefined }), 'en'))
    expect(html).toContain('<bdi>Black</bdi>')
    expect(html).not.toContain('data-open')
  })

  for (const locale of LOCALES) {
    it(`says "${CATALOGUE[locale]['floor-basket']?.['facts.notDecided'] ?? 'Not decided yet'}" in an open chip when it names none (${locale})`, () => {
      for (const leather of [null, '  ']) {
        const html = facts(draw(createElement(BasketPageView, { model: pageModel(withLeather(leather)), onAction: () => undefined }), locale))
        expect(html).toContain('data-open')
        expect(html).toContain(CATALOGUE[locale]['floor-basket']?.['facts.notDecided'] ?? CATALOGUE.en['floor-basket']!['facts.notDecided']!)
      }
    })
  }

  it('the words in en and it', () => {
    expect(CATALOGUE.en['floor-basket']!['facts.notDecided']).toBe('Not decided yet')
    expect(CATALOGUE.it['floor-basket']!['facts.notDecided']).toBe('Non ancora deciso')
  })
})

// owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 4; design plan.md § 5zi C; P/oplus.js custSays): the line's own columns on the worker's
// basket — a short fact a chip in the warning tone with a message mark (`data-cust`), a comment ONE line "The customer says: …" under the
// chips. Made-up columns.
describe('the facts\' own columns (look row 4)', () => {
  const OWN = [
    { columnId: 'c-sizing', name: 'Sizing', kind: 'CHOICE', value: 'Made to measure' },
    { columnId: 'c-remake', name: 'Remake', kind: 'YES_NO', value: 'yes' },
    { columnId: 'c-rider', name: 'Rider number', kind: 'NUMBER', value: '19.5' },
    { columnId: 'c-needed', name: 'Needed by', kind: 'DATE', value: '2026-12-04' },
    { columnId: 'c-comment', name: 'Comment', kind: 'TEXT', value: 'Rider 19 wants the collar 1 cm lower.' },
  ] as const
  const withOwn = (ownColumns: readonly (typeof OWN)[number][] | undefined) => {
    const read = basketRead()
    return basketReadSchema.parse({ ...read, basket: { ...read.basket!, ownColumns } })
  }
  /** The facts card from its chips to its end (the line "The customer says" sits after the chips' list, inside the card). */
  const card = (html: string) => {
    const from = html.indexOf('fw-bk-facts')
    return html.slice(from, html.indexOf('</div>', html.indexOf('</ul>', from)))
  }
  const chips = (html: string) => card(html).slice(0, card(html).indexOf('</ul>'))

  it('a choice says its value, a Yes the column\'s name, a number "name: value" (its text), a day "name: day" — chips in the warning tone', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(withOwn(OWN)), onAction: () => undefined }), 'en')
    const row = chips(html)
    expect(row.match(/data-cust/g)?.length).toBe(4)
    for (const words of ['Made to measure', 'Remake', 'Rider number: 19.5', 'Needed by: 04/12/2026']) expect(row).toContain(`<bdi>${words}</bdi>`)
    // The comment is no chip: ONE line under the chips.
    expect(row).not.toContain('Rider 19 wants')
    expect(card(html)).toContain('fw-bk-says')
    expect(card(html)).toMatch(/<b>The customer says:<\/b> <bdi>Rider 19 wants the collar 1 cm lower\.<\/bdi>/)
    expect(html).not.toMatch(LEFT_KEY)
  })

  it('the chips come after the basket\'s own facts, in the order the read gives', () => {
    const row = chips(draw(createElement(BasketPageView, { model: pageModel(withOwn(OWN)), onAction: () => undefined }), 'en'))
    const at = (words: string) => row.indexOf(`<bdi>${words}</bdi>`)
    expect(at('Made to measure')).toBeLessThan(at('Remake'))
    expect(at('Remake')).toBeLessThan(at('Rider number: 19.5'))
    // After the basket's own facts (its label, its leather), as P custSays' chips close the spec row.
    expect(at('Made to measure')).toBeGreaterThan(at(basketRead().basket!.words.label!))
    expect(at('Made to measure')).toBeGreaterThan(at(basketRead().basket!.words.leather!))
  })

  it('none (an older server sends no field, or the line holds none): no chip, no line', () => {
    for (const ownColumns of [undefined, []]) {
      const html = draw(createElement(BasketPageView, { model: pageModel(withOwn(ownColumns)), onAction: () => undefined }), 'en')
      expect(html).not.toContain('data-cust')
      expect(html).not.toContain('fw-bk-says')
    }
  })

  // Urdu (the floor only) is its drafts over the English words (messagesFor('ur', …)), under the English provider as the floor draws it.
  for (const locale of ['it', 'en', 'ur'] as const) {
    it(`"The customer says" in the reader's words (${locale})`, () => {
      const messages = messagesFor(locale, ['floor', 'floor-basket'])
      const html = renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages }, createElement(BasketPageView, { model: pageModel(withOwn(OWN)), onAction: () => undefined })))
      expect(html).toContain(`<b>${messages['floor-basket']!['facts.says']}</b>`)
    })
  }

  it('the words in en, it and ur; a fact is "name: value" in every language', () => {
    expect(CATALOGUE.en['floor-basket']!['facts.says']).toBe('The customer says:')
    expect(CATALOGUE.it['floor-basket']!['facts.says']).toBe('Il cliente dice:')
    expect(URDU['floor-basket']!['facts.says']).toBe('گاہک کہتا ہے')
    for (const words of [CATALOGUE.en, CATALOGUE.it, URDU]) expect(words['floor-basket']?.['facts.own']).toBe('{name}: {value}')
  })

  it('the schema keeps every kind and refuses a kind it does not know', () => {
    expect(withOwn(OWN).basket?.ownColumns?.map((fact) => fact.kind)).toEqual(['CHOICE', 'YES_NO', 'NUMBER', 'DATE', 'TEXT'])
    const read = basketRead()
    expect(basketReadSchema.safeParse({ ...read, basket: { ...read.basket!, ownColumns: [{ columnId: 'c', name: 'Price', kind: 'MONEY', value: '10' }] } }).success).toBe(false)
  })
})
