import { heldGrains, type Grain } from '../auth/grains/grains'
import { said, DomainError } from '../core/errors'
import { can, type Actor, type Permission } from '../core/permissions'

/**
 * B-CP-014 (customer page plan, the money wall: design 11 D6, leaks L1, L2 and L6; review B1): priced files, pure. A file that
 * shows our prices — an order confirmation, a quote, an invoice copy and its FatturaPA XML, a proforma, a commercial invoice, a
 * CN22 or CN23, a price list, a reminder letter, a statement, a shipment pack with a priced part, the customer's own PO — is
 * StoredFile.priced (factory-db files.prisma; B-CP-005 made the flag and marked the old ones). It is born priced with its
 * document (documents/model pricedDocument, B-CP-015), ticked at upload ("This file shows prices"), or marked later by anyone
 * who reaches its record; only someone who sees prices takes the mark off. Copies and new versions carry it.
 *
 * Who opens one: someone who SEES PRICES — the session's price grain, capped by its audience (auth/grains heldGrains): an office
 * person whose role sees prices (the Owner and the people he names), a portal or link session through its own capped grain (the
 * brand's Buyer, Finance and Admin; a quote link opens its own quote), the system for its own work; never the floor. For
 * everyone else the file is not found by id (404, as a wrong id: the file, its download, preview, versions, history and every
 * change by id), a record's list shows it LOCKED (`locked: PRICED`, counted, no name, no checksum: "Priced document — you
 * cannot open it"), and every attach or link path refuses its id — modelled on the measurement-sheet lock (./measurements.ts)
 * and the shipment pack's priced parts (shipping/shipment-pack/rules mayHave).
 *
 * Making or mailing a priced document is for someone who sees prices too (Owner pick O1, "Sales cannot send priced PDFs"):
 * `pricedDocumentHeld` is the 403 in words, never a hint of the amount.
 */

/** The lock a record's list shows on a priced file the reader may not open. */
export const PRICED_LOCK = 'PRICED' as const
export type PricedLock = typeof PRICED_LOCK

/** The caller sees prices: the price grain of its session, capped by its audience (the floor never; the system always). */
export const seesPrices = (actor: Actor | null | undefined): boolean => heldGrains(actor).has('price')

/** A file the caller may open as far as prices go (the shipment pack's `mayHave`): it sees prices, or the file shows none. */
export const mayOpenPriced = (file: { readonly priced?: boolean | null }, sees: boolean): boolean => sees || file.priced !== true

/** What the page of a record asks of a person before it shows its money: its files say the same money, so they ask the same. */
export interface MoneyPaper {
  /** The right of the page (left out: whoever reads the record). */
  readonly right?: Permission
  readonly grains: readonly Grain[]
  /** Only its files of these kinds: another one is what a person added, without a figure. */
  readonly kinds?: readonly string[]
}

/**
 * The records whose files are money by their nature, marked or not, in ONE place: a cost is no price, and a file from before the mark has none.
 * A new record that keeps such files gets its line here.
 */
export const MONEY_PAPERS: Readonly<Record<string, MoneyPaper>> = Object.freeze({
  /** What is handed over to the accountant (its own page asks each package's, and says so: `askedByPage`). */
  AccountingExport: { right: 'accounting.view', grains: ['price', 'cost'] },
  BankStatement: { right: 'payments.bank.view', grains: ['price'] },
  CostSheet: { right: 'costing.view', grains: ['cost'] },
  Payment: { right: 'payments.view', grains: ['price'] },
  PaymentProposal: { right: 'payables.view', grains: ['cost'] },
  /** The order as it went to the supplier prints what we pay; a drawing somebody added does not. */
  PurchaseOrder: { grains: ['cost'], kinds: ['FISCAL_ARCHIVE'] },
  /** A collection sent to the bank. */
  RibaBatch: { right: 'receivables.view', grains: ['price'] },
  SdiInboxItem: { right: 'payables.view', grains: ['cost'] },
  /** The valued list of a year's end; a count sheet is printed and kept nowhere. */
  StockCount: { right: 'inventory.counts.view', grains: ['cost'] },
  SupplierInvoice: { right: 'payables.view', grains: ['cost'] },
  SupplierInvoiceFile: { right: 'payables.view', grains: ['cost'] },
})

const moneyPaperOf = (file: { readonly recordType: string; readonly kind: string }): MoneyPaper | null => {
  const paper = Object.hasOwn(MONEY_PAPERS, file.recordType) ? MONEY_PAPERS[file.recordType]! : null
  return paper === null || (paper.kinds && !paper.kinds.includes(file.kind)) ? null : paper
}

