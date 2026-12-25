import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { chainSchema, type ChainBehalf } from '../../areas/production/chains/api'
import { madeOnChain } from '../../areas/production/chains/model'
import { ChainsView } from '../../areas/production/chains/view/ChainsView'
import { floorChainSchema } from './api'
import { chainPlaceOf, MADE_ON_CHAIN } from './model'
import { ChainView } from './view/ChainView'

/**
 * owr-s5-17 group A (look row W-8; P/lines.js chainHead, chainSteps, chainMatrix, chainSelBar; P v2.css `.lotrows`, `.lotrow`,
 * `.lotacts`) — the chain's last look differences, floor and office: an order still Confirmed while its work stands on the chain is
 * made on it (the head wears the step it is at, as the prototype's order on a chain); with no picture the garment sign, never the
 * chain sign; on a tablet or a PC a lot's +n over −n at its right, in columns of at least 340 px; the office card ends with the
 * prototype's hint for a person who may count, and never with a "Slowest step" line (the S5 lead's pick, 2026-11-30). Made-up data.
 */

const css = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
const steps = [
  { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 2, slowest: false },
  { operationId: 'op-sew', name: 'Sew the body', department: dept(4, 'Stitching', 'cyan'), waiting: 2, done: 0, slowest: true },
]
const lots = [
  { workOrderSizeId: 'cell-50', model: 'JACKET-EX BLK', size: '50', quantity: 1, bundleSize: 1, perStep: [{ operationId: 'op-cut', done: 1, waiting: 0 }, { operationId: 'op-sew', done: 0, waiting: 1 }] },
  { workOrderSizeId: 'cell-52', model: 'JACKET-EX BLK', size: '52', quantity: 1, bundleSize: 1, perStep: [{ operationId: 'op-cut', done: 1, waiting: 0 }, { operationId: 'op-sew', done: 0, waiting: 1 }] },
]
const floorAnswer = {
  line: { id: 'line-1', name: 'Line 1 (A1)' },
  customerCodes: ['EX-C1'],
  order: { salesOrderId: 'order-2', number: 'EX-SO-0002', customerCode: 'EX-C1', subject: 'Track jackets', life: 'CONFIRMED' as const },
  pictures: [],
  steps,
  lots,
}
const officeAnswer = {
  line: { id: 'line-1', code: 'L1', name: 'Line 1 (A1)' },
  order: { salesOrderId: 'order-2', number: 'EX-SO-0002', customerCode: 'EX-C1', customerName: 'Example Racing', subject: 'Track jackets', life: 'CONFIRMED' as const },
  pictures: [],
  steps,
  lots,
}
const floorView = (raw: unknown) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) },
      createElement(ChainView, { model: { lineId: 'line-1', chain: floorChainSchema.parse(raw), step: 'op-sew', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }),
    ),
  )
const people: ChainBehalf = { subject: 'WORKER', who: [{ id: 'worker-1', name: 'Worker Example' }] }
const officeView = (behalf: ChainBehalf | null) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['production-chains']) },
      createElement(ChainsView, {
        model: { lines: [{ id: 'line-1', code: 'L1', name: 'Line 1 (A1)' }], lineId: 'line-1', chain: chainSchema.parse(officeAnswer), state: 'ready', problem: null, behalf },
        onLine: () => undefined,
        onRetry: () => undefined,
        count: { onCell: () => undefined, onWho: () => undefined, onCount: () => undefined },
      }),
    ),
  )

