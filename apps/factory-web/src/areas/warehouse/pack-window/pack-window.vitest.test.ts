import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FACTS, facts, NEW_FACTS, ORDERS, PACKAGE } from './fixtures'
import { papersOf } from './api'
import { anotherBox, bodyOf, companyNeedHref, contentsOf, createsOf, draftKept, draftOf, eachBody, labelsCame, labelWaits, noSaid, paperLabels, leavesWith, packHeld, packProblem, PACK_NS, papersSaid, printsItself, printsNext, putIn, waitsSaid, waysFor, weightOf, weightText, withoutBox, type PackDraft, overSaid } from './model'
import { doorStopsOf, EMPTY_DRAFT } from '../leaving/door'
import { packVersion } from './version-now'
import type { ApiClient } from '../../../lib/api/client'
import { bodyWith, notMade, packRound, type PackWork } from './round'
import { CREDIT_YES } from '../shipments/holds/fixtures'
import { CREDIT_NS } from '../shipments/holds/view/CreditYes'
import type { FinishInput } from './api'

// The window's frame opens over the page in a browser only: here its parts stand in a row.
vi.mock('../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, children, more, beside, act }: Record<string, ReactNode> & { act: { words: string; held?: string | null } }) => createElement('section', null, title, ' ', subtitle, children, more, beside, act.words, ' ', act.held),
}))
const { PackWindowView } = await import('./view/PackWindowView')

const draft = (more: Partial<PackDraft> = {}, of = FACTS): PackDraft => ({ ...draftOf(of, 'en'), ...more })
const weighed = (weight = '5.1', of = FACTS): PackDraft => {
  const first = draftOf(of, 'en')
  return { ...first, boxes: first.boxes.map((box) => ({ ...box, weight })) }
}
const held = (value: PackDraft, of = FACTS, more: Partial<Parameters<typeof packHeld>[0]> = {}) => packHeld({ target: PACKAGE, facts: of, draft: value, busy: false, other: false, ...more })?.key ?? null

const THREE_PACKED = facts({
  shipment: { ...FACTS.shipment!, status: 'PACKED' },
  boxes: [1, 2, 3].map((seq) => ({ parcelId: `parcel-${seq}`, seq, grossWeightKg: `${seq}.5000`, contents: [{ cellId: 'jacket-L', quantity: 1 }, ...(seq === 3 ? [{ cellId: 'gloves-M', quantity: 1 }] : [])] })),
})

describe('the usual box: a weight and one press', () => {
  it('everything but the weight is filled in', () => {
    expect(held(draft())).toBe('held.weight')
    expect(held(weighed())).toBeNull()
    expect(bodyOf(FACTS, weighed('5,1'))).toEqual({ boxes: [{ grossWeightKg: '5.1' }], transport: { kind: 'COURIER', courierCode: null, courierName: 'Seed Parcel', trackingNumber: null } })
  })
  it('reads a weight as people type it, and writes it as they read it', () => {
    expect(['5,1', '5.1', ' 12 ', '0', '0,0', '', 'five', '5.12345', '-1'].map(weightOf)).toEqual(['5.1', '5.1', '12', null, null, null, null, null, null])
    expect([weightText('5.1000', 'it'), weightText('12.0000', 'en'), weightText(null, 'en')]).toEqual(['5,1', '12', ''])
  })
  it('a box weighed before keeps its weight and its place', () => {
    const there = facts({ boxes: [{ parcelId: 'parcel-1', seq: 1, grossWeightKg: '3.4000', contents: [{ cellId: 'jacket-L', quantity: 1 }] }] })
    expect(held(draftOf(there, 'en') as PackDraft, there)).toBeNull()
    expect(bodyOf(there, draftOf(there, 'en')).boxes).toEqual([{ parcelId: 'parcel-1', grossWeightKg: '3.4' }])
  })
})

