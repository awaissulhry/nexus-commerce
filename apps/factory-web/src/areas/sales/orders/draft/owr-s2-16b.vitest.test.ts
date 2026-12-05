import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { DraftOverview, draftMaterialsOf } from './view/DraftOverview'

/**
 * owr-s2-16b step 5 — look round 2 (LF2/look/S2.md S2-17 "a Sent order") on the office Draft/Sent page's Overview, as the design (prototype
 * rec.js:104-120 orderBody for a Sent order): the cards in the design's order — Asks & changes (+ "All changes" + ⓘ), People (the request's
 * followers), Next dates, Linked records, Order facts (the six facts: Order · Customer · Pieces · Material · Delivery · On the floor, + their
 * PO kept), Custom fields ("No custom field yet."); ONE ⓘ on each card. Written; run by the lead rule (heavy.sh, the changed area).
 */

const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }
const PEOPLE = [
  { id: 'u-1', name: 'Made-up Sam', customer: false },
  { id: 'u-2', name: 'Made-up Pia', customer: true },
]

describe('the cards in the design\'s order, each with ONE ⓘ', () => {
  it('Asks & changes · People · Next dates · Linked records · Order facts · Custom fields', () => {
    const out = html(createElement(DraftOverview, { ...base, people: PEOPLE as never, changesHref: '/w/SCA/sales/orders/new?draft=x&tab=changes' }))
    const at = ['Asks &amp; changes', '>People<', 'Next dates', 'Linked records', 'Order facts', 'Custom fields'].map((words) => out.indexOf(words))
    expect(at.every((value) => value > -1), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    // owr-buildc-f6 (row 18, pin moved): the Custom fields card is the ONE shared NoCustomFieldCard (FlowParts), its ⓘ in it — 5 here + that one.
    expect(read('./view/DraftOverview.tsx').match(/<CardInfo title=/g)?.length).toBe(5)
    expect(read('./view/DraftOverview.tsx')).toContain('<NoCustomFieldCard />')
  })
  it('Asks & changes: "All changes" to the Changes tab; none without the tab', () => {
    const out = html(createElement(DraftOverview, { ...base, changesHref: '/w/SCA/sales/orders/new?draft=x&tab=changes' }))
    expect(out).toContain('href="/w/SCA/sales/orders/new?draft=x&amp;tab=changes"')
    expect(out).toContain('All changes')
    expect(html(createElement(DraftOverview, base))).not.toContain('All changes')
    expect(read('./view/OfficeDraftView.tsx')).toContain("changesHref={(shownTabs as readonly string[]).includes('changes') ? `${pageHref}&tab=changes` : undefined")
  })
  it('People: the followers by name and whose person they are; none: "Nobody is on this order yet."; not read: no card', () => {
    const out = html(createElement(DraftOverview, { ...base, people: PEOPLE as never }))
    expect(out).toContain('Made-up Sam')
    expect(out).toContain('Made-up Pia')
    expect(html(createElement(DraftOverview, { ...base, people: [] }))).toContain('Nobody is on this order yet.')
    expect(html(createElement(DraftOverview, base))).not.toContain('>People<')
    expect(read('./view/OfficeDraftView.tsx')).toContain('people={model.band?.people ?? null')
  })
  it('Order facts: the six facts in the design\'s two columns, their PO kept; no Restrict (owr-s2-38: a request has no restrict command); no amount', () => {
    const out = html(createElement(DraftOverview, base))
    for (const label of ['Order', 'Customer', 'Pieces', 'Material', 'Delivery', 'On the floor', 'Their PO']) expect(out, label).toContain(`<dt>${label}</dt>`)
    expect(out).toContain('class="fw-flow-kv fw-flow-kv2"') // owr-s2-38 step 1b (pin moved): two by two, as the design (rec.js:118)
    expect(out).toContain('Not chosen yet')
    expect(out).toContain('The department sees it')
    expect(out).toContain('PO-ESEMPIO-1')
    expect(out).not.toContain('Restrict on the floor')
    expect(out).not.toMatch(/€|EUR/)
  })
  it('Custom fields: the design\'s card and words', () => {
    expect(html(createElement(DraftOverview, base))).toContain('No custom field yet.')
  })
})

describe('Material on a Draft/Sent order: the ONE sheet\'s words (colour, then each picked choice)', () => {
  it('each once; null = not decided yet', () => {
    expect(draftMaterialsOf([{ colour: 'Black', choices: [{ topic: 'Leather', options: [], picked: 'Kangaroo' }] }, { colour: 'Black', choices: [{ topic: 'Leather', options: [], picked: 'Kangaroo' }] }, { colour: null, choices: [] }])).toEqual(['Black · Leather: Kangaroo', null])
  })
})

describe('words in en AND it', () => {
  it('every new key', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['owr.peopleCard', 'owr.custom.title', 'owr.custom.none', 'owr.info.custom', 'owr.info.asks', 'owr.info.people', 'owr.info.dates', 'owr.info.linked', 'owr.info.facts', 'lm.asks.all']) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
