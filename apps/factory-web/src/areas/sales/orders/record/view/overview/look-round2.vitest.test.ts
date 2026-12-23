import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'
import { LifeSteps, RestrictDoor, ShipSteps, shipStepsOf } from './FlowParts'
import { stepsThroughOf } from '../../overview/model'

/**
 * owr-s2-16 step 1 — look round 2 (LF2/look/S2.md Batch C, S2-12) on the office order's Overview, as the design (prototype rec.js
 * orderBody, ui.js lifeLine, rec.js stepsLine): the five steps with their round dots and icons, one ⓘ on every card, Next dates as
 * Wanted for · Promised + the six steps to shipping, Order facts as six facts in two columns with Restrict on the floor in the head,
 * and "Give the graphics to the designer" only before the design work. Written; run by the lead rule (heavy.sh, the changed area).
 */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const word = (locale: 'en' | 'it', key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]

describe('the five steps (prototype ui.js lifeLine)', () => {
  it('a confirmed order: Sent done (a tick), Confirmed now, the rest to come — each a round dot, the word, its state', () => {
    const out = html(createElement(LifeSteps, { life: 'CONFIRMED' }))
    expect(out).toContain('class="fw-flow-lifeline"')
    expect(out.match(/<li/g)?.length).toBe(5)
    expect(out).toMatch(/<li class="is-done"[^>]*>.*?Sent.*?Done/)
    expect(out).toMatch(/<li class="is-now" aria-current="step">.*?Confirmed.*?Now/)
    expect(out).toContain('In production')
    expect(out).toContain('To come')
    expect(out.match(/fw-flow-lifeline-dot/g)?.length).toBe(5)
  })
  it('in production the now step names the department; ready to ship says it; a withdrawn order draws no steps', () => {
    expect(html(createElement(LifeSteps, { life: 'IN_PRODUCTION', stage: 'Cutting' }))).toMatch(/is-now.*?In production.*?Cutting/)
    expect(html(createElement(LifeSteps, { life: 'READY_TO_SHIP' }))).toMatch(/is-now.*?In production.*?Ready to ship/)
    expect(html(createElement(LifeSteps, { life: 'WITHDRAWN' }))).toBe('')
  })
  it('not the DS MilestoneTracker any more (it draws no step icon); the dots come from the design\'s rule, in tokens', () => {
    expect(read('./FlowParts.tsx')).not.toContain("from '@nexus/ui/components/MilestoneTracker")
    const css = read('./flow-parts.css')
    const rules = css.slice(css.indexOf('.fw-flow-lifeline {'), css.indexOf('@container fw-so-ov-card (max-width: 479px) {\n  .fw-flow-lifeline'))
    expect(rules).toContain('width: 34px; height: 34px')
    expect(rules).toContain('var(--nds-success)')
    expect(rules).toContain('var(--nds-primary-soft)')
    expect(rules).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})

describe('the six steps to shipping (prototype rec.js stepsLine)', () => {
  it('none for a draft, a sent or a withdrawn order', () => {
    expect(shipStepsOf('DRAFT', false)).toEqual([])
    expect(shipStepsOf('SENT', false)).toEqual([])
    expect(shipStepsOf('WITHDRAWN', false)).toEqual([])
  })
  it('done by the order\'s life: confirmed · printed (a work order) · in production · quality + packed (ready) · shipped', () => {
    const done = (life: Parameters<typeof shipStepsOf>[0], printed = false) => shipStepsOf(life, printed).filter((step) => step.done).map((step) => step.id)
    expect(shipStepsOf('CONFIRMED', false).map((step) => step.id)).toEqual(['CONFIRMED', 'PRINTED', 'IN_PRODUCTION', 'QUALITY', 'PACKED', 'SHIPPED'])
    expect(done('CONFIRMED')).toEqual(['CONFIRMED'])
    expect(done('CONFIRMED', true)).toEqual(['CONFIRMED', 'PRINTED'])
    expect(done('IN_PRODUCTION')).toEqual(['CONFIRMED', 'PRINTED', 'IN_PRODUCTION'])
    expect(done('READY_TO_SHIP')).toEqual(['CONFIRMED', 'PRINTED', 'IN_PRODUCTION', 'QUALITY', 'PACKED'])
    // quality released it and a basket is still being packed: not packed yet
    expect(shipStepsOf('READY_TO_SHIP', true, true).filter((step) => step.done).map((step) => step.id)).toEqual(['CONFIRMED', 'PRINTED', 'IN_PRODUCTION', 'QUALITY'])
    expect(done('DELIVERED')).toHaveLength(6)
  })
  it('only some pieces left: each of the last steps says how many of how many, and is done when all are through', () => {
    const order = (progress: Partial<{ ordered: number; shipped: number; released: number; closedShort: number; planned: number }>, shipments: string[] = ['SHIPPED']) => ({ progress: { ordered: 7, shipped: 2, released: 2, closedShort: 0, planned: 0, ...progress }, chain: { shipments: shipments.map((status) => ({ status })) } })
    expect(stepsThroughOf(order({}))).toEqual({ QUALITY: 2, PACKED: 2, SHIPPED: 2, of: 7 })
    // Quality is ahead; the rest stands packed; one closed short comes no more; a shipment still open hides how many are packed.
    expect(stepsThroughOf(order({ released: 7, planned: 5 }, ['SHIPPED', 'PACKED']))).toEqual({ QUALITY: 7, PACKED: 7, SHIPPED: 2, of: 7 })
    expect(stepsThroughOf(order({ closedShort: 1, planned: 3 }, ['SHIPPED', 'PACKED', 'DRAFT']))).toEqual({ QUALITY: 2, PACKED: 2, SHIPPED: 2, of: 6 })
    expect([stepsThroughOf(order({ shipped: 7 })), stepsThroughOf(order({ shipped: 0 })), stepsThroughOf(order({ closedShort: 5 }))]).toEqual([null, null, null])
    const steps = shipStepsOf('SHIPPED', true, false, { QUALITY: 7, PACKED: 4, SHIPPED: 2, of: 7 })
    expect(steps.map((step) => [step.done, step.part])).toEqual([[true, undefined], [true, undefined], [true, undefined], [true, undefined], [false, { count: 4, of: 7 }], [false, { count: 2, of: 7 }]])
    const drawn = html(createElement(ShipSteps, { life: 'SHIPPED', printed: true, through: { QUALITY: 2, PACKED: 2, SHIPPED: 2, of: 7 } }))
    for (const words of ['Quality check: 2 of 7', 'Packed: 2 of 7', 'Shipped: 2 of 7']) expect(drawn).toContain(words)
    expect(drawn.match(/class="is-done"/g)?.length).toBe(3)
  })
  it('drawn as chips with the design\'s words, in it and en', () => {
    const en = html(createElement(ShipSteps, { life: 'IN_PRODUCTION', printed: true }))
    for (const word of ['Confirmed', 'Printed', 'In production', 'Quality check', 'Packed', 'Shipped']) expect(en).toContain(word)
    expect(en.match(/class="is-done"/g)?.length).toBe(3)
    const it_ = html(createElement(ShipSteps, { life: 'IN_PRODUCTION', printed: true }), 'it')
    for (const word of ['Stampato', 'Controllo qualità', 'Imballato', 'Spedito']) expect(it_).toContain(word)
  })
})

describe('one ⓘ on every card (prototype rec.js sec() info)', () => {
  const cards: [string, string, string][] = [
    ['./WhereCard.tsx', "t('overview.where')", 'owr.info.where'],
    ['./RequestsCard.tsx', "t('overview.requests.title')", 'owr.info.asks'],
    ['./PeopleCard.tsx', "t('overview.people.title')", 'owr.info.people'],
    ['./DatesCard.tsx', "t('overview.dates.title')", 'owr.info.dates'],
    ['./LinkedCard.tsx', "t('overview.linked.title')", 'owr.info.linked'],
    ['./FactsCard.tsx', "t('overview.facts.title')", 'owr.info.facts'],
  ]
  it.each(cards)('%s draws its ⓘ with its own words', (file, title, key) => {
    expect(read(file)).toContain(`<CardInfo title={${title}}>{f('${key}')}</CardInfo>`)
  })
  it('every new word is in en AND it, never the ⋯ glyph', () => {
    const keys = ['owr.info.where', 'owr.info.asks', 'owr.info.people', 'owr.info.dates', 'owr.info.linked', 'owr.info.facts', 'owr.steps.list', 'owr.steps.CONFIRMED', 'owr.steps.PRINTED', 'owr.steps.IN_PRODUCTION', 'owr.steps.QUALITY', 'owr.steps.PACKED', 'owr.steps.SHIPPED', 'owr.restrictShort']
    for (const locale of ['en', 'it'] as const) {
      for (const key of keys) {
        const value = word(locale, key)
        expect(typeof value, `${locale} ${key}`).toBe('string')
        expect(String(value)).not.toContain('⋯')
      }
    }
  })
})

describe('Next dates as the design (prototype rec.js:105)', () => {
  const card = read('./DatesCard.tsx')
  const flow = card.slice(card.indexOf('{model.flow ? ('), card.indexOf(') : (\n      <div className="fw-so-dates-grid">'))
  it('Wanted for · Promised in two columns, then the steps to shipping; no Change… door in the flow face', () => {
    expect(flow.length).toBeGreaterThan(0)
    expect(flow).not.toContain('fw-so-dates-grid')
    const parts = ['<dl className="fw-flow-kv">', "f('lm.draft.wanted')", "f('lm.draft.notGiven')", "f('lm.facts.promised')", "f('lm.draft.promisedLater')", '<ShipSteps '].map((part) => flow.indexOf(part))
    expect(parts.every((index) => index > -1)).toBe(true)
    expect([...parts].sort((a, b) => a - b)).toEqual(parts)
    expect(flow).not.toContain("t('doors.change')")
  })
  it('a date the customer refused keeps its Decide… (the ONE promise dialog)', () => {
    expect(flow).toContain('actions?.onDialog?.(decideDialogOf(row))')
  })
})

describe('Order facts and People as the design', () => {
  it('Restrict on the floor is a head button with its icon; the short word for Problems & holds', () => {
    const open = html(createElement(RestrictDoor, { restricted: false, busy: false }))
    expect(open).toContain('Restrict on the floor')
    expect(html(createElement(RestrictDoor, { restricted: false, busy: false, short: true }))).toContain('>Restrict<')
    expect(html(createElement(RestrictDoor, { restricted: true, busy: false }))).toContain('Open it to the department')
  })
  it('the six facts are a kv grid with capital labels (prototype v2.css:883 .kv)', () => {
    const css = read('./flow-parts.css')
    expect(css).toContain('.fw-flow-kv dt { font-size: 11.5px; font-weight: var(--nds-font-weight-bold); letter-spacing: 0.04em; text-transform: uppercase;')
  })
  it('"Give the graphics to the designer" only before the design work (prototype rec.js:104 `!o.design`)', () => {
    expect(read('./PeopleCard.tsx')).toContain("designer={(order.status === 'CONFIRMED' || order.status === 'PENDING_APPROVAL') && !model.flow.design.state")
  })
})

describe('step 2 — "Open big" as the design (prototype ui.js mockModal)', () => {
  const view = read('./MockupPages.tsx')
  const big = view.slice(view.indexOf('function BigPage('))
  // owr-s1-f14b (pins moved, what they prove kept): BigPage gives its page, words and Download to the ONE big page window (lib/mockup-view),
  // shared with the portal's "Zoom…"; the window draws the head size, the foot and the refusal.
  const shell = read('../../../../../../lib/mockup-view/BigPageWindow.tsx')
  // owr-s2-24 (pin moved): the design's 1180 (ui.js:247 `.modal.wide.mkmodal`) is owr-b-18's `width={1180}` on the DS size xl (the width
  // rule leaves an xxl window in its own room), no hand frame width.
  it('the file tile, its name, "A4 page · front and back"; the design’s 1180 through the window width (no hand frame width)', () => {
    expect(big).toContain('<BigPageWindow')
    expect(shell).toContain('icon={FileText}')
    expect(shell).toContain('tone="red"')
    expect(big).toContain('title={page.name}')
    expect(big).toContain("subtitle={f('owr.mock.bigSub', { size: pageSizeWordsOf(shown, f) })}")
    expect(shell).toMatch(/size="xl"\n\s+width=\{1180\}/)
    expect(shell).not.toContain('size="xxl"')
    expect(read('./flow-parts.css')).not.toContain('.nds-modal.lg.fw-mkv-big')
  })
  it('the foot: ‹ i of n › (several lines only), then − zoom + · Whole page · Download', () => {
    // The foot's order is the window's; the office gives each its own word.
    const parts = ['words.before', 'words.of(index + 1, count)', 'words.next', 'words.smaller', 'words.zoom(Math.round(zoom * 100))', 'words.bigger', 'words.whole', 'words.download'].map((part) => shell.indexOf(part))
    expect(parts.every((index) => index > -1)).toBe(true)
    expect([...parts].sort((a, b) => a - b)).toEqual(parts)
    expect(shell).toContain('{count > 1 ? (')
    for (const word of ["before: f('owr.mock.before')", "of: (i, n) => f('owr.mock.of', { i, n })", "next: f('owr.mock.next')", "smaller: f('owr.mock.smaller')", "zoom: (pct) => f('owr.mock.zoom', { pct })", "bigger: f('owr.mock.bigger')", "whole: f('owr.mock.whole')", "download: f('owr.mock.download')", "downloadFailed: f('owr.mock.downloadFailed')"]) expect(big, word).toContain(word)
  })
  it('Download goes through the page\'s port (the order files\' route); a refusal is said in the window; a view fetches nothing', () => {
    expect(big).toContain('download={download ? () => download(page.fileId, page.name) : undefined}')
    expect(shell).toContain('void download().then((done) => setRefused(!done))')
    expect(shell).toContain('{refused ? <Banner tone="danger" title={words.downloadFailed} /> : null}')
    expect(view).not.toContain('openOrderFile')
    expect(read('../../overview/use-mockup-pages.ts')).toContain("await openOrderFile(api, orderId, fileId, 'download')")
  })
  it('its words in en AND it', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['owr.mock.bigSub', 'owr.mock.before', 'owr.mock.next', 'owr.mock.smaller', 'owr.mock.bigger', 'owr.mock.zoom', 'owr.mock.whole', 'owr.mock.download', 'owr.mock.downloadFailed']) expect(typeof word(locale, key), `${locale} ${key}`).toBe('string')
    expect(word('en', 'owr.mock.close')).toBeUndefined()
  })
})

