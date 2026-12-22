import { createElement } from 'react'
import type { LookPage } from '@nexus/factory-domain/documents/look/contracts'
import { readyDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { at, inShell } from '../../../shared/fixtures'
import type { InvoicePaper } from '../api'
import { basics, DOCUMENT, LOGO, LOGO_FILE, look, lookId, RACING, TODAY } from '../fixtures'
import { addColumn, addThing, changeSheet, changeThing } from './model'
import type { DesignerModel } from './state'
import { DesignerView } from './view/DesignerView'

/** The designer with made-up data: an invoice with a column of one's own, words between the top and the lines, what the law wants. */
const lineKeys = ['RS1-52|52|Race suit', 'RS1-50|50|Race suit', 'KS||Knee sliders', 'GL1-10|10|Race gloves']
const WORDS = { 'own:c1': { [lineKeys[0]!]: 'No. 27', [lineKeys[1]!]: 'No. 5', [lineKeys[2]!]: 'No. 5', [lineKeys[3]!]: 'No. 27' } }
const INVOICE: InvoicePaper = { invoiceId: lookId(801), version: 3, number: 'INV-0046', draft: false, party: RACING, paper: 'INVOICE', language: 'en', lookId: null, look: { id: lookId(4), revision: 4, ready: 'CLEAR', own: false }, ownColumns: [{ key: 'own:c1', label: { it: 'Pilota', en: 'Rider' } }], lineNames: ['Race suit 1, kangaroo · 52', 'Race suit 1, kangaroo · 50', 'Knee sliders, spare pair', 'Race gloves 1, kangaroo · 10'], lineKeys, paperWords: WORDS, document: DOCUMENT, mayChange: false }

const START: PaperDesign = { ...readyDesign('CLEAR'), colour: '#0b6e69' }
const MINE = ((): PaperDesign => {
  const line = addThing(START, 'INVOICE', 'line', { part: 'top', index: 1 })!.design
  const rider = addColumn(addColumn(line, 'INVOICE', 'no'), 'INVOICE', 'own:c1', { it: 'Pilota', en: 'Rider' })
  return changeSheet(rider, 'INVOICE', { stripes: true, count: true })
})()
const text = addThing(MINE, 'INVOICE', 'text', { part: 'top', index: 5 })!
const WITH_TEXT = changeThing<'text'>(text.design, 'INVOICE', text.id, { words: { en: 'Dear {{party.name}}, this is the invoice for your two race suits.\nThey left our factory on {{shipping.day}} with {{shipping.courier}}.', it: '' } })
const PAYING = changeThing<'text'>(WITH_TEXT, 'INVOICE', text.id, { words: { en: 'Please pay by PayPal, or to our bank account.', it: '' } })

const page = (over: Partial<LookPage> = {}): LookPage => ({ basics: basics(), look: look(5, { usedAt: null, usedBy: null, papers: [], dresses: [], design: MINE }), before: { id: lookId(4), revision: 4 }, issuedInvoices: 46, may: { change: true, manage: true }, ...over })
const base = (over: Partial<DesignerModel> = {}): DesignerModel => ({
  prefix: '/w/DEMO',
  read: { status: 'ready', page: page() },
  design: MINE,
  canUndo: true,
  canRedo: false,
  save: { state: 'saved', at: at(22, 9, 42) },
  paper: 'INVOICE',
  language: 'en',
  selected: null,
  shown: INVOICE,
  papers: [{ id: INVOICE.invoiceId, number: INVOICE.number, draft: false, party: RACING }],
  seesPrices: true,
  invoice: null,
  words: WORDS,
  fresh: { [LOGO_FILE]: LOGO },
  busy: null,
  pictureProblem: null,
  mayPictures: true,
  dialog: null,
  otherHref: null,
  write: null,
  today: TODAY,
  ...over,
})
const DRAFT_INVOICE: InvoicePaper = { ...INVOICE, number: null, draft: true, mayChange: true }
const ONE = page({ look: look(1, { scope: 'PAPER', party: RACING, usedAt: null, usedBy: null, papers: [], dresses: [], design: MINE }), before: null, may: { change: true, manage: true } })

function DesignerDesign({ model }: { model: DesignerModel }) {
  return inShell(`/admin/documents/looks/${lookId(5)}`, createElement(DesignerView, { model }))
}

export const designScreen = defineDesignScreen<DesignerModel>({
  screen: 'SCR-014-designer',
  title: 'The designer of the papers’ look',
  view: DesignerDesign,
  holdsPage: true,
  cases: [
    { id: 'column', label: 'A column of one’s own is picked', model: base({ selected: { kind: 'sheet', column: 'own:c1' } }) },
    { id: 'start', label: 'Nothing picked', model: base() },
    { id: 'words', label: 'Words between the top and the lines, with values of the invoice', model: base({ design: WITH_TEXT, selected: { kind: 'thing', id: text.id } }) },
    { id: 'law', label: 'A thing the law wants', model: base({ selected: { kind: 'thing', id: 'company' } }) },
    { id: 'logo', label: 'The logo is picked', model: base({ selected: { kind: 'thing', id: 'logo' } }) },
    { id: 'delivery-note', label: 'Another paper: a delivery note, with made-up goods', model: base({ paper: 'DDT', shown: null, papers: [], words: {}, selected: { kind: 'sheet', column: null } }) },
    { id: 'no-prices', label: 'Without the price right: a made-up invoice', model: base({ seesPrices: false, shown: null, papers: [], words: {} }) },
    { id: 'invoice', label: 'The look of one draft invoice: own words typed on its lines', model: base({ read: { status: 'ready', page: ONE }, invoice: DRAFT_INVOICE, shown: DRAFT_INVOICE, selected: { kind: 'sheet', column: 'own:c1' } }) },
    { id: 'use', label: 'Use this look: for whom, on which papers', model: base({ dialog: { whom: 'EVERYBODY', papers: [...PAPERS], problem: null } }) },
    { id: 'use-one', label: 'Use this look: only this invoice', model: base({ read: { status: 'ready', page: ONE }, invoice: DRAFT_INVOICE, shown: DRAFT_INVOICE, dialog: { whom: 'INVOICE', papers: [...PAPERS], problem: null } }) },
    { id: 'waiting', label: 'Not saved yet: a column needs a name', model: base({ save: { state: 'waiting', why: 'wait.name' }, design: addColumn(MINE, 'INVOICE', 'own:c2', { it: '', en: '' }), selected: { kind: 'sheet', column: 'own:c2' } }) },
    { id: 'not-saved', label: 'The save got no answer', model: base({ save: { state: 'failed', why: 'kept.failed' } }) },
    { id: 'other-window', label: 'Changed in another window: take that one, or keep this one', model: base({ save: { state: 'failed', why: 'kept.stale' } }) },
    { id: 'foot-full', label: 'Too much at the foot', model: base({ save: { state: 'failed', why: 'kept.foot' } }) },
    { id: 'paying', label: 'Its own words speak of paying: where the account of the company stands', model: base({ design: PAYING, selected: { kind: 'thing', id: text.id } }) },
    { id: 'other-begun', label: 'Another version is begun for the same people', model: base({ otherHref: `/w/DEMO/admin/documents/looks/${lookId(6)}`, canUndo: false }) },
    { id: 'use-one-language', label: 'Use this look: its words stand in English only', model: base({ design: WITH_TEXT, dialog: { whom: 'EVERYBODY', papers: [...PAPERS], problem: null } }) },
    { id: 'use-everybody', label: 'Made for one customer, used for everybody: what it says to them', model: base({ read: { status: 'ready', page: page({ look: look(2, { scope: 'CUSTOMER', party: RACING, usedAt: null, usedBy: null, papers: [], dresses: [], design: WITH_TEXT }), before: null }) }, design: WITH_TEXT, dialog: { whom: 'EVERYBODY', papers: [...PAPERS], problem: null } }) },
    { id: 'in-use', label: 'A version that was put into use: it never changes', model: base({ read: { status: 'ready', page: page({ look: look(4, { design: MINE }), may: { change: false, manage: true } }) }, canUndo: false }) },
    { id: 'loading', label: 'Reading the look', model: base({ read: { status: 'loading' } }) },
    { id: 'failed', label: 'The look is not there', model: base({ read: { status: 'failed', problem: 'problem.notFound' } }) },
  ],
})
