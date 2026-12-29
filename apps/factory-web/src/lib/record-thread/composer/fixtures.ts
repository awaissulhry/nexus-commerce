import { defineDesignScreen } from '../../design/design-screen'
import { BRAND_ALPHA, BRAND_BETA } from '../../testing/two-brands'
import { DEMO_NOW, OFFICE_PEOPLE } from '../demo-data'
import type { ComposerContext } from './model'
import { ComposerCase, type ComposerCaseModel } from './view/ComposerCase'

/**
 * SCR-006-composer — the composer's audience switch (B-TH-205, T5; picture 3, approved 2026-11-17). Made-up data (the brand-wall
 * helpers' brands, the design kit's people). Each case is a state of the picture: it starts on Office note; typing; the reply in
 * blue (switch back and forth: the text stays; @mentions are taken out of a mail and named); a closed thread; no right to write;
 * a prospect; offline; a work order (For the floor); leaving with unsent text; Brand Beta's copy (the brand wall).
 */

const SALES_ORDER: ComposerContext = {
  recordType: 'SalesOrder',
  recordLabel: BRAND_ALPHA.numbers.order,
  party: { name: BRAND_ALPHA.tradeName },
  can: { post: true, email: true, manage: true },
  people: OFFICE_PEOPLE,
}

const TYPED = 'Cutting confirmed for Thursday 19 Nov.\nThe label move is fine: no cost, no new date.\nSample photos went to the customer this morning.\nOpen point: the hang tags arrive by courier on Monday.\n@Bea Esempio please tell the warehouse.'
const base: ComposerCaseModel = { context: SALES_ORDER, draft: { mode: 'note', body: '', forFloor: false }, now: DEMO_NOW }