describe('step 10 — the band\'s acts and the Confirm window as the design (look round 2 S2-16, S2-17)', () => {
  it('each band act carries the design\'s icon: printer, truck, warehouse; "✓ Confirm the order…" on the Draft/Sent page', () => {
    const page = read('../OrderRecordView.tsx')
    expect(page).toContain('{isBandAct(step.kind) ? <BandActIcon kind={step.kind} /> : null}')
    // owr-buildc-f5 (row 12; P office.js:71): + "The carrier says: delivered" with the design's `checks`.
    expect(page).toContain('const BAND_ACT_ICON = { printStart: Printer, ship: Truck, arrived: Warehouse, sendOn: Truck, deliver: CheckCheck /* owr-buildc-f5 (row 12): the design\'s `checks` */ } as const')
    expect(read('../../../draft/view/OfficeDraftView.tsx')).toContain("<Check size={14} aria-hidden /> {f('act.confirm')}")
  })
  it('the Confirm window: curly quotes in its note (en + it); the open details with room above and below', () => {
    for (const locale of ['en', 'it'] as const) expect(String(word(locale, 'owr.confirm.promiseNote'))).not.toContain("'")
    expect(read('../../../../../../lib/order-draft/order-draft.css')).toContain('.fw-od-dialog .fw-od-notes {\n  margin-block: var(--nds-space-8);\n}')
  })
})