describe('more than one box', () => {
  it('a new box takes what is left; the others keep what they have', () => {
    const two = anotherBox(FACTS, draft().boxes)
    expect(contentsOf(FACTS, two)).toEqual([{ 'jacket-L': 3, 'gloves-M': 1 }, {}])
    expect(held({ ...draft(), boxes: two })).toBe('held.empty')
    const split = putIn(two, two[0]!.key, 'jacket-L', 1)
    expect(contentsOf(FACTS, split)).toEqual([{ 'jacket-L': 1, 'gloves-M': 1 }, { 'jacket-L': 2 }])
    const ready = { ...draft(), boxes: split.map((box, index) => ({ ...box, weight: String(index + 1) })) }
    expect(held(ready)).toBeNull()
    expect(bodyOf(FACTS, ready).boxes).toEqual([
      { contents: [{ cellId: 'jacket-L', quantity: 1 }, { cellId: 'gloves-M', quantity: 1 }], grossWeightKg: '1' },
      { contents: [{ cellId: 'jacket-L', quantity: 2 }], grossWeightKg: '2' },
    ])
    expect(contentsOf(FACTS, withoutBox(split, split[1]!.key))).toEqual([{ 'jacket-L': 3, 'gloves-M': 1 }])
  })
  it('boxes that the phone packed: only their weights are sent', () => {
    expect(held(draftOf(THREE_PACKED, 'en'), THREE_PACKED)).toBeNull()
    expect(bodyOf(THREE_PACKED, draftOf(THREE_PACKED, 'en')).boxes).toEqual([{ parcelId: 'parcel-1', grossWeightKg: '1.5' }, { parcelId: 'parcel-2', grossWeightKg: '2.5' }, { parcelId: 'parcel-3', grossWeightKg: '3.5' }])
    // Not packed yet: the same boxes can still be changed, so what is in them goes along.
    const open = facts({ boxes: THREE_PACKED.boxes })
    expect(bodyOf(open, draftOf(open, 'en')).boxes![0]).toHaveProperty('contents')
  })
  it('read again while it is open: what was typed stays, but never over boxes that the phone changed meanwhile', () => {
    const typed: PackDraft = { ...draftOf(THREE_PACKED, 'en'), kind: 'OUR_DRIVER', leaves: true }
    typed.boxes.forEach((box) => Object.assign(box, { weight: '3' }))
    expect(draftKept(typed, THREE_PACKED, facts({ ...THREE_PACKED }), 'en')).toBe(typed)
    // The phone opened box 3 again and put one more piece into it.
    const now = facts({ ...THREE_PACKED, boxes: THREE_PACKED.boxes.map((box) => (box.seq === 3 ? { ...box, grossWeightKg: '2.4000', contents: [{ cellId: 'jacket-L', quantity: 2 }] } : box)) })
    const kept = draftKept(typed, THREE_PACKED, now, 'en')
    expect(kept.boxes.map((box) => box.weight)).toEqual(['1.5', '2.5', '2.4'])
    expect(contentsOf(now, kept.boxes)[2]).toHaveProperty('jacket-L')
    expect(kept).toMatchObject({ kind: 'OUR_DRIVER', leaves: true })
  })
  it('a label printed at the door moved the shipment on: the press names the new version only while the boxes are the ones it shows', async () => {
    const now = (boxes: typeof THREE_PACKED.boxes) => ({ get: () => Promise.resolve({ ...THREE_PACKED, shipment: { ...THREE_PACKED.shipment!, version: 9 }, boxes }) }) as unknown as ApiClient
    const printed = { ...EMPTY_DRAFT, printed: ['sh-1'] }
    const same = now(THREE_PACKED.boxes)
    expect([await packVersion(same, printed, 'sh-1', THREE_PACKED, 4), await packVersion(same, EMPTY_DRAFT, 'sh-1', THREE_PACKED, 4), await packVersion(same, null, 'sh-1', THREE_PACKED, 4)]).toEqual([9, 4, 4])
    // The phone closed box 3 with another weight meanwhile: the old version, and the server refuses it.
    const other = now(THREE_PACKED.boxes.map((box) => (box.seq === 3 ? { ...box, grossWeightKg: '2.4000' } : box)))
    expect(await packVersion(other, printed, 'sh-1', THREE_PACKED, 4)).toBe(4)
    expect(await packVersion({ get: () => Promise.reject(new Error('offline')) } as unknown as ApiClient, printed, 'sh-1', THREE_PACKED, 4)).toBe(4)
  })
  it('never holds more than there is', () => {
    const boxes = putIn(anotherBox(FACTS, draft().boxes), draft().boxes[0]!.key, 'jacket-L', 99)
    expect(contentsOf(FACTS, boxes)[0]!['jacket-L']).toBeLessThanOrEqual(3)
  })
})