export const designScreen = defineDesignScreen<ComposerCaseModel>({
  screen: 'SCR-006-composer',
  title: 'Record thread · the composer’s audience switch (T5)',
  view: ComposerCase,
  cases: [
    { id: 'start', label: 'Starts on Office note', model: base, note: 'Every visit starts on Office note (yellow box, lock, “Add note”). One click or R: Reply to Brand Alpha.' },
    { id: 'typing', label: 'Typing', model: { ...base, draft: { ...base.draft, body: TYPED } }, note: 'The box grows to about 40 % of the column, then scrolls inside. Switch to the reply: the text stays and the @mention is taken out and named.' },
    { id: 'reply', label: 'Reply to the customer', model: { ...base, draft: { mode: 'reply', body: 'Hello Alma,\nthe photos follow this afternoon.\nAlex', forFloor: false } }, note: 'The whole box in blue; Send names the audience: “Send to Brand Alpha”. To / Cc come with the send check (B-TH-207).' },
    {
      id: 'switched',
      label: 'After a switch to the reply',
      model: { ...base, draft: { mode: 'reply', body: 'please tell the warehouse.', forFloor: false }, notes: [{ key: 'switch.mentions', params: { names: '@Bea Esempio' } }] },
      note: 'Mentions stay in Office notes: taken out of the mail and named.',
    },
    { id: 'closed', label: 'Closed thread', model: { ...base, context: { ...SALES_ORDER, closed: { by: 'Bea Esempio', at: '2026-11-12T15:00:00.000Z' } } }, note: 'The box is replaced: nobody types into a closed thread. Reopen for those who manage threads.' },
    { id: 'no-right', label: 'No right to write', model: { ...base, context: { ...SALES_ORDER, can: { post: false, email: false, manage: false } } } },
    {
      id: 'prospect',
      label: 'Prospect',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'Inquiry', recordLabel: 'INQ-2026-0007', party: null, prospect: { name: 'Nova Esempio' } }, draft: { mode: 'reply', body: 'Hello, thank you for your request.', forFloor: false } },
      note: 'A request from someone who is not a customer yet: “Make the customer first”.',
    },
    {
      id: 'by-mail-only',
      label: 'Measurements: a note or an e-mail, no chat with the customer',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'MeasurementProfile', recordLabel: 'Measurements · Race suit', byMailOnly: { before: false } } },
      note: 'Data about one person: the portal shows it to nobody of the customer, so the line says to write that person an e-mail.',
    },
    {
      id: 'by-mail-only-before',
      label: 'Measurements: something was written in that chat before',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'MeasurementProfile', recordLabel: 'Measurements · Race suit', byMailOnly: { before: true } }, draft: { mode: 'reply', body: 'Hello Alma,\nwe need the inner leg once more.', forFloor: false } },
      note: 'What was shared there stays for the office to read; the line says that the customer never saw it.',
    },
    { id: 'offline', label: 'Offline', model: { ...base, context: { ...SALES_ORDER, offline: true }, draft: { ...base.draft, body: 'Cutting confirmed for Thursday.' } }, note: 'Send waits: “You are offline · your text stays on this device”.' },
    {
      id: 'work-order',
      label: 'Work order: For the floor',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }, draft: { mode: 'note', body: 'Use the grey mesh for the collar lining, as on the sample.', forFloor: true } },
      note: 'A work order has no customer: notes only. The tick is off by default; on, the line says what the tablets show.',
    },
    { id: 'leave', label: 'Leave with unsent text', model: { ...base, draft: { ...base.draft, body: 'Cutting confirmed for Thursday 19 Nov.' }, leaving: true }, note: 'Stay / Discard: Discard is never the default.' },
    // ---- B-TH-236 / B-TH-237
    {
      id: 'portal',
      label: 'In the portal only (no e-mail)',
      model: { ...base, context: { ...SALES_ORDER, portal: true }, draft: { mode: 'portal', body: 'Yes: 3 cm from the hem on both sizes, 54 and 56.', forFloor: false } },
      note: 'A third audience when the customer reads this record in its portal: no To or Cc, nothing is mailed; the line says their mail setting decides when they hear of it. Send: “Post to Brand Alpha”.',
    },
    {
      id: 'replying',
      label: 'Reply to a message: “Replying to …, 17 Nov ×”',
      model: { ...base, context: { ...SALES_ORDER, portal: true }, draft: { mode: 'portal', body: '', forFloor: false, link: { kind: 'reply', messageId: 'm-1', who: BRAND_ALPHA.portalPerson.name, at: '2026-11-17T09:41:00.000Z' } } },
      note: '⋯ › Reply on the customer’s portal message answers in the portal; on a mail, by e-mail with To filled. × lets the link go.',
    },
    {
      id: 'correcting',
      label: 'Correct a mail you sent',
      model: { ...base, draft: { mode: 'reply', body: 'Sorry, one change: cutting starts on Thursday 19 Nov, not Wednesday.', forFloor: false, link: { kind: 'correct', messageId: 'm-2', who: null, at: '2026-11-17T08:12:00.000Z', way: 'reply' } } },
      note: 'A correction goes the way the message went: whoever got the mail gets the correction (the send check asks “Send the correction to Brand Alpha?”). The old mail stays and says “Corrected below”.',
    },
    {
      id: 'amount',
      label: 'Office note with an amount (price readers)',
      model: { ...base, context: { ...SALES_ORDER, can: { ...SALES_ORDER.can, price: true } }, draft: { mode: 'note', body: 'Agreed on the phone: the second run at this price, delivery unchanged.', forFloor: false, amount: '18.450,00', currency: 'EUR' } },
      note: 'The price in its own field, never in the words; only people who see prices get the field and read it. Without the price right the box has no Amount button.',
    },
    {
      id: 'floor-price',
      label: 'Work order: a floor note that looks like a price is held',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }, draft: { mode: 'note', body: 'Lining at € 4,50 a metre: use the grey mesh.', forFloor: true } },
      note: 'Held before it goes, naming what looked like a price: the floor never sees money. Take it out, or write it as an office note’s amount.',
    },
    {
      id: 'correct-floor',
      label: 'Correct a note on the floor’s tablets',
      model: { ...base, context: { ...SALES_ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }, draft: { mode: 'note', body: 'Correction: the collar lining is black mesh, not grey.', forFloor: true, link: { kind: 'correct', messageId: 'm-3', who: null, at: '2026-11-17T08:30:00.000Z', way: 'note', forFloor: true } } },
      note: 'The note corrected is on the tablets: “For the floor” is on and stays on, so the floor reads the correction too.',
    },
    // ---- end B-TH-236 / B-TH-237
    // ---- F-SA-282a (B-SA-073): the API held a portal text that names another customer of ours; the tick lets it go again.
    {
      id: 'names-other',
      label: 'In the portal: the text names another customer (held)',
      model: { ...base, context: { ...SALES_ORDER, portal: true }, draft: { mode: 'portal', body: 'Yes: the same trims as on the earlier order of this season.', forFloor: false, namesOther: true, namesNoOtherCustomer: false } },
      note: 'The factory held the message: its text names another customer of ours (never which). Change the text, or tick “This text names no other customer”; then Post goes again with the tick.',
    },
    {
      id: 'names-other-ticked',
      label: 'In the portal: “This text names no other customer” ticked',
      model: { ...base, context: { ...SALES_ORDER, portal: true }, draft: { mode: 'portal', body: 'Yes: the same trims as on the earlier order of this season.', forFloor: false, namesOther: true, namesNoOtherCustomer: true } },
      note: 'Ticked: Post to Brand Alpha may go; a change of the text takes the tick off again (the factory checks the new text).',
    },
    // ---- end F-SA-282a
    // ---- F-CP-147 (the money wall L3; Owner O5 "warn, never block"; B-CP-020): words that look like a price, held once with a warning.
    {
      id: 'names-price-note',
      label: 'An office note names a price: warned once, Send anyway',
      model: { ...base, draft: { mode: 'note', body: 'The customer agreed 92,50 a jacket for the second run.', forFloor: false, namesPrice: true } },
      note: 'People who do not see prices read this thread too (a Sales worker, production): use the Amount field, or Send anyway — the same words, with the writer\'s yes. The warning repeats no amount.',
    },
    {
      id: 'names-price-portal',
      label: 'A message in the portal names a price: "Send it anyway?"',
      model: { ...base, context: { ...SALES_ORDER, portal: true }, draft: { mode: 'portal', body: 'Confirmed: 92,50 each, as in your PO.', forFloor: false, namesPrice: true } },
      note: 'The text stays as typed; a change of the words takes the warning off (the factory checks them again).',
    },
    // ---- end F-CP-147
    { id: 'brand-beta', label: 'Brand Beta’s copy (brand wall)', model: { ...base, context: { ...SALES_ORDER, recordLabel: BRAND_BETA.numbers.order, party: { name: BRAND_BETA.tradeName } }, draft: { mode: 'reply', body: '', forFloor: false } }, note: '“Reply to Brand Beta”: the reply names only this record’s customer.' },
  ],
})
