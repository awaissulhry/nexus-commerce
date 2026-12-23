import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { Claim } from '../api'
import {
  canFor,
  claim,
  CLAIM_PHOTOS,
  CONTACTS,
  DISCREPANCY_PHOTOS,
  LETTERS,
  PHOTO_ADDRESSES,
  costless,
  COUNTS,
  FOUND_LOTS,
  inShell,
  LEATHER_STOCK,
  LOT_HIDES,
  LOTS,
  NOW,
  OPEN_ROWS,
  PAD_STOCK,
  PREFIX,
  REASON_LIST,
  RECEIPT,
  returnAnswer,
  ROWS,
  SEND_CHECK,
  withoutCost,
  ZERO_COUNTS,
  type RoleCase,
} from '../demo/fixtures'
import { answerDraftOf, formOf, goodsDraftOf, NO_RETURN, ready, sendDraftOf, withCheck, words, type ClaimRecordModel, type ClaimsListModel, type ReturnDialogModel, type ReturnDraft } from '../model'
import { ClaimRecordView } from '../record/view/ClaimRecordView'
import { ClaimsListView } from './view/ClaimsListView'
// ---- B-TH-263: the claim's docked thread in the design cases (RecordFrame beside every tab; its own supplier, made-up) ----
import { designDockedThread } from '../../../_shared/record-frame/fixtures'
import { DEFAULT_TIME_ZONE } from '../../../../lib/i18n/clock'

/**
 * SCR-131 — Returns & claims to suppliers (design purchasing.claims) with made-up data only: the tiles (open, waiting
 * for the supplier, credit expected, closed this month), the list frame of returns and claims in every state, the
 * filter chips a receipt or a lot opens it with, the kind, the selection with Export, live updates, Return to supplier
 * (find the lot, its hides one by one or its stock per place, the reason, the remedy, an optional e-mail, the return DDT;
 * held with its reason; refused; the result), and the record: the Claim tab (facts, the fields a state allows, the
 * explicit save, the lines), Goods & credit (DDTs, stock moves, then the credit expected beside the credit note Finance
 * matches; B-TH-263 merged the two tabs), the docked thread (Activity went: its tools are in the thread's "⋯"), every dialog
 * (send, answer, send the goods back, close, cancel, remove lines) and the states.
 * Roles: Buyer (with costs), Warehouse (sends goods back, no money), Read-only, Planner, Sales (no purchasing.view).
 */

type Case = { kind: 'list'; role: RoleCase; list: ClaimsListModel } | { kind: 'record'; role: RoleCase; record: ClaimRecordModel }

const NO_FILTERS = { q: '', f: '', receipt: null, lot: null }

function listCase(role: RoleCase, over: Partial<ClaimsListModel> = {}): Case {
  const can = canFor(role)
  const rows = over.rows ?? { items: OPEN_ROWS, more: false, problem: null }
  const shown = can.cost ? rows : { ...rows, items: rows.items?.map(withoutCost) ?? null }
  return {
    kind: 'list',
    role,
    list: { prefix: PREFIX, can, view: 'open', filters: NO_FILTERS, chips: { receipt: null }, counts: COUNTS, countsProblem: null, asOf: NOW, live: 'live', updates: 0, notice: null, ret: null, timeZone: DEFAULT_TIME_ZONE, ...over, rows: shown },
  }
}

const only = (...statuses: string[]) => ({ items: ROWS.filter((row) => statuses.includes(row.status)), more: false, problem: null })

function ret(over: Partial<ReturnDraft> = {}, model: Partial<ReturnDialogModel> = {}): ReturnDialogModel {
  return { draft: { ...NO_RETURN, reasons: ready(REASON_LIST), ...over }, busy: false, problem: null, result: null, ...model }
}
const leatherPicked = (over: Partial<ReturnDraft> = {}): Partial<ReturnDraft> => ({
  lot: FOUND_LOTS[0]!,
  stock: ready(LEATHER_STOCK),
  hides: ready(LOT_HIDES),
  hideIds: LOT_HIDES.map((hide) => hide.id),
  quantities: {},
  ...over,
})
// B-W2b-14: New claim (the Return dialog in its claim mode).
const newClaim = (over: Partial<ReturnDraft> = {}, model: Partial<ReturnDialogModel> = {}) => ret(over, { mode: 'claim', ...model })
const filled = (over: Partial<ReturnDraft> = {}): Partial<ReturnDraft> => leatherPicked({ reasonCode: 'QUALITY', reasonNote: 'Fori vicino al fianco', ddt: { transportBy: 'CARRIER', carrier: 'Trasporti Demo S.r.l.', packages: '1', grossWeightKg: '14,5', appearance: 'Arrotolate su pallet', remarks: '' }, ...over })

