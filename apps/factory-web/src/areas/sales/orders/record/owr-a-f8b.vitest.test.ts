import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../../lib/department/model'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { basketCardSchema, type BasketCard } from '../../../../lib/production/baskets-board'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import { base } from './fixtures'
import { ORDER_FLOW_NS } from './flow-words'
import { ready } from './overview/fixtures'
import { linesProgressOf } from './overview/lines-progress'
import { basketPictureOf, basketsAnswerOf, flowWhyOf, leadOf, newestSinceOf, nowSentenceOf, problemBasketsOf, qualityOf } from './production/flow-now'
import type { OrderRecordModel } from './record-model'
import { WaitActsContext } from './view/RequestsSection'
import { BasketRows } from './view/production/FlowProduction'
import { FlowNow } from './view/production/FlowNow'
import { NowSection } from './view/production/NowSection'
import { ProblemsSection } from './view/production/ProblemsSection'
import { WorkOrdersSection } from './view/production/WorkOrdersSection'

/**
 * owr-a-f8b (F8 rows 26, 29, 30 + F18 W6 part 2, W16 part 2; prototype rec.js productionTab) — the office order's Production tab, as P draws
 * it: ONE next door in Production now (Print and start the work… · Open the problem · Ship…); a Baskets row with the line's picture, On
 * hold, the red problem flag and "Set by hand"; "N baskets wait for a decision."; Problems & holds with the basket problems ("Solved" for
 * who answers the floor's calls) and the steps set by hand; "<b>Stitching</b> → Quality next · since 28/11."; "Quality check: n of m
 * passed."; P's "N problems on the floor."; the Overview's Where table says the basket's name. Made-up data (example names only).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const word = (locale: 'en' | 'it', key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]
const STITCH = { no: 4, tone: 'cyan', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'dept-4' } as unknown as Department
const CUT = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'dept-2' } as unknown as Department
const QUALITY_LOOK = { id: 'dept-5', number: 5, name: 'Quality check', shortName: 'Quality', tone: 'purple', icon: 'shield', nameI18n: { it: 'Controllo qualità' } }
const card = (over: Partial<BasketCard> & { readonly bundleId: string }): BasketCard => ({ code: `BN-NZ-${over.bundleId}-1`, state: 'WAITING', progress: { done: 0, total: 6 }, late: null, worker: null, ...over }) as BasketCard
const problem = (typeCode: string, callId = `call-${typeCode}`) => ({ problem: { typeCode, callId } })
type Flow = NonNullable<OrderRecordModel['flow']>
const flowOf = (baskets: readonly { readonly card: BasketCard; readonly dept: Department | null }[], solve?: Flow['solve']) => ({ legs: null, baskets, departments: null, basketPeople: null, restrict: { may: false, now: null, busy: false, problem: null }, design: { state: null, may: false, held: null, busy: false, problem: null }, notices: { rows: null, busy: null, problem: null, may: false }, ...(solve ? { solve } : {}) }) as unknown as Flow

describe('the board card as S5 sends it (owr-a-f8s fields): hand, next, since, qualityDone, onHold, picture, problem with its call', () => {
  it('parses every field as sent; an older answer without them parses as before; the dead byHand is gone', () => {
    const parsed = basketCardSchema.parse({
      bundleId: 'b-1',
      hand: { by: 'Sam Example', at: '2026-11-28T13:05:00Z' },
      next: QUALITY_LOOK,
      since: '2026-11-28T13:05:00Z',
      qualityDone: false,
      onHold: true,
      picture: { fileId: 'f-1', src: '/local-files?token=t1' },
      flags: { problem: { callId: 'call-1', typeCode: 'MACHINE', minutes: 12, escalated: false }, late: false },
    })
    expect(parsed.hand).toEqual({ by: 'Sam Example', at: '2026-11-28T13:05:00Z' })
    expect(parsed.next?.shortName).toBe('Quality')
    expect(parsed.since).toBe('2026-11-28T13:05:00Z')
    expect(parsed.qualityDone).toBe(false)
    expect(parsed.onHold).toBe(true)
    // a path on the API opens through this app's /api, as the order lines' pictures
    expect(parsed.picture).toEqual({ fileId: 'f-1', src: '/api/local-files?token=t1' })
    expect(parsed.flags?.problem).toMatchObject({ callId: 'call-1', typeCode: 'MACHINE' })
    const older = basketCardSchema.parse({ bundleId: 'b-2' })
    expect([older.hand, older.next, older.since, older.qualityDone, older.onHold, older.picture]).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
    expect(basketCardSchema.parse({ bundleId: 'b-3', hand: null, next: null, since: null, qualityDone: null, picture: { fileId: 'f-2', src: null } })).toMatchObject({ hand: null, next: null, since: null, qualityDone: null, picture: { src: null } })
    expect(read('lib/production/baskets-board.ts')).not.toContain('byHand')
  })
})

describe('W6 part 2: "<b>Stitching</b> → Quality next · since 28/11." (P rec.js:440)', () => {
  const lead = (next: BasketCard['next'], since: string | null = null) => ({ card: card({ bundleId: '0401', progress: { done: 2, total: 6 }, ...(next !== undefined ? { next } : {}), since }), dept: STITCH })
  const ahead = { card: card({ bundleId: '0402', progress: { done: 4, total: 6 }, since: '2026-11-30T08:00:00Z' }), dept: CUT }
  it('the lead basket\'s next DEPARTMENT (its own route), its short name in the page\'s language; none follows: ready to ship; an older answer: not said', () => {
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [lead(QUALITY_LOOK as BasketCard['next']), ahead], locale: 'en' })).toEqual({ kind: 'lead', dept: 'Stitching', next: { kind: 'dept', short: 'Quality' }, since: '2026-11-30T08:00:00Z' })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [lead(null)], locale: 'en' })).toEqual({ kind: 'lead', dept: 'Stitching', next: { kind: 'ready' }, since: null })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [lead(undefined)], locale: 'en' })).toEqual({ kind: 'lead', dept: 'Stitching', next: null, since: null })
    // the band chip's rule is the same and unchanged
    expect(leadOf([lead(null), ahead])).toEqual({ kind: 'dept', dept: STITCH })
  })
  it('since: the newest move of the order\'s baskets (none moved: no since)', () => {
    expect(newestSinceOf([lead(null, '2026-11-28T13:05:00Z'), ahead])).toBe('2026-11-30T08:00:00Z')
    expect(newestSinceOf([lead(null)])).toBeNull()
  })
  it('drawn: only the department bold, the next department, " · since 28/11" — in English and Italian', () => {
    const value = order('IN_PRODUCTION')
    const model = { ...base('owner', value, { tab: 'production', production: ready() }).record, flow: flowOf([lead(QUALITY_LOOK as BasketCard['next'], '2026-11-28T13:05:00Z')]) }
    const en = render(createElement(FlowNow, { order: value, model }), 'en')
    expect(en).toContain('<b>Stitching</b> → Quality next · since 28/11.')
    // a fixed department nobody renamed says the catalogue's short name in the page's language (departmentOfAnswer)
    expect(textOf(render(createElement(FlowNow, { order: value, model }), 'it'))).toContain('Stitching → poi Qualità · dal 28/11.')
    const toReady = { ...model, flow: flowOf([lead(null)]) }
    expect(render(createElement(FlowNow, { order: value, model: toReady }), 'en')).toContain('<b>Stitching</b> → ready to ship next.')
  })
})

describe('rows 26, 29, 30: the baskets that wait for a decision (P rec.js:47 probs, :447 wait)', () => {
  const sick = { card: card({ bundleId: '0405', flags: problem('MACHINE') }), dept: STITCH }
  const readySick = { card: card({ bundleId: '0406', flags: problem('PAPER') }), dept: null }
  const fine = { card: card({ bundleId: '0407' }), dept: CUT }
  it('every basket with an open problem, a ready-to-ship one too (the board lists no shipped basket); "N baskets wait for a decision."; none: no answer', () => {
    expect(problemBasketsOf([fine, sick, readySick]).map((entry) => [entry.card.bundleId, entry.problem.callId])).toEqual([
      ['0405', 'call-MACHINE'],
      ['0406', 'call-PAPER'],
    ])
    expect(problemBasketsOf(null)).toEqual([])
    expect(basketsAnswerOf({ status: 'IN_PRODUCTION', baskets: [fine, sick], lines: [] })).toEqual({ kind: 'wait', count: 1 })
    expect(basketsAnswerOf({ status: 'READY', baskets: [fine, sick, readySick], lines: [] })).toEqual({ kind: 'wait', count: 2 })
    expect(basketsAnswerOf({ status: 'IN_PRODUCTION', baskets: [fine], lines: [] })).toEqual({ kind: 'quiet' })
    expect([word('en', 'owr.baskets.wait_one'), word('en', 'owr.baskets.wait_other')]).toEqual(['{count} basket waits for a decision.', '{count} baskets wait for a decision.'])
  })
  it('At risk: P\'s "2 problems on the floor." after the read\'s own reason, before the floor\'s asks', () => {
    const plain = { kind: 'fromDates' as const, plan: null, promise: '2026-12-17' }
    const at = { health: 'AT_RISK', why: plain, promise: '2026-12-17', stops: 2, problems: 2, floorAsks: 1, today: '2026-12-05', status: 'IN_PRODUCTION' }
    expect(flowWhyOf(at)).toEqual({ kind: 'problems', count: 2 })
    expect(flowWhyOf({ ...at, problems: 0 })).toEqual({ kind: 'floorAsks', count: 1 })
    expect([word('en', 'owr.now.why.problems_other'), word('it', 'owr.now.why.problems_other')]).toEqual(['{count} problems on the floor.', '{count} problemi in reparto.'])
    // FlowNow counts them among what stops the order (Problems & holds' own count) and passes them on
    const flow = read('areas/sales/orders/record/view/production/FlowNow.tsx')
    expect(flow).toContain('.strips.length + gatesOf(model.links).length + problems,')
    expect(flow).toContain("return f('owr.now.why.problems', { count: why.count })")
  })
  it('Quality check: of the baskets whose route has a quality step, how many passed; none such: no sentence (P rec.js:460)', () => {
    expect(qualityOf([{ card: card({ bundleId: 'a', qualityDone: true }), dept: null }, { card: card({ bundleId: 'b', qualityDone: false }), dept: STITCH }, { card: card({ bundleId: 'c', qualityDone: null }), dept: CUT }])).toEqual({ done: 1, of: 2, skipped: null })
    // taken past the step by hand: not passed; who did, once, where the reader may see the name
    const skipped = (bundleId: string, by: string | null) => ({ card: card({ bundleId, qualityDone: false, qualitySkipped: { by } }), dept: null })
    expect(qualityOf([skipped('a', 'Sam Example'), skipped('b', 'Sam Example'), skipped('c', null)])).toEqual({ done: 0, of: 3, skipped: { count: 3, by: ['Sam Example'] } })
    expect(qualityOf([{ card: card({ bundleId: 'c', qualityDone: null }), dept: CUT }])).toBeNull()
    expect(qualityOf(null)).toBeNull()
  })
})

describe('row 29: a Baskets row (P rec.js:451-452)', () => {
  const lineCard = card({ bundleId: '0405', salesOrderLineId: LINE_RED, picture: { fileId: 'f-order', src: 'https://files.example.com/order.png' } })
  it('the picture: the LINE\'s garment picture (by the card\'s order line), else the order\'s, else none', () => {
    const lines = [{ id: LINE_BLK, picture: null }, { id: LINE_RED, picture: { small: { url: 'https://files.example.com/line-red.png' } } }]
    expect(basketPictureOf(lineCard, lines)).toBe('https://files.example.com/line-red.png')
    expect(basketPictureOf({ ...lineCard, salesOrderLineId: LINE_BLK }, lines)).toBe('https://files.example.com/order.png')
    expect(basketPictureOf({ salesOrderLineId: null, picture: null }, lines)).toBeNull()
  })
  it('Piece = picture 30 px + name; Where = chip · On hold · state · the red problem in P\'s words · "Set by hand" with its hint; tinted; no late tag', () => {
    const rows = [
      { card: card({ bundleId: '0405', state: 'WORKING', onHold: true, flags: problem('MACHINE'), hand: { by: 'Sam Example', at: '2026-11-28T13:05:00Z' }, late: { days: 2 } }), dept: STITCH },
      { card: card({ bundleId: '0406', hand: { by: null, at: '2026-11-28T13:05:00Z' } }), dept: CUT },
    ]
    const html = render(createElement(BasketRows, { baskets: rows, mayMove: false, onOpen: () => undefined, pictureOf: (entry: BasketCard) => (entry.bundleId === '0405' ? 'https://files.example.com/line-red.png' : null) }), 'en')
    expect(html).toMatch(/<img class="fw-flow-btable-pic" src="https:\/\/files\.example\.com\/line-red\.png" alt="" width="30" height="30"/)
    expect(html.match(/<img /g)?.length).toBe(1)
    const text = textOf(html)
    for (const words of ['B-0405', 'Stitching', 'On hold', 'Working', 'Machine problem', 'Set by hand']) expect(text, words).toContain(words)
    expect(text).not.toContain('Late · 2 days')
    expect(html).toContain('<tr class="is-problem">')
    expect(html).toContain('title="Moved by Sam Example, 28/11 14:05"')
    expect(html).toContain('title="Moved by hand, 28/11 14:05"')
    expect(html).toContain('fw-flow-hand')
    const it_ = textOf(render(createElement(BasketRows, { baskets: rows, mayMove: false, onOpen: () => undefined }), 'it'))
    for (const words of ['In sospeso', 'Problema alla macchina', 'Impostato a mano']) expect(it_, words).toContain(words)
  })
  it('the answer: "1 basket waits for a decision." in bold (no longer "are late")', () => {
    const value = order('IN_PRODUCTION')
    const model = { ...base('owner', value, { tab: 'production', production: ready() }).record, flow: flowOf([{ card: card({ bundleId: '0405', flags: problem('DAMAGED') }), dept: STITCH }]) }
    const html = render(createElement(WorkOrdersSection, { order: value, model }), 'en')
    expect(html).toContain('<b>1 basket waits for a decision.</b>')
    expect(textOf(html)).toContain('Damaged piece')
  })
})

describe('row 30: Problems & holds — the basket problems ("Solved"), the steps set by hand, the count, the quality words', () => {
  const value = order('IN_PRODUCTION')
  const baskets = [
    { card: card({ bundleId: '0405', flags: problem('MATERIAL', 'call-7'), qualityDone: false }), dept: STITCH },
    { card: card({ bundleId: '0406', hand: { by: 'Sam Example', at: '2026-11-28T13:05:00Z' }, qualityDone: true }), dept: CUT },
    { card: card({ bundleId: '0407', flags: problem('PAPER', 'call-8') }), dept: null },
  ]
  const draw = (may: boolean, locale: 'en' | 'it' = 'en') => render(createElement(ProblemsSection, { order: value, model: { ...base('owner', value, { tab: 'production', production: ready() }).record, flow: flowOf(baskets, { may, busy: null, problem: null }) } }), locale)
  it('who answers the floor\'s calls reads "Solved"; the others the row only; the hand row "· Sam · 28/11"; the quality count', () => {
    const html = draw(true)
    const text = textOf(html)
    expect(text).toContain('2 things stop this order.')
    expect(text).toContain('B-0405 Material missing')
    expect(text).toContain('B-0407 Page lost or damaged')
    expect(html).toContain('<b class="fw-pt-basket">B-0405</b>')
    expect(text).toContain('Solved')
    expect(text).toContain('B-0406 its step was set by hand Sam · 28/11')
    expect(text).toContain('Quality check: 1 of 2 passed.')
    expect(text).not.toContain('Quality check: passed.')
    expect(textOf(draw(false))).not.toContain('Solved')
    const it_ = textOf(draw(true, 'it'))
    for (const words of ['Manca il materiale', 'Risolto', 'il suo passo è stato impostato a mano', 'Controllo qualità: 1 di 2 superati.']) expect(it_, words).toContain(words)
  })
  it('the wiring: the basket window\'s own call through the page\'s flow actions, only with production.calls.answer; the count adds the problems', () => {
    const section = read('areas/sales/orders/record/view/production/ProblemsSection.tsx')
    expect(section).toContain('const stops = strips.length + gates + problems.length')
    expect(section).toContain('count={flow ? stops + floorCount || null : undefined}')
    expect(section).toContain('onClick={() => actions?.flow?.onSolve?.(problem.callId)}')
    // the basket's name is P's plain bold mono text (rec.js:462 `<b class="mono nw">`), never a button
    expect(section).toContain('<AlertTriangle size={14} aria-hidden /> <b className="fw-pt-basket">{card.code ? basketNameOf(card.code) : (card.label ?? \'—\')}</b> {problemWords(problem.typeCode)}')
    expect(section).not.toContain('openBasket')
    const flow = read('areas/sales/orders/record/band/use-order-flow.ts')
    expect(flow).toContain("const maySolve = permissions.includes('production.calls.answer')")
    expect(flow).toContain('solveCall(api, callId)')
    expect(flow).toContain('onBaskets()')
  })
})

describe('row 26: ONE next door in Production now (P rec.js:442-443, :445)', () => {
  const now = (status: 'CONFIRMED' | 'IN_PRODUCTION' | 'READY', baskets: readonly { readonly card: BasketCard; readonly dept: Department | null }[], acts: boolean) => {
    const value = order(status)
    const record = base('owner', value, { tab: 'production', production: ready() }).record
    const model = { ...record, can: { ...record.can, printStart: true /* production.print.start: the band's Print and start the work… */ }, flow: flowOf(baskets) }
    const section = createElement(NowSection, { order: value, model })
    return render(acts ? createElement(WaitActsContext.Provider, { value: { onAct: () => undefined, onFloorDone: () => undefined } }, section) : section, 'en')
  }
  it('Confirmed: "Print and start the work…" plain; a basket problem: "Open the problem" primary; no page windows: no Print door', () => {
    const printing = now('CONFIRMED', [], true)
    expect(textOf(printing)).toContain('Print and start the work…')
    const sick = [{ card: card({ bundleId: '0405', flags: problem('UNCLEAR') }), dept: STITCH }]
    const open = now('IN_PRODUCTION', sick, true)
    expect(textOf(open)).toContain('Open the problem')
    expect(open).toMatch(/nds-btn[^"]*primary[^"]*"[^>]*>(<svg[\s\S]*?<\/svg>)?\s*Open the problem/)
    expect(textOf(now('CONFIRMED', [], false))).not.toContain('Print and start the work…')
  })
  it('the source: the band\'s own rule, F3a\'s page windows, the tab\'s basket window; first in the head', () => {
    const section = read('areas/sales/orders/record/view/production/NowSection.tsx')
    expect(section).toContain('const band = model.flow ? bandStepOf(order, model.can, readOnlyOnPage(')
    expect(section).toContain("onClick={() => waitActs.onAct('printStart')}")
    expect(section).toContain("onClick={() => waitActs.onAct('ship')}")
    expect(section).toContain('onClick={() => openBasket(firstProblem.bundleId)}')
    expect(section).toContain('buttons={[...(door ? [door] : []), ...(askFlag ? [askFlag] : []), ...(askButton ? [askButton] : []), ...(rush ? [rush] : [])]}')
  })
})

