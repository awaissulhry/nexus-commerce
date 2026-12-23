import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import { CARTON_REFUSALS } from '@nexus/factory-domain/shipping/cartons/rules'
import { CATALOGUE, messagesFor, URDU } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { basketHome, PACKING } from '../../../basket/fixtures'
import { BasketHomeView, type BasketHomeViewModel } from '../../../basket/home/view/BasketHomeView'
import { deptOf, homeOf } from '../../../basket/model'
import { signedInFrame } from '../../../frame/fixtures'
import { HomeView } from '../../../home/view/HomeView'
import { phoneNavOf } from '../../../frame/phone-nav'
import type { QueueItem } from '../../../queue/model'
import { FLOOR_NAMESPACES } from '../../routes'
import { answered, PRESS_WAIT_MS, SCAN_WAIT_MS, type BoxPage, boxRowSchema } from './api'
import { BoxesWait } from './view/BoxesPart'
import { BoxView, type BoxViewModel } from './view/BoxView'
import { BOXES, BOXES_WAIT, carton, designScreen, GLOVE, JERSEY, PACK, PACKAGING, page, shut, SUIT, CLOSED_ROW } from './fixtures'
import { BOX_LIVE_TYPES, boxesReadAgainOn } from './live'
import { boxNow, boxSizes, closedBoxOf, dayWord, firstBoxes, HARMLESS, keptScans, LABEL_COMES_MS, LABEL_PROBLEMS, labelProblemOf, labelState, lineOfPiece, nextBox, NO_SIDES, oldLabelSays, openBoxes, openBoxOf, otherWeight, pressIsOver, packageRows, pickOf, pieceRows, progressOf, refusedScans, sizeText, stageOf, tooHeavy, typedSize, weightKg, WRONG_CODES, wrongOf } from './model'
import { scannerGate } from './use-scanner-off'

/** Packing on the phone: the page's rules, worked out by hand, and every case of its screen in the floor's three languages. */

const kept = (code: string, extra: Partial<QueueItem> = {}): QueueItem => ({ kind: 'shipping.carton.scan', payload: { shipmentId: 'box-1', code }, recordedAt: null, refusal: null, ...extra }) as unknown as QueueItem
const open = page({ contents: [SUIT(1), GLOVE(), JERSEY()] }, [carton(1, 1)])

describe('the pieces of a box', () => {
  it('a scan kept on the phone counts as in, by the card or by the name a person typed; never more than the box needs', () => {
    const rows = pieceRows(open.box, [kept('BN-DEMO-0467J1-7'), kept('b-0468j1')])
    expect(pieceRows(open.box, [kept('BN-DEMO-0467J1-7'), kept('0468j1')])).toEqual(rows)
    expect(rows.map((row) => [row.name, row.packed, row.saved, row.done])).toEqual([
      ['Racing suit', 1, 0, true],
      ['Racing gloves', 0, 1, true],
      ['Team shirt', 0, 1, true],
    ])
    expect(pieceRows(open.box, [kept('BN-DEMO-0466J1-7')])[0]!.saved).toBe(0)
  })
  it('keeps only this box\'s own scans that nobody answered yet', () => {
    const items = [kept('A'), kept('B', { recordedAt: '2026-12-22T09:00:00.000Z' } as Partial<QueueItem>), kept('C', { state: 'refused', refusal: { code: 'X' } } as unknown as Partial<QueueItem>), { ...kept('D'), payload: { shipmentId: 'box-2', code: 'D' } } as QueueItem, { ...kept('E'), kind: 'production.scan.report' } as unknown as QueueItem]
    expect(keptScans(items, 'box-1').map((item) => item.payload.code)).toEqual(['A'])
    expect(refusedScans(items, 'box-1').map((item) => item.payload.code)).toEqual(['C'])
  })
  it('from the list go: a basket whose card is not read, with what the box still needs of it, and a piece without a card, one at a time', () => {
    const box = page({ contents: [JERSEY(1, 4)], baskets: [{ cellId: 'cell-jersey', code: 'BN-DEMO-0468J1-7', quantity: 5, box: null }], noCard: [{ cellId: 'cell-jersey', code: 'WO-2026-0012', quantity: 2 }] }, [carton(1, 1)]).box
    expect(pieceRows(box)[0]!.put).toEqual([{ code: 'BN-DEMO-0468J1-7', quantity: 3, cellId: null }, { code: 'WO-2026-0012', quantity: 1, cellId: 'cell-jersey' }])
    // Kept on the phone already, or all of them in: nothing to press.
    expect(pieceRows(box, [kept('b-0468j1')])[0]!.put).toEqual([])
    expect(pieceRows({ ...box, contents: [JERSEY(4, 4)] })[0]!.put).toEqual([])
  })
  it('a piece with a label of its own goes in by that label only', () => {
    const grid = [{ styleCode: 'S', styleName: 'S', colourwayCode: 'C', colourwayName: 'C', serialTracked: true, batchNumbers: [], sizes: [{ size: 'M', cellIds: ['cell-jersey'], ordered: 1, packed: 0 }] }]
    const row = pieceRows(open.box, [], grid).find((entry) => entry.cellId === 'cell-jersey')!
    expect([row.ownLabel, row.put]).toEqual([true, []])
  })
  it('draws one bar for each piece, twelve at most, and a striped one for what waits', () => {
    expect(progressOf({ pieces: 3, packed: 1, waits: null }).bars).toEqual(['in', 'out', 'out'])
    expect(progressOf({ pieces: 1, packed: 1, waits: { quantity: 1, until: null } }).bars).toEqual(['in', 'waits'])
    const many = progressOf({ pieces: 100, packed: 99, waits: null }).bars
    expect([many.length, many.filter((bar) => bar === 'in').length]).toEqual([12, 11])
    expect(progressOf({ pieces: 2, packed: 1, waits: null }, 1).packed).toBe(2)
  })
})

