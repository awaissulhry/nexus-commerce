import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'
import { mayRestrict, textCardOf } from '../../band/model'
import { NextBox, OrderTextCard, RestrictDoor } from './FlowParts'

/**
 * owb-of5 step 2 — the Overview's new parts in the section kit (design plan § 5i, § 5g): Restrict on the floor is drawn for sales
 * (orders.manage), never for the designer; a text order shows "The order as it was written", a catalogue order does not; the next box
 * says each life in words. Written, not run (Owner rule).
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const SALES = ['orders.view', 'orders.manage', 'workorders.view']
const DESIGNER = ['orders.view.own', 'files.read', 'files.upload', 'threads.read', 'threads.post', 'product.drafts.edit']

describe('owb-of5 step 2: Restrict on the floor', () => {
  // owr-s2-16 (pins moved; look round 2 S2-12, S2-14): "On the floor" is Order facts' sixth fact and the door a head button
  // (RestrictDoor) on Order facts and on Problems & holds — the old FloorFact row is gone (one path per job).
  it('drawn for sales (orders.manage), not for the designer (orders.view.own): the head door, and the sixth fact\'s words', () => {
    expect(mayRestrict(SALES)).toBe(true)
    expect(mayRestrict(DESIGNER)).toBe(false)
    expect(html(createElement(RestrictDoor, { restricted: false, busy: false }))).toContain('Restrict on the floor')
    const facts = read('./FactsCard.tsx')
    expect(facts).toContain("f('floor.open')")
    expect(facts).toContain('{mayRestrict ? <RestrictDoor ')
  })
  it('a restricted order says Only named workers (who and when in its title) and offers Open it to the department; a refusal is said in words', () => {
    expect(html(createElement(RestrictDoor, { restricted: true, busy: false }))).toContain('Open it to the department')
    const facts = read('./FactsCard.tsx')
    expect(facts).toContain("title={f('floor.by', { name: restrict.now.by, at: formatDate(restrict.now.at, { locale }) })}")
    expect(facts).toContain("<Lock size={12} aria-hidden /> {f('floor.restricted')}")
    expect(facts).toContain("{restrict.problem ? <Banner tone=\"danger\" title={restrict.problem === 'restrict.failed' ? f('floor.failed') : restrict.problem} /> : null}")
    expect(read('./FlowParts.tsx')).not.toContain('export function FloorFact(')
  })
  it('Order facts: its head door, held to who may and to an order that is not final; On the floor is the sixth fact (owr-s2-16, pin moved)', () => {
    const facts = read('./FactsCard.tsx')
    expect(facts).toContain('const mayRestrict = restrict.may && !readOnly && !isFinal(order)')
    expect(facts).toContain('{mayRestrict ? <RestrictDoor restricted={restrict.now !== null} busy={restrict.busy} onRestrict={actions?.flow?.onRestrict} /> : null}')
    expect(facts).toContain("<dt>{f('floor.label')}</dt>")
  })
})

describe('owb-of5 step 2: "The order as it was written"', () => {
  const textOrder = { subject: 'Team jackets 2027', note: 'Ten jackets like last year,\nlogo on the back.', customLines: [{ seq: 1, kind: 'DESCRIBED', description: 'Jacket, black, with our logo' }], files: { references: [{ id: 'file-1', originalName: 'logo.pdf' }, { id: 'file-2', originalName: null }] } }
  it('a text order shows the text card: the subject, the words, its lines in the customer words, its files (a locked name left out)', () => {
    const card = textCardOf(textOrder)
    expect(card).toEqual({ subject: 'Team jackets 2027', text: 'Ten jackets like last year,\nlogo on the back.', lines: [{ seq: 1, words: 'Jacket, black, with our logo' }], files: [{ id: 'file-1', name: 'logo.pdf' }] })
    const drawn = html(createElement(OrderTextCard, { card: card! }))
    expect(drawn).toContain('The order as it was written')
    expect(drawn).toContain('Team jackets 2027')
    expect(drawn).toContain('Jacket, black, with our logo')
    expect(drawn).toContain('logo.pdf')
  })
  it('an order typed from the catalogue (no words, no line in the customer words) has no card', () => {
    expect(textCardOf({ subject: 'Repeat', note: null, customLines: [{ seq: 1, kind: 'MADE_TO_MEASURE', description: null }] })).toBeNull()
    expect(textCardOf({ note: '   ', customLines: [] })).toBeNull()
    expect(textCardOf(null)).toBeNull()
  })
  it('the Overview draws it after the cards, only when the order came as text; the draft page says the ONE text notice', () => {
    expect(read('../OverviewTab.tsx')).toContain('{model.flow?.text ? <OrderTextCard card={model.flow.text} /> : null}')
    // owr-s1-f4b (F4 row 17; prototype rec.js:92): the ONE notice carries [Open the sheet] (the cursor on the first line without a product).
    expect(read('../../../draft/view/OfficeDraftView.tsx')).toContain("<Banner tone=\"info\" title={f('text.notice')} action={openSheet /* owr-s1-f4b (row 17) */} />")
  })
})

describe('owb-of5 step 2: Where it is now — the mockup, the next box, the departments; People\'s doors; the words', () => {
  it('the next box says every life in words', () => {
    // owb-of-lm2 (LOOK MATCH): the pins follow the prototype's words (rec.js nextBox: "Next step", "Print and start the work: …").
    for (const life of ORDER_LIFE) expect(html(createElement(NextBox, { life })), life).toContain('Next step')
    expect(html(createElement(NextBox, { life: 'CONFIRMED' }))).toContain('Print and start the work: the pages and the basket cards.')
  })
  it('the cards mount the parts: Where it is now (the hero), People (Add people, the designer), Linked records (Customer)', () => {
    expect(read('./WhereCard.tsx')).toContain('<WhereHero orderId={order.id}')
    expect(read('./PeopleCard.tsx')).toContain("<PeopleDoors onFollowers={() => frame.openDoor?.('followers')}")
    expect(read('./LinkedCard.tsx')).toContain("<Row label={f('linked.customer')}>")
  })
  it('every new word in English and Italian', () => {
    const keys = ['mockup.alt', 'mockup.none', 'next.title', 'next.yours', ...ORDER_LIFE.map((life) => `next.${life}`), 'floor.label', 'floor.open', 'floor.restricted', 'floor.by', 'floor.restrict', 'floor.lift', 'floor.busy', 'floor.failed', 'people.add', 'people.designer', 'text.title', 'text.lines', 'text.line', 'text.files', 'text.notice', 'linked.customer']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