describe('the lead\'s condition: "Set by hand" and "late" still show on the order page', () => {
  it('set by hand: the Baskets row\'s tag and Problems & holds\' hand rows; late: From the floor (its Will be late rows), the order\'s health and Dates', () => {
    expect(read('areas/sales/orders/record/view/production/FlowProduction.tsx')).toContain("{f('baskets.byHand')}")
    expect(read('areas/sales/orders/record/view/production/ProblemsSection.tsx')).toContain("{f('owr.holds.handRow')}")
    expect(read('areas/sales/orders/record/view/ProductionTab.tsx')).toContain('<FromTheFloorPart companyId={order.companyId} orderId={order.id} />')
    const floor = read('areas/production/baskets/parts/from-the-floor/FromTheFloorView.tsx')
    expect(floor).toContain('<LateRow key={late.id} late={late} open>')
    expect(floor).toContain('<BasketWords codes={late.basketCodes} />')
  })
})

describe('W9: the Overview\'s Where table names a basket as the floor does ("B-0405")', () => {
  it('the first basket of a line by its name, never its card code', () => {
    const value = order('IN_PRODUCTION')
    const out = linesProgressOf(value.lines, [{ card: card({ bundleId: 'x', code: 'BN-NZ-0405-1', salesOrderLineId: LINE_BLK }), dept: STITCH }])
    expect(out.rows[0]!.basket).toBe('B-0405')
  })
})

describe('the new words, en AND it, never the ⋯ glyph', () => {
  it.each(['owr.now.lead', 'owr.now.leadReady', 'owr.now.openProblem', 'owr.now.why.problems_one', 'owr.now.why.problems_other', 'owr.baskets.wait_one', 'owr.baskets.wait_other', 'owr.baskets.onHold', 'owr.baskets.problem', 'owr.baskets.handHint', 'owr.baskets.handHintNoName', 'owr.holds.quality', 'owr.holds.solved', 'owr.holds.solveFailed', 'owr.holds.handRow'])('%s', (key) => {
    for (const locale of LOCALES) {
      expect(typeof word(locale, key), `${locale} ${key}`).toBe('string')
      expect(String(word(locale, key))).not.toContain('⋯')
    }
  })
  it('the keys made unused are gone (late answer, late tag, the final verdict in the answer)', () => {
    for (const locale of LOCALES) for (const key of ['owr.baskets.late_one', 'owr.baskets.late_other', 'baskets.late_one', 'baskets.late_other', 'owr.holds.final.PASSED', 'owr.holds.final.FAILED', 'owr.holds.final.WAITING']) expect(word(locale, key), `${locale} ${key}`).toBeUndefined()
  })
})