describe('where the packer is with a box', () => {
  const of = (box: Partial<BoxPage['box']>, cartons = [carton(1, 1)], saved = 0) => stageOf(page(box, cartons), saved)
  it('scans, then the weight, then its label', () => {
    expect(of({})).toBe('pack')
    expect(of({ contents: [SUIT(1)] })).toBe('full')
    expect(of({ contents: [SUIT(1), GLOVE()] }, [carton(1, 1)], 1)).toBe('full')
    expect(of({ contents: [SUIT(1)] }, [shut(1, 1, 1, '2')])).toBe('packed')
    expect(of({ status: 'PACKED', contents: [SUIT(1)] }, [shut(1, 1, 1, '2')])).toBe('packed')
    expect(of({ status: 'SHIPPED' })).toBe('gone')
  })
  it('a piece that joins later keeps the box open; somebody else\'s box and a held one take no scan', () => {
    expect(of({ contents: [SUIT(1)], waits: { quantity: 1, until: null } })).toBe('waiting')
    expect(of({ packer: { name: 'Omar Demo', hidden: false, mine: false, since: '2026-12-22T08:00:00Z' } })).toBe('taken')
    expect(of({ packer: { name: 'Sana Demo', hidden: false, mine: true, since: '2026-12-22T08:00:00Z' } })).toBe('pack')
    expect(of({ hold: 'CREDIT' })).toBe('hold')
  })
  it('the next box is one somebody can pack now: not this one, not held, not another packer\'s, not full', () => {
    expect(nextBox(BOXES.toPack, 'box-1')?.shipmentId).toBe('box-2')
    expect(nextBox(BOXES.toPack.filter((row) => row.shipmentId !== 'box-2'), 'box-1')?.shipmentId).toBe('box-4')
    expect(nextBox([BOXES.toPack[2]!], 'box-1')).toBeNull()
  })
})

describe('the weight', () => {
  it('goes to the office with two decimals, above 0', () => {
    expect([weightKg(6.2), weightKg(4.256), weightKg(0), weightKg(null), weightKg(Number.NaN)]).toEqual(['6.2', '4.26', null, null, null])
  })
  it('shows three sizes around the one that fits, pallets last; says when the box carries less', () => {
    expect(boxSizes(PACKAGING, 'type-m', null)).toMatchObject({ pickedId: 'type-m', shown: [{ id: 'type-s' }, { id: 'type-m' }, { id: 'type-l' }], more: [{ id: 'type-p' }] })
    expect(boxSizes(PACKAGING, 'type-m', 'type-p').shown.map((type) => type.id)).toEqual(['type-m', 'type-l', 'type-p'])
    expect(boxSizes(PACKAGING, null, null).pickedId).toBeNull()
    expect(boxSizes([PACKAGING[0]!], null, null).pickedId).toBe('type-s')
    expect([tooHeavy('6.2', PACKAGING[0]), tooHeavy('5', PACKAGING[0]), tooHeavy('999', PACKAGING[3])]).toEqual(['5', null, null])
  })
})