describe('what holds the press', () => {
  it('says the first thing that is missing', () => {
    expect(held(weighed(), FACTS, { busy: true })).toBe('held.busy')
    expect(held(weighed(), FACTS, { other: true })).toBe('held.other')
    expect(held(weighed(), facts({ hold: 'QUALITY' }))).toBe('held.hold')
    expect(held({ ...weighed(), courier: { code: null, name: ' ' } })).toBe('held.courier')
    expect(held({ ...weighed(), kind: 'OUR_DRIVER', leaves: true })).toBe('held.unpaid')
    expect(held({ ...weighed(), kind: 'OUR_DRIVER', leaves: true, unpaid: true })).toBeNull()
    const need = facts({ numbers: [{ cellId: 'suit', label: 'Racing suit 50', missing: 1, free: ['S-1', 'S-2'] }] })
    expect(held(weighed('5', need), need)).toBe('held.numbers')
    expect(held({ ...weighed('5', need), serials: ['S-2'] }, need)).toBeNull()
  })
  it('passes the payment on only when it was ticked, and lets only a driver leave at once', () => {
    expect(bodyOf(FACTS, { ...weighed(), unpaid: true }).overrides).toEqual(['PAYMENT_DUE_AT_SHIP'])
    expect(bodyOf(FACTS, { ...weighed(), leaves: true }).leaves).toBeUndefined()
    expect(bodyOf(FACTS, { ...weighed(), kind: 'THEY_COLLECT', leaves: true })).toMatchObject({ leaves: true, transport: { kind: 'THEY_COLLECT' } })
    // Ticked for one way, then another way took the tick off the page: it is not sent, and the button does not say it.
    const stopped = { ...FACTS, papers: { papers: [{ paper: 'DECLARATION', stops: true }], stops: 1 } } as unknown as typeof FACTS
    expect(leavesWith(stopped, { ...weighed(), kind: 'OUR_DRIVER', leaves: true })).toBe(false)
    expect(bodyOf(stopped, { ...weighed(), kind: 'OUR_DRIVER', leaves: true }).leaves).toBeUndefined()
    // The delivery note that is missing is made by this very press: it holds nothing.
    const note = { ...FACTS, papers: { papers: [{ paper: 'NOTE', stops: true }], stops: 1 } } as unknown as typeof FACTS
    expect(bodyOf(note, { ...weighed(), kind: 'OUR_DRIVER', leaves: true }).leaves).toBe(true)
    // Who may not say who brings it sends nothing of it.
    expect(bodyOf(facts({ may: { transport: false, leave: false, note: false } }), weighed()).transport).toBeUndefined()
  })
})

describe('orders nobody planned yet', () => {
  it('together, one by one, or to our warehouse first', () => {
    expect(waysFor(ORDERS, NEW_FACTS)).toEqual(['TOGETHER', 'EACH', 'WAREHOUSE'])
    expect(waysFor({ kind: 'orders', orders: ORDERS.orders.slice(0, 1) }, { warehouses: [] })).toEqual(['TOGETHER'])
    expect(createsOf(ORDERS, { way: 'TOGETHER', warehouseId: null })).toEqual([{ salesOrderId: 'order-0109', salesOrderIds: ['order-0109', 'order-0106'], destination: { kind: 'CUSTOMER' }, lines: [{ workOrderSizeId: 'jacket-L', quantity: 2 }, { workOrderSizeId: 'gloves-M', quantity: 12 }] }])
    expect(createsOf(ORDERS, { way: 'EACH', warehouseId: null }).map((create) => create.salesOrderId)).toEqual(['order-0109', 'order-0106'])
    expect(createsOf(ORDERS, { way: 'WAREHOUSE', warehouseId: 'site-w' })[0]!.destination).toEqual({ kind: 'OUR_WAREHOUSE', siteId: 'site-w' })
    const each = draft({ way: 'EACH', weights: { 'order-0109': '3', 'order-0106': '' } }, NEW_FACTS)
    expect(held(each, NEW_FACTS, { target: ORDERS })).toBe('held.weightEach')
    expect(held({ ...each, weights: { 'order-0109': '3', 'order-0106': '2,5' } }, NEW_FACTS, { target: ORDERS })).toBeNull()
    expect(eachBody(NEW_FACTS, { ...each, weights: { 'order-0106': '2,5' }, number: 'X' }, 'order-0106')).toMatchObject({ boxes: [{ grossWeightKg: '2.5' }], transport: { trackingNumber: null } })
  })
})