function recordCase(role: RoleCase, value: Claim, over: Partial<ClaimRecordModel> = {}): Case {
  const can = canFor(role)
  const shown = can.cost ? value : costless(value)
  return {
    kind: 'record',
    role,
    record: {
      prefix: PREFIX,
      can,
      tab: 'claim',
      claim: { status: 'ready', value: shown },
      live: 'live',
      changed: null,
      notice: null,
      busy: false,
      dialog: null,
      dialogProblem: null,
      form: null,
      formProblem: null,
      saving: false,
      reasons: ready(REASON_LIST),
      timeZone: DEFAULT_TIME_ZONE,
      ...over,
    },
  }
}

function ClaimsDesign({ model }: { model: Case }) {
  if (model.kind === 'list') return inShell('/purchasing/claims', createElement(ClaimsListView, { model: model.list }), model.role)
  const value = model.record.claim.status === 'ready' ? model.record.claim.value : null
  const id = value?.id ?? 'x'
  return inShell(`/purchasing/claims/${id}`, createElement(ClaimRecordView, { model: model.record, thread: value ? designDockedThread({ recordType: 'SupplierClaim', record: value.number, party: { name: value.supplier.name, role: 'supplier' } }) : null }), model.role)
}

const RETURN_SENT = claim('RETURN', 'SENT')
const RETURN_DONE = claim('RETURN', 'SENT', { returned: 3 })
const CLAIM_DRAFT = claim('CLAIM', 'DRAFT')
const CLAIM_SENT = claim('CLAIM', 'SENT')
const CLAIM_ACCEPTED = claim('CLAIM', 'ACCEPTED')
const CLAIM_FROM_PORTAL = claim('CLAIM', 'ACCEPTED', { remedy: 'REPLACEMENT', expectedCreditAmount: null, supplierAnswer: 'La pelle nuova parte lunedì.', supplierBy: '2026-12-04', supplierFiles: [{ ...CLAIM_PHOTOS[0]!, id: '00000000-0000-4000-8000-000000007575', originalName: 'pelle-nuova-demo.jpg', createdById: null }] })
const editing = { ...formOf(CLAIM_DRAFT), reasonCode: 'OTHER', reasonNote: '' }
// B-W2b-14: a claim with its evidence (photos, the discrepancy's photo, two letter versions) and one from an NCR.
const EVIDENCE_DRAFT = { ...CLAIM_DRAFT, photos: CLAIM_PHOTOS, discrepancyPhotos: DISCREPANCY_PHOTOS, letters: LETTERS }
const EVIDENCE_SENT = { ...CLAIM_SENT, photos: CLAIM_PHOTOS, discrepancyPhotos: DISCREPANCY_PHOTOS, letters: LETTERS }
const evidence = { photos: PHOTO_ADDRESSES }

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-131',
  title: 'Returns & claims to suppliers (the list, Return to supplier, a claim)',
  view: ClaimsDesign,
  cases: [
    // ---- the list ----
    { id: 'open', label: 'Open returns and claims with their values (buyer)', model: listCase('buyer'), note: 'The default view: every claim not settled yet. Tiles are saved filters; the value column is the cost grain.' },
    { id: 'tile-waiting', label: 'Tile: waiting for the supplier (sent)', model: listCase('buyer', { view: 'sent', rows: only('SENT') }) },
    { id: 'tile-credit', label: 'Tile: credit expected (accepted, asking a credit note)', model: listCase('buyer', { view: 'credit', rows: only('ACCEPTED') }) },
    { id: 'tile-closed', label: 'Tile: closed this month', model: listCase('buyer', { view: 'closedMonth', rows: only('CLOSED') }) },
    { id: 'all-states', label: 'Rows ▾ Every state, cancelled and closed included', model: listCase('buyer', { view: 'all', rows: { items: ROWS, more: true, problem: null } }) },
    { id: 'receipt-filter', label: 'Opened from a receipt: its claims in every state, the chip says which receipt', model: listCase('warehouse', { view: 'all', filters: { ...NO_FILTERS, receipt: RECEIPT.id }, chips: { receipt: RECEIPT.number }, rows: { items: ROWS.slice(0, 2), more: false, problem: null } }) },
    { id: 'lot-filter', label: 'Opened from a lot: its claims, the filter bar names the lot', model: listCase('warehouse', { view: 'all', filters: { ...NO_FILTERS, lot: LOTS.leather.id }, filter: `lot:${LOTS.leather.id}`, rows: { items: ROWS.filter((row) => row.lots.some((lot) => lot.id === LOTS.leather.id)), more: false, problem: null } }) },
    { id: 'lot-filter-unknown', label: 'A lot without claims', model: listCase('buyer', { view: 'all', filters: { ...NO_FILTERS, lot: LOTS.pads.id }, filter: `lot:${LOTS.pads.id}`, rows: { items: [], more: false, problem: null } }) },
    { id: 'kind-returns', label: 'Returns only (the filter bar)', model: listCase('buyer', { filters: { ...NO_FILTERS, f: 'kind:RETURN' }, filter: 'kind:RETURN', rows: { items: OPEN_ROWS.filter((row) => row.kind === 'RETURN'), more: false, problem: null } }) },
    { id: 'selection', label: 'Rows selected: Export N (CSV)', model: listCase('buyer', { selected: OPEN_ROWS.slice(0, 3).map((row) => row.id) }) },
    { id: 'live-updates', label: 'Live: 2 updates waiting behind "Show"', model: listCase('buyer', { updates: 2 }) },
    { id: 'warehouse', label: 'Warehouse: Return to supplier, no money (no value column)', model: listCase('warehouse') },
    { id: 'read-only', label: 'Read-only: the list, Return to supplier held with the missing permission', model: listCase('readOnly') },
    { id: 'planner', label: 'Planner: reads the claims, no money, no return', model: listCase('planner') },
    { id: 'sales', label: 'Sales: no purchasing.view — the page says so', model: listCase('sales') },
    { id: 'empty', label: 'First day: no returns or claims (and every tile 0)', model: listCase('warehouse', { rows: { items: [], more: false, problem: null }, counts: ZERO_COUNTS }) },
    { id: 'no-match', label: 'A search that matches nothing: Clear filters', model: listCase('buyer', { filters: { ...NO_FILTERS, q: 'zzz' }, rows: { items: [], more: false, problem: null } }) },
    { id: 'loading', label: 'Loading: the tiles say — and the rows are skeletons', model: listCase('buyer', { rows: { items: null, more: false, problem: null }, counts: null, asOf: null, live: 'connecting' }) },
    { id: 'error', label: "The list couldn't be read (offline)", model: listCase('buyer', { rows: { items: null, more: false, problem: 'problem.offline' }, counts: null, countsProblem: 'problem.offline', asOf: null, live: 'offline' }) },
    { id: 'keys', label: 'The keyboard shortcuts', model: listCase('warehouse', { helpOpen: true }) },
    // ---- Return to supplier ----
    { id: 'return-start', label: 'Return to supplier: find the lot first (held: pick the lot)', model: listCase('warehouse', { ret: ret() }) },
    { id: 'return-search', label: 'Return to supplier: lots in stock found by the search', model: listCase('warehouse', { ret: ret({ q: 'LT-DEMO', found: ready(FOUND_LOTS) }) }) },
    { id: 'return-hides', label: 'A leather lot: its three hides in stock, ticked; held until the reason is chosen', model: listCase('warehouse', { ret: ret(leatherPicked()) }) },
    { id: 'return-ready', label: 'Ready: reason, credit asked, carrier, packages and weight (Create return)', model: listCase('warehouse', { ret: ret(filled()) }) },
    { id: 'return-quantity', label: 'A lot by quantity (protectors): how much from each place', model: listCase('warehouse', { ret: ret({ lot: FOUND_LOTS[1]!, stock: ready(PAD_STOCK), hides: ready([]), quantities: { [PAD_STOCK[0]!.location.id]: '24', [PAD_STOCK[1]!.location.id]: '' }, reasonCode: 'WRONG_ITEM' }) }) },
    { id: 'return-too-much', label: 'Held: more than a place holds', model: listCase('warehouse', { ret: ret({ lot: FOUND_LOTS[1]!, stock: ready(PAD_STOCK), hides: ready([]), quantities: { [PAD_STOCK[0]!.location.id]: '30' }, reasonCode: 'WRONG_ITEM' }) }) },
    { id: 'return-mail', label: 'With an e-mail to the supplier: its contacts, the quality desk ticked', model: listCase('warehouse', { ret: ret(filled({ mail: true, contacts: ready(CONTACTS), contactIds: [CONTACTS[0]!.id] })) }) },
    { id: 'return-other-reason', label: 'Reason "Other": the note is required', model: listCase('warehouse', { ret: ret(filled({ reasonCode: 'OTHER', reasonNote: '' })) }) },
    { id: 'return-refused', label: 'Refused: a hide is reserved for a work order (said in our words)', model: listCase('warehouse', { ret: ret(filled(), { problem: words('ret.refused.reserved') }) }) },
    { id: 'return-busy', label: 'Creating the return', model: listCase('warehouse', { ret: ret(filled(), { busy: true }) }) },
    { id: 'return-done', label: 'Done: the claim, the goods out, the return DDT with its PDF (warehouse: no credit amount)', model: listCase('warehouse', { ret: ret(filled(), { result: returnAnswer() }) }) },
    { id: 'return-done-buyer', label: 'Done, seen with costs: the credit expected; a material now over-reserved', model: listCase('owner', { ret: ret(filled(), { result: returnAnswer({ overReserved: [{ itemId: LOTS.leather.id, itemColourId: null, available: '0.0000', reserved: '52.0000' }] }) }) }) },
    // ---- a claim ----
    { id: 'record-return-sent', label: 'A return, sent: Send the goods back is the main act', model: recordCase('warehouse', RETURN_SENT) },
    { id: 'record-claim-draft', label: 'A claim draft (buyer): every field may change, Send', model: recordCase('buyer', CLAIM_DRAFT) },
    { id: 'record-claim-editing', label: 'Changing the draft: reason "Other" without its note — Save held, ⌘S', model: recordCase('buyer', CLAIM_DRAFT, { form: editing }) },
    { id: 'record-claim-save-refused', label: 'The save refused: someone changed it meanwhile', model: recordCase('buyer', CLAIM_DRAFT, { form: { ...formOf(CLAIM_DRAFT), internalNote: 'Chiesto campione di confronto' }, formProblem: words('problem.changed'), changed: { at: NOW } }) },
    { id: 'record-lines-selected', label: 'Draft lines selected: Remove N', model: recordCase('buyer', CLAIM_DRAFT, { selected: CLAIM_DRAFT.lines.map((line) => line.id) }) },
    { id: 'record-claim-sent', label: 'A claim sent: Record the answer; only the remedy, the credit agreed and the note change', model: recordCase('buyer', CLAIM_SENT) },
    { id: 'record-claim-accepted', label: 'Accepted for 15,00 agreed: Close', model: recordCase('buyer', CLAIM_ACCEPTED) },
    { id: 'record-claim-rejected', label: 'Rejected by the supplier: Send again or close', model: recordCase('buyer', claim('CLAIM', 'REJECTED')) },
    { id: 'record-closed', label: 'Closed: read-only with how it was settled', model: recordCase('buyer', claim('RETURN', 'CLOSED')) },
    { id: 'record-cancelled', label: 'A cancelled draft: read-only with why', model: recordCase('buyer', claim('CLAIM', 'CANCELLED', { sentAt: null })) },
    { id: 'record-read-only', label: 'Read-only role: every act held with the missing permission', model: recordCase('readOnly', RETURN_SENT) },
    // ---- B-TH-263: Goods & credit (Goods returned + Credit, one tab) and the docked thread (Activity went) ----
    { id: 'record-goods', label: 'Goods & credit: three hides out of N-STORE with DDT 146/2026 (its PDF), then the credit', model: recordCase('warehouse', RETURN_DONE, { tab: 'goods' }) },
    { id: 'record-goods-not-yet', label: 'Goods & credit: a return sent, nothing gone yet', model: recordCase('warehouse', RETURN_SENT, { tab: 'goods' }) },
    { id: 'record-goods-claim', label: 'Goods & credit on a claim: nothing returned — claim only; the credit expected', model: recordCase('buyer', CLAIM_SENT, { tab: 'goods' }) },
    { id: 'record-claim-portal', label: 'The supplier answered in its portal: new goods, by when, with its words and a file', model: recordCase('buyer', CLAIM_FROM_PORTAL) },
    { id: 'record-credit', label: 'Goods & credit: the credit expected beside the credit note Finance matches', model: recordCase('buyer', CLAIM_ACCEPTED, { tab: 'goods' }) },
    { id: 'record-credit-replacement', label: 'Goods & credit for a replacement: no credit expected', model: recordCase('buyer', claim('RETURN', 'ACCEPTED', { remedy: 'REPLACEMENT' }), { tab: 'goods' }) },
    { id: 'record-credit-no-cost', label: 'Goods & credit without the cost grain (warehouse): the amounts are not drawn', model: recordCase('warehouse', RETURN_DONE, { tab: 'goods' }) },
    {
      id: 'record-thread-docked',
      label: 'The thread docked beside the claim (40 %): its "⋯" holds Activity’s tools',
      model: recordCase('buyer', CLAIM_SENT),
      note: 'The band sits in the shell’s band row; the thread is docked at 40 %, ⌘J hides it. Its "⋯" holds Add task, Ask a partner to approve, Share with a partner, Followers, Follow, Mute, Remind me; "Reply to" reaches this claim’s supplier only.',
    },
    { id: 'record-changed', label: 'Changed by someone else while a dialog was open', model: recordCase('buyer', CLAIM_SENT, { changed: { at: NOW }, dialog: { kind: 'answer', draft: answerDraftOf(CLAIM_SENT) } }) },
    { id: 'record-notice', label: 'Just sent by e-mail', model: recordCase('buyer', CLAIM_SENT, { notice: { tone: 'success', words: words('notice.sentMail', { number: CLAIM_SENT.number }) } }) },
    { id: 'dialog-send', label: 'Send: the suggested contact ticked, the standard text in Italian, no price', model: recordCase('buyer', CLAIM_DRAFT, { dialog: { kind: 'send', draft: withCheck(sendDraftOf(CLAIM_DRAFT, { files: true }), ready(SEND_CHECK)) } }) },
    { id: 'dialog-send-loading', label: 'Send: the recipients loading', model: recordCase('buyer', CLAIM_DRAFT, { dialog: { kind: 'send', draft: sendDraftOf(CLAIM_DRAFT, { files: true }) } }) },
    { id: 'dialog-send-no-mail', label: 'Send without an e-mail (told another way); the remedy chosen now', model: recordCase('buyer', { ...CLAIM_DRAFT, remedy: null }, { dialog: { kind: 'send', draft: { ...withCheck(sendDraftOf({ remedy: null, photos: [] }, { files: true }), ready(SEND_CHECK)), withMail: false, remedy: 'CREDIT' } } }) },
    { id: 'dialog-send-refused', label: 'Send refused meanwhile (read again)', model: recordCase('buyer', CLAIM_DRAFT, { dialog: { kind: 'send', draft: withCheck(sendDraftOf(CLAIM_DRAFT, { files: true }), ready(SEND_CHECK)) }, dialogProblem: words('problem.changed') }) },
    { id: 'dialog-answer', label: 'Record the answer: accepted, 15,00 agreed', model: recordCase('buyer', CLAIM_SENT, { dialog: { kind: 'answer', draft: { outcome: 'ACCEPTED', answer: 'Accettiamo: nota di credito entro fine mese.', remedy: 'CREDIT', agreed: '15,00' } } }) },
    { id: 'dialog-answer-held', label: 'Record the answer: held until the outcome is said', model: recordCase('buyer', CLAIM_SENT, { dialog: { kind: 'answer', draft: answerDraftOf(CLAIM_SENT) } }) },
    { id: 'dialog-goods-back', label: 'Send the goods back: the lines still here and the return DDT', model: recordCase('warehouse', RETURN_SENT, { dialog: { kind: 'returnGoods', draft: { ...goodsDraftOf(RETURN_SENT), ddt: { transportBy: 'SENDER', carrier: '', packages: '2', grossWeightKg: '15', appearance: '', remarks: '' } } } }) },
    { id: 'dialog-goods-refused', label: 'Send the goods back refused: a hide reserved', model: recordCase('warehouse', RETURN_SENT, { dialog: { kind: 'returnGoods', draft: { ...goodsDraftOf(RETURN_SENT), ddt: { transportBy: 'SENDER', carrier: '', packages: '1', grossWeightKg: '15', appearance: '', remarks: '' } } }, dialogProblem: words('ret.refused.reserved') }) },
    { id: 'dialog-returned', label: 'The goods went back: the DDT and its PDF', model: recordCase('warehouse', RETURN_DONE, { tab: 'goods', dialog: { kind: 'returned', answer: returnAnswer() } }) },
    { id: 'dialog-close', label: 'Close: how it was settled', model: recordCase('buyer', CLAIM_ACCEPTED, { dialog: { kind: 'close', note: 'Nota di credito NC-DEMO-7 ricevuta.' } }) },
    { id: 'dialog-cancel', label: 'Cancel a draft: why (held until 3 characters)', model: recordCase('buyer', CLAIM_DRAFT, { dialog: { kind: 'cancel', reason: '' } }) },
    { id: 'dialog-remove-lines', label: 'Remove lines of a draft: what goes, what stays', model: recordCase('buyer', CLAIM_DRAFT, { dialog: { kind: 'removeLines', lineIds: CLAIM_DRAFT.lines.map((line) => line.id) } }) },
    // ---- B-W2b-14 (SCM-135): New claim, the evidence and letter, goods back as SUPPLIER_RETURN ----
    { id: 'w2b-new-claim', label: 'W2b · New claim (primary, c): find the lot first; no e-mail, no DDT — a draft that keeps the goods', model: listCase('buyer', { ret: newClaim() }) },
    { id: 'w2b-new-claim-ready', label: 'W2b · New claim ready: the hides of a leather lot, the reason, the remedy, found at cutting (Create claim)', model: listCase('buyer', { ret: newClaim(leatherPicked({ reasonCode: 'QUALITY', reasonNote: 'Buchi vicino al fianco trovati al taglio', foundAt: 'CUTTING' })) }) },
    { id: 'w2b-new-claim-quantity', label: 'W2b · New claim on a lot by quantity: how much the claim is about (nothing leaves the stock)', model: listCase('buyer', { ret: newClaim({ lot: FOUND_LOTS[1]!, stock: ready(PAD_STOCK), hides: ready([]), quantities: { [PAD_STOCK[0]!.location.id]: '6', [PAD_STOCK[1]!.location.id]: '' }, reasonCode: 'WRONG_ITEM' }) }) },
    { id: 'w2b-new-claim-held', label: 'W2b · New claim held: the reason is not chosen yet', model: listCase('buyer', { ret: newClaim(leatherPicked()) }) },
    { id: 'w2b-new-claim-refused', label: 'W2b · New claim refused: a hide is no longer in stock (our words)', model: listCase('buyer', { ret: newClaim(leatherPicked({ reasonCode: 'QUALITY' }), { problem: words('ret.refused.hideGone') }) }) },
    { id: 'w2b-new-claim-busy', label: 'W2b · Creating the claim', model: listCase('buyer', { ret: newClaim(leatherPicked({ reasonCode: 'QUALITY' }), { busy: true }) }) },
    { id: 'w2b-new-claim-read-only', label: 'W2b · Read-only: New claim held with the missing permission', model: listCase('readOnly') },
    { id: 'w2b-evidence-draft', label: 'W2b · Claim › evidence: area affected, two photos (removable from the draft by the owner), the discrepancy’s photo, the supplier’s contact, two letter versions', model: recordCase('owner', EVIDENCE_DRAFT, evidence) },
    { id: 'w2b-evidence-buyer', label: 'W2b · The buyer: photos added, Remove held without files.delete', model: recordCase('buyer', EVIDENCE_DRAFT, evidence) },
    { id: 'w2b-evidence-capture', label: 'W2b · Adding a photo of what is wrong (the camera or a file)', model: recordCase('buyer', EVIDENCE_DRAFT, { ...evidence, photoStep: true }) },
    { id: 'w2b-evidence-loading', label: 'W2b · Photos loading (their addresses not read yet)', model: recordCase('buyer', EVIDENCE_DRAFT, { photos: {} }) },
    { id: 'w2b-evidence-sent', label: 'W2b · Sent: more photos may be added; removing held (only a draft’s)', model: recordCase('owner', EVIDENCE_SENT, evidence) },
    { id: 'w2b-evidence-empty', label: 'W2b · No photo and no letter yet', model: recordCase('buyer', CLAIM_DRAFT) },
    { id: 'w2b-evidence-no-files', label: 'W2b · A role without files.read (planner): the photos and letters held, saying why', model: recordCase('planner', EVIDENCE_SENT, evidence) },
    { id: 'w2b-evidence-from-ncr', label: 'W2b · A claim opened from a nonconformance: the NCR linked', model: recordCase('buyer', { ...EVIDENCE_SENT, ncr: { id: '00000000-0000-4000-8000-000000007474', number: 'NCR-DEMO-0007' } }, evidence) },
    { id: 'w2b-dialog-remove-photo', label: 'W2b · Remove a draft’s photo (taken by mistake)', model: recordCase('owner', EVIDENCE_DRAFT, { ...evidence, dialog: { kind: 'removePhoto', fileId: CLAIM_PHOTOS[1]!.id } }) },
    { id: 'w2b-letter-kept', label: 'W2b · A letter version kept (notice)', model: recordCase('buyer', EVIDENCE_DRAFT, { ...evidence, notice: { tone: 'success', words: words('notice.letterKept', { version: 2 }) } }) },
    { id: 'w2b-letter-refused', label: 'W2b · The letter refused: the company’s letterhead is incomplete (where to fix it)', model: recordCase('buyer', EVIDENCE_DRAFT, { ...evidence, notice: { tone: 'danger', words: words('letter.refused.letterhead') } }) },
    { id: 'w2b-send-letter', label: 'W2b · Send: the claim letter (PDF, no price) goes with the e-mail, counting the photos', model: recordCase('buyer', EVIDENCE_DRAFT, { ...evidence, dialog: { kind: 'send', draft: withCheck(sendDraftOf(EVIDENCE_DRAFT, { files: true }), ready(SEND_CHECK)) } }) },
    { id: 'w2b-send-no-letterhead', label: 'W2b · Send without the letter: the letterhead is incomplete, the e-mail goes as text', model: recordCase('buyer', EVIDENCE_DRAFT, { ...evidence, dialog: { kind: 'send', draft: withCheck(sendDraftOf(EVIDENCE_DRAFT, { files: true }), ready({ ...SEND_CHECK, letter: { attached: false, problems: [{ path: 'company', message: 'x' }] } })) } }) },
    { id: 'w2b-goods-supplier-return', label: 'W2b · Goods returned: SUPPLIER_RETURN moves; each hide returned to the supplier', model: recordCase('warehouse', RETURN_DONE, { tab: 'goods' }) },
    { id: 'record-loading', label: 'A claim loading', model: recordCase('buyer', CLAIM_SENT, { claim: { status: 'loading' } }) },
    { id: 'record-not-found', label: 'Not found (or another company)', model: recordCase('buyer', CLAIM_SENT, { claim: { status: 'not_found' } }) },
    { id: 'record-forbidden', label: 'Sales: no purchasing.view', model: recordCase('sales', CLAIM_SENT, { claim: { status: 'forbidden' } }) },
    { id: 'record-error', label: "The claim couldn't be read", model: recordCase('buyer', CLAIM_SENT, { claim: { status: 'error', problem: 'problem.offline' }, live: 'offline' }) },
  ],
})