describe('two boxes, and an answer that never came', () => {
  const both = page({ contents: [SUIT(1), GLOVE(1), JERSEY()] }, [carton(1, 1), carton(2, 1)]).bench
  const [one, two] = both.cartons as [(typeof both.cartons)[number], (typeof both.cartons)[number]]
  it('the open box is the one the packer picked, else the one the office names; a choice is shown only when two are open', () => {
    expect(openBoxOf({ ...both, openCartonId: two.id })?.id).toBe(two.id)
    expect(openBoxOf({ ...both, openCartonId: two.id }, one.id)?.id).toBe(one.id)
    // Closed meanwhile, or gone: the pick is over.
    expect(openBoxOf({ cartons: [{ ...one, closed: true }, two], openCartonId: two.id }, one.id)?.id).toBe(two.id)
    expect(openBoxOf({ cartons: [two], openCartonId: two.id }, one.id)?.id).toBe(two.id)
    expect(openBoxes(both).map((carton) => carton.seq)).toEqual([1, 2])
    expect(openBoxes({ cartons: [{ ...one, closed: true }, two] })).toEqual([])
  })
  it('a press whose box an earlier press closed: the weight on the label is said when it is not the one typed last', () => {
    const closed = shut(1, 1, 3, '3.2000')
    expect(closedBoxOf('carton-1', { cartons: [closed] })).toBe(closed)
    expect(closedBoxOf('carton-1', { cartons: [carton(1, 3)] })).toBeNull()
    expect([otherWeight(closed, '3.4'), otherWeight(closed, '3.2'), otherWeight(closed, null)]).toEqual([true, false, false])
  })
  it('the weight window counts this box: with the scans still kept for it, without the ones for the other box; "all" only when the whole order lies in it', () => {
    const [one, two] = [carton(1, 1, { closed: false }), carton(2, 1, { closed: false })]
    const both = page({ contents: [SUIT(1), GLOVE(1), JERSEY()] }, [one, two])
    const forBox = (parcelId?: string) => kept('BN-DEMO-0468J1-7', parcelId ? { payload: { shipmentId: 'box-1', code: 'BN-DEMO-0468J1-7', parcelId } } : {})
    expect(boxNow(both, one, [])).toEqual({ pieces: 1, all: false })
    expect(boxNow(both, one, [forBox(one.id)])).toEqual({ pieces: 2, all: false })
    expect(boxNow(both, two, [forBox(one.id)])).toEqual({ pieces: 1, all: false })
    expect(boxNow(page({ contents: [SUIT(1), GLOVE(1), JERSEY()] }, [carton(1, 2)]), carton(1, 2), [forBox()])).toEqual({ pieces: 3, all: true })
    // The last piece of the order, in the second box.
    expect(boxNow(page({ contents: [SUIT(1), GLOVE(1), JERSEY(1)] }, [{ ...one, closed: true }, carton(2, 2)]), carton(2, 2), [])).toEqual({ pieces: 2, all: false })
  })
  it('"Close and print" is over when its box is closed or gone, whatever became of the answer', () => {
    expect(pressIsOver(one.id, both)).toBe(false)
    expect(pressIsOver(one.id, { cartons: [{ ...one, closed: true }, two] })).toBe(true)
    expect(pressIsOver(one.id, { cartons: [two] })).toBe(true)
    expect(pressIsOver(null, { cartons: [two] })).toBe(false)
  })
  it('a scan the office does not answer in time counts as no network: it is kept under the same key', async () => {
    vi.useFakeTimers()
    try {
      const hangs = answered(new Promise<never>(() => undefined), SCAN_WAIT_MS)
      await vi.advanceTimersByTimeAsync(SCAN_WAIT_MS)
      expect(await hangs).toEqual({ ok: false, problem: { kind: 'offline' } })
      const press = answered(new Promise<never>(() => undefined), PRESS_WAIT_MS, 'unavailable')
      await vi.advanceTimersByTimeAsync(PRESS_WAIT_MS)
      expect(await press).toEqual({ ok: false, problem: { kind: 'unavailable' } })
      expect(await answered(Promise.resolve({ ok: true as const, value: 1 }), SCAN_WAIT_MS)).toEqual({ ok: true, value: 1 })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a box that is none of the box types', () => {
  const none = boxSizes([], null, null)
  const before = [{ lengthCm: '40', widthCm: '30', heightCm: '20' }, { lengthCm: '60', widthCm: '40.5', heightCm: '40' }]
  it('three sides make a size; some of them do not', () => {
    expect(typedSize(NO_SIDES)).toEqual({ size: null, empty: true })
    expect(typedSize({ lengthCm: 40, widthCm: null, heightCm: 20 })).toEqual({ size: null, empty: false })
    expect(typedSize({ lengthCm: 40, widthCm: 30.24, heightCm: 20 })).toEqual({ size: { lengthCm: '40', widthCm: '30.2', heightCm: '20' }, empty: false })
    expect([sizeText(before[1]!), sizeText(before[1]!, true)]).toEqual(['60 × 40.5 × 40', '60 × 40,5 × 40'])
  })
  it('a factory without box types: the last typed size is picked, the first box asks it; with types the packer says which', () => {
    expect(pickOf(null, none, before)).toEqual({ kind: 'before', at: 0 })
    expect(pickOf(null, none, [])).toEqual({ kind: 'own' })
    expect(pickOf(null, boxSizes(PACKAGING, 'type-m', null), before)).toEqual({ kind: 'type', id: 'type-m' })
    expect(pickOf(null, boxSizes(PACKAGING, null, null), before)).toBeNull()
    expect(pickOf({ kind: 'own' }, boxSizes(PACKAGING, 'type-m', null), before)).toEqual({ kind: 'own' })
  })
})

describe('the styles of the page', () => {
  // The buttons of a box's own size once took the name of the page's column, and the whole page got their frame.
  it('no name of a part is given its box twice', () => {
    const css = readFileSync(new URL('./view/box.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{(?:[^{}]+\{[^{}]*\})*\s*\}/g, '')
    const boxes = css.split('}').flatMap((rule) => {
      const [names = '', body = ''] = rule.split('{')
      return /\bdisplay:/.test(body) ? names.split(',').map((name) => name.trim()).filter((name) => /^\.fw-px-[\w-]+$/.test(name)) : []
    })
    expect(boxes.length).toBeGreaterThan(20)
    expect(boxes.filter((name, index) => boxes.indexOf(name) !== index)).toEqual([])
  })
})

describe('a hand scanner fired while the window asks the weight', () => {
  const fire = (keys: readonly string[], gap: number, value: number | null) => {
    const gate = scannerGate()
    return keys.map((key, index) => gate(key, 1000 + index * gap, index === 0 ? value : 99))
  }
  it('types nothing into it: the number is again what it was before the first key, and the scan is told', () => {
    const steps = fire([...'0034043416', 'Enter'], 5, 6.2)
    expect(steps[0]).toEqual({ swallow: false })
    expect(steps.slice(1, -1).every((step) => step.swallow && step.value === 6.2 && !step.scan)).toBe(true)
    expect(steps.at(-1)).toEqual({ swallow: true, value: 6.2, scan: true })
  })
  it('a person at the keys is no scanner', () => {
    expect(fire(['6', '.', '2', 'Enter'], 260, null).some((step) => step.swallow)).toBe(false)
  })
})

describe('a scan that does not go in', () => {
  const refused = (code: string) => wrongOf({ kind: 'refused', code, message: '' } as never)
  it('has words of its own for each code the phone knows, and "put it back" for any other', () => {
    expect(refused('NOT_RELEASED')).toBe('NOT_RELEASED')
    expect(refused('SOMETHING_NEW')).toBe('other')
    expect([wrongOf({ kind: 'offline' } as never), wrongOf({ kind: 'unavailable' } as never), wrongOf({ kind: 'notFound' } as never)]).toEqual(['offline', 'unavailable', 'other'])
    for (const code of WRONG_CODES) expect(CARTON_REFUSALS as readonly string[], code).toContain(code)
  })
  it('is never red when the piece lies in the box already', () => {
    expect([...HARMLESS].sort()).toEqual(['ALREADY_PACKED', 'BASKET_IN_CARTON'])
  })
})

describe('the customer\'s package', () => {
  it('says what waits and what could be another piece; a tapped piece finds its line', () => {
    expect(packageRows(PACK).map((row) => [row.line.id, row.kind])).toEqual([['pl-glove', 'other']])
    expect(packageRows({ ...PACK, lines: [{ ...PACK.lines[1]!, waits: 1 }] }).map((row) => row.kind)).toEqual(['waits'])
    expect(packageRows(null)).toEqual([])
    expect(lineOfPiece(PACK, GLOVE())?.id).toBe('pl-glove')
    expect(lineOfPiece(PACK, SUIT())).toBeNull()
  })
})

describe('small things', () => {
  it('a label is printed, on its way, or not printed', () => {
    expect([labelState({ current: true, job: null, problem: false }), labelState({ current: true, job: 'SENT', problem: false }), labelState({ current: true, job: 'FAILED', problem: false }), labelState({ current: false, job: null, problem: false }), labelState({ current: true, job: null, problem: true })]).toEqual(['madePdf', 'printing', 'failed', 'failed', 'failed'])
    // Sent is not printed: after a while the page says what to look at, and never "Printed" before the printer said so.
    const after = (job: 'QUEUED' | 'SENT' | 'PRINTED', ms: number) => labelState({ current: true, job, problem: false, ms })
    expect([after('QUEUED', 5_000), after('QUEUED', LABEL_COMES_MS), after('SENT', LABEL_COMES_MS), after('PRINTED', LABEL_COMES_MS)]).toEqual(['printing', 'slow', 'sent', 'printed'])
    // A PDF has no printer that says anything: the page asks, on this phone and on every other.
    expect(labelState({ current: true, job: 'PDF', problem: false })).toBe('madePdf')
  })
  it('why a label did not print has words for each code, and for one nobody knows', () => {
    expect([labelProblemOf('invalid_state'), labelProblemOf('something_new'), labelProblemOf(null)]).toEqual(['invalid_state', 'other', 'other'])
    for (const code of [...LABEL_PROBLEMS, 'other']) expect(CATALOGUE.en['floor-box']![`done.why.${code}`], code).toBeTruthy()
  })
  it('a day is today, late or its date', () => {
    expect([dayWord('2026-12-22', '2026-12-22'), dayWord('2026-12-21', '2026-12-22'), dayWord('2026-12-23', '2026-12-22'), dayWord(null, '2026-12-22')]).toEqual(['today', 'late', 'day', 'none'])
  })
  it('the lists read again on what changes a box, and on nothing else', () => {
    expect([boxesReadAgainOn('shipping.carton_packed'), boxesReadAgainOn('package.moved'), boxesReadAgainOn('production.basket_flag_changed')]).toEqual([true, true, false])
    // Each one exists and is sent to a packer's phone: a name nobody sends would leave the page waiting.
    for (const type of BOX_LIVE_TYPES) expect(['shipping.pack', 'print.view'], type).toContain(EVENT_CATALOGUE.get(type, 1)?.live?.floor)
  })
})

// ---- the screen --------------------------------------------------------------------------------------------------------------------

const TOP = Object.keys(JSON.parse(readFileSync(new URL('../../../../../messages/en/floor-box.json', import.meta.url), 'utf8')) as Record<string, unknown>)
const LEFT_KEY = new RegExp(`(?:^|[\\s>"])(?:${TOP.join('|')})\\.[a-zA-Z_]+(?:\\.[a-zA-Z_]+)*(?=[\\s<"])`)
function draw(node: ReturnType<typeof createElement>, locale: 'en' | 'it' | 'ur'): string {
  return renderToString(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, FLOOR_NAMESPACES) }, node))
}

describe('every case draws in the floor\'s three languages', () => {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  for (const locale of ['en', 'it', 'ur'] as const) {
    it(`${locale}: no key left on the page`, () => {
      for (const item of designScreen.cases) {
        const html = draw(createElement(View, { model: { ...item.model, locale: locale === 'it' ? 'it' : 'en', rtl: locale === 'ur' } }), locale)
        expect(html.length, item.id).toBeGreaterThan(300)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
      }
    })
  }
  it('Urdu has every word of it', () => {
    expect(Object.keys(CATALOGUE.en['floor-box']!).filter((key) => !(key in URDU['floor-box']!))).toEqual([])
  })

  const html = (id: string) => draw(createElement(View, { model: designScreen.cases.find((item) => item.id === id)!.model }), 'en')

  it.each(['en', 'it', 'ur'] as const)('%s: a box of an order that is only for named people says so, by its own number, and names nothing; it is packed all the same', (locale) => {
    const ask = { en: 'Restricted: ask the team leader', it: 'Riservato: chiedi al capo squadra', ur: 'محدود: ٹیم لیڈر سے پوچھیں' }[locale]
    const at = (id: string) => draw(createElement(View, { model: { ...designScreen.cases.find((item) => item.id === id)!.model, locale: locale === 'it' ? 'it' : 'en', rtl: locale === 'ur' } }), locale)
    const list = at('list-named')
    expect(list.split(ask).length - 1).toBe(2)
    for (const number of ['SH-2026-0011', 'SH-2026-0012']) expect(list).toContain(number)
    expect(list).toContain('SEED-K2')
    const box = at('open-named')
    expect(box).toContain(ask)
    expect(box).toContain('B-0466J1')
    // Never an empty place where a name stood.
    expect(box).not.toMatch(/<strong><\/strong>|aria-label="[:,]/)
    for (const name of ['Racing suit', 'Racing gloves', 'Black and red', 'SEED-B4']) expect(box).not.toContain(name)
  })

  it('the office leaves the customer empty: the box is called by its own number', () => {
    const sent = { ...CLOSED_ROW, customer: '' }
    expect(boxRowSchema.parse(sent)).toMatchObject({ onlyNamed: true, customer: 'SH-2026-0011' })
    expect(boxRowSchema.parse({ ...sent, onlyNamed: undefined, customer: 'SEED-K2' })).toMatchObject({ customer: 'SEED-K2' })
  })

  it('the first page takes the first three boxes; with none to pack it says nothing', () => {
    expect(firstBoxes(BOXES)).toMatchObject({ waiting: 4, toPack: BOXES.toPack.slice(0, 3) })
    expect(firstBoxes({ ...BOXES, toPack: [], waiting: 0 })).toBeNull()
    expect(firstBoxes(null)).toBeNull()
  })
  it('after a press without an answer nobody is asked at once to mark the box by hand: the office may still be ending it', () => {
    const { model } = designScreen.cases.find((item) => item.id === 'not-marked')!
    const words = (settling: boolean) => draw(createElement(View, { model: { ...model, done: { ...model.done!, settling } } }), 'en')
    const ask = CATALOGUE.en['floor-box']!['done.tell']!
    expect(words(false)).toContain(ask)
    expect(words(true)).not.toContain(ask)
  })
  it('two boxes open: the lower button closes the one the pieces go into, it begins no third one', () => {
    expect(html('two-open')).toMatch(/Close box \d/)
    expect(html('two-open')).not.toContain('Box 3')
    expect(html('scan-in')).toContain('Box 2')
  })
  it('a phone has the camera on; a tablet has its hand scanner\'s field and two columns', () => {
    expect(html('scan-in')).toContain('fw-px-cam')
    expect(html('tablet')).not.toContain('fw-px-cam')
    expect(html('tablet')).toContain('data-wide="true"')
    expect(html('scan-in')).not.toContain('data-wide')
  })
  it('what stops the packer is said, with the next box one tap away', () => {
    for (const id of ['taken', 'hold', 'paper']) expect(html(id), id).toContain('Next box: SEED-K2')
    expect(html('paper')).toContain('Quinn Demo')
    expect(html('taken')).toContain('Omar Demo')
  })
  it('a label that waits at the printer: what to look at and a PDF, no second press that would make two; later it may be printed again', () => {
    expect(html('label-slow')).toContain('It waits at the printer. Is it on?')
    expect(html('label-slow')).toContain('As a PDF')
    expect(html('label-slow')).not.toContain('>Again<')
    expect(html('label-sent')).toContain('Nothing came out?')
    expect(html('label-sent')).toContain('>Again<')
  })
  it('a label that is not good any more: red on the packed row, on the box what to do with one press; never "it did not print"', () => {
    const row = { ...BOXES.packed[0]!, paper: null }
    const line = (labelsDue: number[]) => draw(createElement(BoxesWait, { boxes: { ...BOXES_WAIT, toPack: [{ ...row, labelsDue }] }, rtl: false, now: 0, onOpen: () => undefined, onAll: () => undefined }), 'en')
    expect(line([1])).toContain('Print the label of box 1')
    expect(line([1, 3])).toContain('Print the labels of boxes 1, 3')
    expect(line([])).not.toContain('Print the label')
    // On hold, or without its paper: the row says both, what holds it first.
    const both = draw(createElement(BoxesWait, { boxes: { ...BOXES_WAIT, toPack: [{ ...row, hold: 'CREDIT', labelsDue: [1] }] }, rtl: false, now: 0, onOpen: () => undefined, onAll: () => undefined }), 'en')
    expect(both.indexOf('On hold')).toBeGreaterThan(-1)
    expect(both.indexOf('On hold')).toBeLessThan(both.indexOf('Print the label of box 1'))
    expect(html('label-old')).toContain('This label is not good any more')
    expect(html('label-old')).toContain('>Print<')
    expect(html('label-old')).not.toContain('It did not print')
    expect([labelState({ current: false, job: null, problem: false, before: true }), labelState({ current: false, job: null, problem: false, before: false })]).toEqual(['old', 'failed'])
  })
  it('a box opened again says that its old label goes away; a box that never had one does not', () => {
    expect(html('opened-again')).toContain('This box had a label. Throw it away')
    expect(html('full')).not.toContain('This box had a label')
    // At the printer already: it can not be called back.
    expect(html('opened-again-sent')).toContain('Throw it away, also if it comes out only now')
  })
  it('garments without a label are said while they go in and when the box is closed; not on a box that somebody else packs', () => {
    const at = (id: string) => draw(createElement(BoxView, { model: designScreen.cases.find((item) => item.id === id)!.model as BoxViewModel, owed: 'OWED-CARD', onAction: () => undefined }), 'en').includes('OWED-CARD')
    expect(['full', 'done', 'taken'].map(at)).toEqual([true, true, false])
  })
  it('two labels may come out: the page says which one is right', () => {
    // The printer prints them one after the other. Never by the weight: the label does not print it unless somebody chose it.
    expect(html('two-labels')).toContain('Two labels may come out. The last one is the right one.')
    expect(html('two-labels')).not.toMatch(/fw-px-label[^]*?\d kg[^]*?<\/div>/)
    expect(html('done')).not.toContain('Two labels')
    // The new one did not print, or nobody printed it, or it is at another printer: the last one that comes out is the OLD one.
    expect(html('two-labels-failed')).toMatch(/It did not print[^<]*\. The old label may still come out\. Throw it away\./)
    expect(['done', 'label-failed'].map((id) => [html(id).includes('The box is closed'), html(id).includes('Put this label on it')])).toEqual([[true, true], [true, false]])
    expect(html('two-labels-failed')).not.toContain('The last one')
    expect((['printing', 'slow', 'sent', 'printed', 'failed', 'old', 'madePdf'] as const).map((label) => oldLabelSays(label, true))).toEqual(['done.two', 'done.two', 'done.two', 'done.two', 'done.oldComes', 'done.oldComes', 'done.twoPdf'])
    expect(oldLabelSays('printing', false)).toBe('done.oldComes')
  })
  it('a closed box without a weight is weighed first; the next box is not a second blue button', () => {
    expect(html('not-weighed')).toContain('Box 1 has no weight yet')
    expect(html('not-weighed')).toContain('Weigh box 1')
    expect(html('not-weighed')).not.toContain('It is packed')
    const blue = (id: string) => (html(id).match(/nds-floor-btn primary/g) ?? []).length
    expect([blue('not-weighed'), blue('not-marked'), blue('done')]).toEqual([1, 1, 1])
  })
  it('a label made as a PDF asks whether it is on the box, and makes the PDF again', () => {
    expect(html('label-pdf')).toContain('Made as a PDF. Is it on the box?')
    expect(html('label-pdf')).toContain('>Again<')
  })
  it('the list says of a full box that it only waits for its paper', () => {
    const row = BOXES.toPack.find((entry) => entry.paper !== null)!
    const list = (packed: number) => draw(createElement(BoxesWait, { boxes: { ...BOXES_WAIT, toPack: [{ ...row, packed }] }, rtl: false, now: 0, onOpen: () => undefined, onAll: () => undefined }), 'en')
    expect(list(row.pieces)).toContain('All in. The paper is missing: ask Quinn Demo')
    expect(list(0)).toContain('Paper missing: Quinn Demo')
    // The app asked, or the office: the packer has nobody to look for.
    const asked = draw(createElement(BoxesWait, { boxes: { ...BOXES_WAIT, toPack: [{ ...row, packed: row.pieces, paper: { ...row.paper!, asked: 'Ada Demo' } }] }, rtl: false, now: 0, onOpen: () => undefined, onAll: () => undefined }), 'en')
    expect(asked).toContain('All in. Ada Demo was asked for the paper')
  })
  it('a box closed but not marked packed asks for the one press that is left', () => {
    expect(html('not-marked')).toContain('It is packed')
    expect(html('done')).not.toContain('It is packed')
  })
  it('a label of the test mode says that it is a test', () => {
    expect(html('courier-label')).toContain('TEST label')
  })
})

describe('the packing home', () => {
  const home = (extra: Partial<BasketHomeViewModel>): BasketHomeViewModel => ({
    frame: signedInFrame('tile.baskets', { showHome: false, device: 'phone', phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null }), person: 'w-1' } }),
    pick: { current: deptOf(PACKING, 'en'), open: false, departments: [], stations: null, problem: null, busy: false },
    state: 'ready',
    lists: homeOf(basketHome(), []),
    locale: 'en',
    readAt: 0,
    flash: null,
    ...extra,
  })
  it('boxes to pack first, the packed ones that wait, then the baskets here', () => {
    const drawn = draw(createElement(BasketHomeView, { model: home({ boxes: BOXES, boxesReadAt: 0 }), onAction: () => undefined }), 'en')
    const at = ['Boxes to pack', 'fw-px-packed', 'In this department'].map((word) => drawn.indexOf(word))
    expect(at.every((place) => place > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(drawn).toContain('Pack 3 pieces')
  })
  it('a phone that did not say where it stands: how many wait, the first few with one tap each, and the way to all', () => {
    for (const drawn of [
      draw(createElement(BasketHomeView, { model: home({ boxesWait: BOXES_WAIT, boxesReadAt: 0 }), onAction: () => undefined }), 'en'),
      draw(createElement(HomeView, { model: { frame: signedInFrame('home.title', { showHome: false }), mode: null, tiles: [], notice: { due: false, blocksScans: false }, boxes: { read: BOXES_WAIT, now: 0, rtl: false } } }), 'en'),
    ]) {
      expect(drawn).toContain('4 boxes wait to be packed')
      expect(BOXES_WAIT.toPack.map((row) => drawn.includes(row.customer))).toEqual([true, true, true])
      expect(drawn).toContain('See all 4')
      expect(drawn).not.toContain('Boxes to pack')
    }
    const one = draw(createElement(BasketHomeView, { model: home({ boxesWait: { ...BOXES_WAIT, toPack: BOXES_WAIT.toPack.slice(0, 1), waiting: 1 }, boxesReadAt: 0 }), onAction: () => undefined }), 'en')
    expect(one).toContain('1 box waits to be packed')
    expect(one).not.toContain('See all')
  })
  it('anywhere else: no such part', () => {
    expect(draw(createElement(BasketHomeView, { model: home({ boxes: null }), onAction: () => undefined }), 'en')).not.toContain('Boxes to pack')
  })
})