describe('what the server says no to', () => {
  const refusal = (path: string, message = 'words') => new ApiError('conflict', 409, 'conflict', message, null, [{ path, message }])
  it('has its own words by the code, and never the code itself', () => {
    const began = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/PHONE_BEGAN', message: 'x', words: { en: 'The phone has begun box 1: 1 of 2 scanned.', it: 'Il telefono ha iniziato la scatola 1: 1 di 2 letti.' } }])
    expect([packProblem(began), packProblem(began, 'it').detail]).toEqual([{ key: 'problem.PHONE_BEGAN', detail: 'The phone has begun box 1: 1 of 2 scanned.', reload: false }, 'Il telefono ha iniziato la scatola 1: 1 di 2 letti.'])
    expect(packProblem(refusal('refusal/PACKED_BY_OTHER'))).toEqual({ key: 'problem.PACKED_BY_OTHER', detail: null, reload: false })
    expect(packProblem(refusal('refusal/NOT_IN_A_BOX', '2 pieces are in no box yet.'))).toMatchObject({ detail: '2 pieces are in no box yet.' })
    expect(packProblem(refusal('version')).reload).toBe(true)
    // Any other refusal: the server's sentence, in the reader's language where it has one.
    const noNote = new ApiError('conflict', 409, 'conflict', 'This shipment has no delivery note.', null, [{ path: 'papers', message: 'x', words: { en: 'This shipment has no delivery note.', it: 'Questa spedizione non ha un DDT.' } }])
    expect([packProblem(noNote).detail, packProblem(noNote, 'it').detail]).toEqual(['This shipment has no delivery note.', 'Questa spedizione non ha un DDT.'])
    for (const path of ['override/SHIP_UNRELEASED', 'check/SHIP_UNRELEASED']) expect(packProblem(refusal(path, 'Only released garments ship: …')), path).toEqual({ key: 'problem.TAKEN', detail: null, reload: false })
    expect(packProblem(new Error('offline')).key).toBe('problem.lost')
  })
  it('names what the company still lacks for its papers, and leads to where it is typed', () => {
    const bare = new ApiError('invalid', 400, 'validation_failed', 'The DDT cannot be issued as it stands.', null, [{ path: 'company/rea', message: 'x' }, { path: 'company/address', message: 'x' }])
    expect(packProblem(bare)).toEqual({ key: 'problem.company', detail: null, reload: false, company: ['address', 'rea'] })
    expect(companyNeedHref('/w/OS', 'c-1', ['address', 'rea'])).toBe('/w/OS/admin/companies/c-1?tab=legal&field=address')
    expect(companyNeedHref('/w/OS', 'c-1', ['rea'])).toBe('/w/OS/admin/companies/c-1?tab=legal&field=reaNumber')
  })
})