/** The file is money by its record: it stays there (a copy on another record would ask what THAT page asks, and no longer what this one does). */
export const isMoneyPaper = (file: { readonly recordType: string; readonly kind: string }): boolean => moneyPaperOf(file) !== null

/** Why it is not carried to another record. */
export const MONEY_PAPER_STAYS = Object.freeze({ it: 'Questo documento parla di soldi: resta sul suo record.', en: 'This paper speaks of money: it stays at its own record.' })

/**
 * Whether a person of the office opens this file as far as its record's money goes (MONEY_PAPERS). Outside the office a file is shared by name with
 * its customer or supplier, and the mark decides (mayOpenPriced). Who put a file there themselves keeps it.
 */
export function opensMoneyPaper(actor: Actor, file: { readonly recordType: string; readonly kind: string; readonly companyId: string | null; readonly createdById?: string | null | undefined }): boolean {
  const paper = moneyPaperOf(file)
  if (actor.audience !== 'office' || paper === null) return true
  if (file.createdById && file.createdById === actor.userId) return true
  const held = heldGrains(actor)
  return paper.grains.every((grain) => held.has(grain)) && (paper.right === undefined || can(actor, paper.right, { companyId: file.companyId }))
}

/** The words, it + en (the web's catalogue words: record-files.json `priced.*`, orders.json `pricedPdf.*`). */
export const PRICED_WORDS = Object.freeze({
  /** A locked file in a list or on a message. */
  locked: { it: 'Documento con prezzi — non puoi aprirlo', en: 'Priced document — you cannot open it' },
  /** The upload's tick, and what it does. */
  tick: { it: 'Questo file mostra dei prezzi', en: 'This file shows prices' },
  tickHint: { it: 'Poi lo aprono solo le persone che vedono i prezzi.', en: 'Then only people who see prices open it.' },
  /** Taking the mark off opens the file to everyone who reaches its record. */
  unmark: { it: 'Solo chi vede i prezzi toglie a un file il segno «mostra dei prezzi».', en: 'Only people who see prices take the "shows prices" mark off a file.' },
  /** A priced file never goes to a floor. */
  floor: { it: 'Un documento con prezzi non si condivide mai con un reparto: il reparto non vede prezzi.', en: 'A priced document is never shared with a floor: the floor sees no prices.' },
  /** A share link of a priced file. */
  byLink: { it: 'Un documento con prezzi va con un link solo da chi vede i prezzi.', en: 'A priced document goes by link only from someone who sees prices.' },
  /** Making, mailing or opening a priced document (orders.json pricedPdf.held is the mailing's). */
  make: { it: 'Mostra dei prezzi: lo prepara chi vede i prezzi.', en: 'It shows prices: it is made by someone who sees prices.' },
  send: { it: 'Mostra dei prezzi: lo invia chi vede i prezzi.', en: 'It shows prices: it is sent by someone who sees prices.' },
  open: { it: 'Mostra dei prezzi: lo apre chi vede i prezzi.', en: 'It shows prices: it is opened by someone who sees prices.' },
})

/** The refusal codes (issue `refusal/<CODE>`). */
export const PRICED_REFUSALS = Object.freeze({ HELD: 'PRICED_DOCUMENT', UNMARK: 'PRICED_UNMARK', LINK: 'PRICED_BY_LINK' })

/** Why a priced file cannot be shared this way, in the office's words (null: it can). Never with a floor. */
export function pricedFileProblem(file: { readonly priced?: boolean | null; readonly visibility: readonly string[] }): string | null {
  return file.priced === true && file.visibility.includes('FLOOR') ? said(PRICED_WORDS.floor.en, PRICED_WORDS.floor.it) : null
}

/** 403 in words: a priced document is made, mailed or opened only by someone who sees prices (nothing is made, mailed or audited). */
export function pricedDocumentHeld(what: 'make' | 'send' | 'open'): DomainError {
  const words = said(PRICED_WORDS[what].en, PRICED_WORDS[what].it)
  return new DomainError('forbidden', words, [{ path: `refusal/${PRICED_REFUSALS.HELD}`, message: words }])
}

/** 403 in words: only someone who sees prices takes the mark off. */
export function pricedUnmarkHeld(): DomainError {
  const words = said(PRICED_WORDS.unmark.en, PRICED_WORDS.unmark.it)
  return new DomainError('forbidden', words, [{ path: `refusal/${PRICED_REFUSALS.UNMARK}`, message: words }])
}