describe('owr-s5-17 A (W-8 (1)): a Confirmed order on the chain is made on it — the head wears the step it is at', () => {
  it('the rule, the same in both doors: Confirmed and in production are made on the chain; any other life is not', () => {
    expect([...MADE_ON_CHAIN]).toEqual(['CONFIRMED', 'IN_PRODUCTION'])
    for (const life of ['CONFIRMED', 'IN_PRODUCTION']) expect(madeOnChain(life), life).toBe(true)
    for (const life of ['DRAFT', 'SENT', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED', 'WITHDRAWN', null, undefined]) expect(madeOnChain(life), String(life)).toBe(false)
    expect(chainPlaceOf(floorChainSchema.parse(floorAnswer))?.operationId).toBe('op-sew')
  })

  it('floor: the step\'s chip and colour, the order\'s name; no picture: the garment sign, never the route sign in the head', () => {
    const html = floorView(floorAnswer)
    const hero = html.slice(html.indexOf('<section class="fw-fc-hero'), html.indexOf('</section>'))
    expect(hero).toMatch(/^<section class="fw-fc-hero fw-dept-tone-cyan"/)
    expect(hero).toContain('Track jackets · 2 pieces')
    expect(hero).toMatch(/fw-fc-life[^>]*>.*Sew the body/)
    expect(hero).not.toContain('data-life')
    expect(hero).toMatch(/fw-fc-hero-icon" aria-hidden="true"><svg[^>]*lucide-shirt/)
    expect(hero).not.toMatch(/fw-fc-hero-icon" aria-hidden="true"><svg[^>]*lucide-route/)
  })

  it('office: the step\'s chip and colour; no picture: the garment sign', () => {
    const html = officeView(null)
    const hero = html.slice(html.indexOf('<section class="fw-chains-hero'), html.indexOf('</section>'))
    expect(hero).toMatch(/^<section class="fw-chains-hero fw-dept-tone-cyan"/)
    expect(hero).toMatch(/fw-dept-chip fw-chains-life fw-dept-tone-cyan/)
    expect(hero).toMatch(/fw-chains-hero-icon" aria-hidden="true"><svg[^>]*lucide-shirt/)
  })
})

describe('owr-s5-17 A (W-8 (2)): the floor lots on a tablet or a PC — +n over −n at the right, columns of at least 340 px', () => {
  const sheet = css('./chain-pictures.css')
  const wide = sheet.slice(sheet.indexOf('@container nds-floor-frame (min-width: 720px) {'))

  it('one container rule at 720 px (the prototype\'s switch), the lots auto-fill (three a row at 1440, two never stretched)', () => {
    expect(sheet).toContain('@container nds-floor-frame (min-width: 720px) {')
    expect(wide).toContain('grid-template-columns: repeat(auto-fill, minmax(min(21.25rem, 100%), 1fr));')
  })

  it('the lot: words then the buttons at the right (a picture first when it has one); the buttons one under the other', () => {
    expect(wide).toMatch(/\.fw-fc \.fw-fc-lot \{\s*grid-template-columns: minmax\(0, 1fr\) auto;/)
    expect(wide).toMatch(/\.fw-fc \.fw-fc-lot\[data-picture\] \{\s*grid-template-columns: auto minmax\(0, 1fr\) auto;/)
    // Pin moved (owr-s5-20 step 11, W-8 (2a), to the new truth): one class above board.css's pair, whatever order the sheets load in.
    expect(wide).toMatch(/\.fw-fc \.fw-fc-lot > \.fw-fc-acts,\s*\.fw-fc \.fw-fc-lot\[data-picture\] > \.fw-fc-acts \{\s*grid-column: auto;\s*grid-template-columns: minmax\(0, 1fr\);/)
    // a phone keeps the two side by side under the lot (board.css, outside the rule)
    expect(css('../board/board.css')).toMatch(/\.fw-fc-acts \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

describe('owr-s5-17 A (W-8 (3)): the office card ends with the prototype\'s hint for a person who may count — no "Slowest step" line', () => {
  it('a person who may count: the hint is the last line under the table; no "Slowest step"', () => {
    const html = officeView(people)
    expect(html).toContain('Tap a cell to count pieces at a step.')
    expect(html.indexOf('Tap a cell')).toBeGreaterThan(html.indexOf('</table>'))
    expect(html).not.toContain('Slowest step')
  })

  it('a person who may not count: no hint (a tap does nothing for them) and no "Slowest step"; the column head still says the slowest', () => {
    const html = officeView(null)
    expect(html).not.toContain('Tap a cell')
    expect(html).not.toContain('Slowest step')
    expect(html).toContain('Slowest · 2 wait')
  })
})