describe('the window, drawn', () => {
  const none = () => undefined
  const draw = (model: Partial<Parameters<typeof PackWindowView>[0]['model']>, locale: 'en' | 'it' = 'en') =>
    renderToStaticMarkup(
      createElement(I18nProvider, { locale, messages: messagesFor(locale, [PACK_NS, CREDIT_NS, 'ds-words', 'window-shell', 'record-sections']) }, createElement(PackWindowView, { model: { target: PACKAGE, facts: FACTS, readFailed: false, draft: weighed(), other: null, held: null, busy: false, problem: null, file: null, ...model }, actions: { onClose: none, onRetry: none, onDraft: none, onTakeOver: none, onFile: none, onPack: none, onDraftOnly: none } })),
    )
  it('boxes that the phone packed show what is in them, and nothing is moved here', () => {
    const says = (of: typeof FACTS) => ((html) => ['Box 3', 'Another box', 'Take box', 'One more', 'what is left'].map((words) => html.includes(words)))(draw({ facts: of, draft: draftOf(of, 'en') }))
    expect(says(THREE_PACKED)).toEqual([true, false, false, false, false])
    expect(says(facts({ boxes: THREE_PACKED.boxes }))).toEqual([true, true, true, true, true])
  })
  it('names the package, the place, the box and who brings it, in both languages', () => {
    const en = draw({})
    for (const words of ['Pack Package 3', 'Volta Riders', 'Seedlyon', 'everything is in it · 4 pieces', 'Seed Parcel', 'Our driver', 'They collect it', 'A payment for order SEED-SO-0101 is still open', 'Make paper and label', 'annulled']) expect(en, words).toContain(words)
    const it = draw({}, 'it')
    for (const words of ['Prepara Package 3', 'Peso', 'Il nostro autista', 'Fai documento ed etichetta']) expect(it, words).toContain(words)
    // No key shows as words.
    expect(en + it).not.toMatch(/\b(boxes|who|where|held|act|foot)\.[a-zA-Z]+/)
  })
  it('on hold: why, and the way out in this window; a hold of a person leads to the shipment', () => {
    const state = { busy: false, waits: false, problem: null, mayAsk: true, ways: { limit: null, second: null } }
    const held = { facts: facts({ hold: 'CREDIT' }), prefix: '/w/SEED' }
    const toAsk = draw({ ...held, hold: { yes: { of: CREDIT_YES.toAsk, state } } })
    for (const words of ['On hold', 'Ask for a yes']) expect(toAsk, words).toContain(words)
    expect(toAsk).not.toContain('This shipment is on hold')
    for (const [locale, words, open] of [['en', 'This shipment is on hold.', 'Open SH-0003'], ['it', 'Questa spedizione è bloccata.', 'Apri SH-0003']] as const) {
      const html = draw({ ...held, hold: { by: 'Quinn Quality', why: 'Made-up: look at the zip.' } }, locale)
      for (const part of [words, 'Quinn Quality: Made-up: look at the zip.', `href="/w/SEED/warehouse/shipments/shipment-3"`, open]) expect(html, part).toContain(part)
    }
    // Why is not read yet, or could not be: the way to the shipment stands all the same.
    expect(draw({ ...held, hold: null })).toContain('Open SH-0003')
    expect(draw({})).not.toContain('on hold')
  })
  it('pieces that somebody else took meanwhile: one sentence with the way out, and nothing to read again', () => {
    const taken = { facts: null, draft: null, readFailed: true, problem: { key: 'problem.TAKEN', detail: null, reload: false } }
    for (const [locale, title, how] of [['en', 'not free any more', 'Close this window'], ['it', 'non sono più liberi', 'Chiudi questa finestra']] as const) {
      const html = draw(taken, locale)
      expect(html).toContain(title)
      expect(html).toContain(how)
      expect(html).not.toMatch(/could not be read|Non è stato possibile/)
      // What was read before the press is gone, too: nothing of it can be sent.
      expect(draw({ ...taken, facts: FACTS, draft: weighed(), readFailed: false }, locale)).not.toContain('fw-pww-in')
    }
  })
  it('one by one it names the order whose pieces are gone, and says that the others can be tried again', () => {
    const html = draw({ target: ORDERS, facts: NEW_FACTS, draft: draft({ way: 'EACH' }, NEW_FACTS), problem: { key: 'problem.TAKEN', detail: 'SEED-SO-0109', reload: false } })
    expect(html).toContain('SEED-SO-0109: somebody else put its pieces on a shipment')
    expect(html).toContain('You can try the other orders again')
  })
  it('says who packs it now, with the way to take it over', () => {
    expect(draw({ other: { name: 'Pia Packer' } })).toContain('Pia Packer packs it now')
    expect(draw({ other: { name: null } })).toContain('Somebody else packs it now')
  })
  it('one by one shows a weight for each order; a person without the right to the note reads who makes it', () => {
    expect(draw({ target: ORDERS, facts: NEW_FACTS, draft: draft({ way: 'EACH' }, NEW_FACTS) })).toContain('Box for SEED-SO-0106')
    // What is read of a payment is of the first order only: one by one it is no tick for all of them.
    const due = { ...NEW_FACTS, notPaid: ['SEED-SO-0109'], leavingAsks: undefined }
    const leaves = { kind: 'OUR_DRIVER' as const, leaves: true }
    expect(draw({ target: ORDERS, facts: due, draft: draft({ ...leaves, way: 'TOGETHER' }, due) })).toContain('is still open')
    expect(draw({ target: ORDERS, facts: due, draft: draft({ ...leaves, way: 'EACH' }, due) })).not.toContain('is still open')
    expect(draw({ facts: facts({ note: { state: 'OFFICE', number: null } }) })).toContain('It is packed')
  })
  it('prints by itself only where both printers are', () => {
    expect(printsItself(FACTS)).toBe(false)
    expect(printsItself(facts({ printers: { labels: true, papers: true } }))).toBe(true)
    expect(printsItself(facts({ printers: { labels: true, papers: false }, note: { state: 'NOT_NEEDED', number: null } }))).toBe(true)
  })
})

describe('what the message says after the press is what became of the papers', () => {
  const entry = (labels: { due: boolean; printed: boolean; there?: boolean }, note: { id: string | null; printed: boolean; state?: 'MADE' | 'THERE' | 'OFFICE' | 'NOT_NEEDED' }, waits: { asked: boolean } | null = null) =>
    ({ labels: { ...labels, problem: null }, note: { state: 'MADE' as const, number: note.id ? 'DDT-7' : null, problem: null, ...note }, waits })
  it('"printed" only when every paper that was due came out', () => {
    const label = { due: true, printed: true }
    const note = { id: 'ddt', printed: true }
    expect(papersSaid([entry(label, note)], null)).toBe('done.printed')
    // The file store was down: the driver must not go without the note.
    expect(papersSaid([entry(label, { ...note, printed: false })], null)).toBe('done.noteNotPrinted')
    expect(papersSaid([entry({ due: true, printed: false }, note)], null)).toBe('done.labelNotPrinted')
    expect(papersSaid([entry({ due: true, printed: false }, { ...note, printed: false })], null)).toBe('done.nothingPrinted')
    // The bench printed the labels before: only the note was due, and it came.
    expect(papersSaid([entry({ due: false, printed: false }, note)], null)).toBe('done.notePrinted')
    expect(papersSaid([entry(label, { id: null, printed: false, state: 'NOT_NEEDED' })], null)).toBe('done.labelPrinted')
    // One of several is enough.
    expect(papersSaid([entry(label, note), entry(label, { ...note, printed: false })], null)).toBe('done.noteNotPrinted')
    expect(papersSaid([entry(label, { id: null, printed: false, state: 'OFFICE' })], null)).toBe('done.packed')
  })
  it('as a PDF: it opened, it did not, or the note is not ready', () => {
    const [label, note] = [{ due: true, printed: true }, { id: 'ddt', printed: false }]
    const one = [entry({ due: true, printed: false }, { id: 'ddt', printed: false })]
    expect([papersSaid(one, 'yes'), papersSaid(one, 'no'), papersSaid(one, 'notReady')]).toEqual(['done.opened', 'done.notOpened', 'done.noteNotReady'])
    // The message carries "Print" only while a paper that is there still has to be printed.
    expect(['done.opened', 'done.openedNote', 'done.notOpened', 'done.labelNotPrinted', 'done.nothingPrinted'].every(printsNext)).toBe(true)
    // The label printer took the label: the PDF leaves it out, and the words ask only for the delivery note.
    expect([labelsCame([entry(label, note)]), labelsCame([entry({ due: true, printed: false }, note)]), labelsCame([entry(label, note), entry({ due: true, printed: false }, note)]), labelsCame([entry({ due: false, printed: false }, note)])]).toEqual([true, false, false, false])
    expect(papersSaid(one, 'note')).toBe('done.openedNote')
    // Printed on the phone before, and the printer said so: not a second time. Sent, and nobody said "printed": it stays in the PDF.
    const there = entry({ due: false, printed: false, there: true }, note)
    expect([labelsCame([there]), labelsCame([there, entry(label, note)]), labelsCame([there, entry({ due: false, printed: false, there: false }, note)]), labelsCame([entry({ due: false, printed: false, there: true }, { id: null, printed: false, state: 'NOT_NEEDED' })])]).toEqual([true, true, false, false])
    expect([papersSaid([there], 'note'), printsNext('done.openedNoteOn')]).toEqual(['done.openedNoteOn', true])
    // A new label for a box that has one: the message says where it goes.
    const again = (over: number[]) => ({ labels: { due: true, printed: true, problem: null, over } })
    expect([overSaid([there]), overSaid([again([])]), overSaid([again([1, 3])])]).toEqual([null, null, '1, 3'])
    expect(['done.printed', 'done.packed', 'done.noteNotReady', 'done.packedOnly', 'done.left'].some(printsNext)).toBe(false)
  })
  it('the PDF holds the labels of the boxes that still need one, and no other', () => {
    const of = (toPaper: string[], id: string | null = 'n1', due = true) => ({ ...entry({ due, printed: false }, { id, printed: false }), labels: { due, printed: false, problem: null, toPaper } })
    expect([paperLabels([of(['b2'])]), paperLabels([of(['b2']), of([])]), paperLabels([of([])]), paperLabels([of(['b1'], null)])]).toEqual([['b2'], ['b2'], false, ['b1']])
    // Nothing else to print, or a server that names no box: all of them, as before.
    expect([paperLabels([of([], null, false)]), paperLabels([entry({ due: true, printed: false }, { id: 'n1', printed: false })])]).toEqual([true, true])
    const sent: unknown[] = []
    const api = { bytes: (_: string, asked: { body: unknown }) => (sent.push(asked.body), Promise.resolve(new Uint8Array())) } as unknown as ApiClient
    for (const labels of [undefined, false, [], ['b2']] as const) void papersOf(api, ['sh-1'], labels === undefined ? {} : { labels })
    expect(sent).toEqual([{}, { labels: false }, { labels: false }, { labelsOf: ['b2'] }])
  })
  it('a box that was opened again stays until its new label is on it, and that is no question of money', () => {
    const waiting = { ...entry({ due: true, printed: true }, { id: 'n1', printed: true }), waits: { for: 'LABEL' as const, asked: false } }
    const credit = entry({ due: true, printed: true }, { id: 'n2', printed: true }, { asked: true })
    expect([waitsSaid([waiting]), waitsSaid([waiting, credit]), labelWaits([waiting, credit])]).toEqual([null, 'done.waitsAsked', [waiting]])
  })
  it('goods that wait for the yes say whether it is asked', () => {
    const note = { id: 'ddt', printed: true }
    const label = { due: true, printed: true }
    expect([waitsSaid([entry(label, note)]), waitsSaid([entry(label, note, { asked: true })]), waitsSaid([entry(label, note, { asked: true }), entry(label, note, { asked: false })])]).toEqual([null, 'done.waitsAsked', 'done.waitsToAsk'])
  })
  it('goods somebody said no to say who and why, once, and never "the yes is asked"', () => {
    const no = { en: 'Held for credit. Seed Finance said no.', it: 'Fermo per il fido. Seed Finance ha detto di no.' }
    const refused = { ...entry({ due: true, printed: true }, { id: 'n1', printed: true }), waits: { for: 'CREDIT' as const, asked: false, no } }
    expect([noSaid([refused, refused], 'en'), noSaid([refused], 'it'), waitsSaid([refused])]).toEqual([no.en, no.it, null])
    expect(noSaid([entry({ due: true, printed: true }, { id: 'n2', printed: true }, { asked: true })], 'en')).toBeNull()
  })
  it('every sentence is there, in both languages', () => {
    const said = ['done.waitsNo', 'done.some', 'done.over', 'done.openedNote', 'done.openedNoteOn', 'done.stays', 'done.notTried', 'done.printed', 'done.notePrinted', 'done.labelPrinted', 'done.packedOnly', 'done.noteNotPrinted', 'done.labelNotPrinted', 'done.nothingPrinted', 'done.noteNotReady', 'done.beforeTheDriver', 'done.waitsAsked', 'done.waitsToAsk', 'done.waitsLabel', 'leaves.invoice', 'problem.NOTE_NOT_READY', 'problem.INVOICED']
    for (const locale of ['en', 'it'] as const) for (const key of said) expect(Object.keys(CATALOGUE[locale][PACK_NS]!), `${locale} ${key}`).toContain(key)
  })
})

describe('orders packed one by one', () => {
  const bare = (words: string) => new ApiError('conflict', 409, 'conflict', words, null, [{ path: 'override/GARMENT_LABELS_OWED', message: words }])
  const work = (orderId: string): PackWork => ({ create: { salesOrderId: orderId } as PackWork['create'], body: { leaves: true, overrides: ['PRICE_TO_FOLLOW'] }, item: { id: '', orderIds: [orderId], number: orderId } })
  const asks = (error: unknown) => doorStopsOf(error) !== null

  it('each order asks for itself: what was passed for the first never lets the second go', async () => {
    const works = ['one', 'two', 'three'].map(work)
    const made = new Map<string, string>()
    const sent: { readonly order: string; readonly codes: readonly string[]; readonly reason: string | undefined }[] = []
    const finish = async (each: PackWork, body: FinishInput) => {
      const order = each.item.orderIds![0]!
      sent.push({ order, codes: body.override?.codes ?? [], reason: body.override?.reason })
      if (order !== 'three' && !body.override?.codes.includes('GARMENT_LABELS_OWED')) throw bare(`${order} is bare`)
      return order
    }
    const first = await packRound({ works, made, answers: null, asks, finish })
    // Two of them ask, each in its own words; the third is packed already.
    expect([first.asked.map((stop) => [stop.work.item.number, (stop.error as Error).message]), first.failed, [...made.keys()]]).toEqual([[['one', 'one is bare'], ['two', 'two is bare']], null, ['three']])
    // Only the first is answered: the second stays, and nothing is packed twice.
    const passed = { override: { reason: 'They sew them on', codes: ['GARMENT_LABELS_OWED'] } }
    const second = await packRound({ works, made, answers: new Map([['one', passed]]), skips: new Set(['two']), asks, finish })
    expect([second.asked, second.failed, [...made.keys()]]).toEqual([[], null, ['three', 'one']])
    expect(sent.map((entry) => [entry.order, entry.reason])).toEqual([['one', undefined], ['two', undefined], ['three', undefined], ['one', 'They sew them on']])
    expect(bodyWith(works[0]!.body, { overrides: ['PAYMENT_DUE_AT_SHIP'] }).overrides).toEqual(['PRICE_TO_FOLLOW', 'PAYMENT_DUE_AT_SHIP'])
  })

  it('two orders that are not paid: the window asks for none of them, each one asks at the door', async () => {
    const facts = { ...NEW_FACTS, notPaid: ['SEED-SO-0109'], leavingAsks: undefined }
    const each = draft({ way: 'EACH', kind: 'OUR_DRIVER', leaves: true, unpaid: true, weights: { 'order-0109': '3', 'order-0106': '2' } }, facts)
    expect(packHeld({ target: ORDERS, facts, draft: { ...each, unpaid: false }, busy: false, other: false })).toBeNull()
    expect(['order-0109', 'order-0106'].map((id) => eachBody(facts, each, id))).toEqual([expect.not.objectContaining({ overrides: expect.anything() }), expect.not.objectContaining({ overrides: expect.anything() })])
    const due = new ApiError('conflict', 409, 'conflict', 'not paid', null, [{ path: 'warning/PAYMENT_DUE_AT_SHIP', message: 'not paid' }])
    const round = await packRound({ works: ['order-0109', 'order-0106'].map((id) => ({ ...work(id), body: eachBody(facts, each, id) })), made: new Map<string, string>(), asks, finish: async (_each, body) => (body.overrides?.includes('PAYMENT_DUE_AT_SHIP') ? 'gone' : Promise.reject(due)) })
    expect(round.asked.map((stop) => stop.work.item.number)).toEqual(['order-0109', 'order-0106'])
  })

  it('another problem ends the round: the ones before it stay packed', async () => {
    const made = new Map<string, string>()
    const lost = new Error('no answer')
    const round = await packRound({ works: ['one', 'two', 'three'].map(work), made, answers: null, asks, finish: async (each) => (each.item.number === 'two' ? Promise.reject(lost) : each.item.number) })
    expect([round.asked, round.failed?.error, round.failed?.work.item.number, [...made.values()]]).toEqual([[], lost, 'two', ['one']])
    // The end says of each why it stays, and which one nobody tried.
    expect(notMade(['one', 'two', 'three'].map(work), made, new Map([['two', lost]]))).toEqual([{ number: 'two', error: lost, tried: true }, { number: 'three', error: null, tried: false }])
  })
})
