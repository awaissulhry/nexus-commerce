/**
 * Buying — the kind of a paper of an order, as pure functions. The kind decides who may open the file: the server closes every paper that can say
 * what we pay (`paperShowsWhatWePay`, services/buying/order-files.ts); a test holds the two lists together.
 */
export type PaperCode = 'OTHER' | 'LABEL' | 'ART' | 'QUOTE' | 'CONTRACT' | 'EMAIL'
export interface PaperKind { code: string; word: string }

/** The kinds a person can choose, all that the server takes: the open ones first. */
export const PAPER_KINDS: ReadonlyArray<PaperKind & { code: PaperCode }> = [
  { code: 'OTHER', word: 'Packing list or other paper' }, { code: 'LABEL', word: 'Labels' }, { code: 'ART', word: 'Picture or drawing' },
  { code: 'QUOTE', word: 'Quote or other prices' }, { code: 'CONTRACT', word: 'Contract' }, { code: 'EMAIL', word: 'Mail' },
]
/** Papers of the old page: they keep their name, nobody can choose them any more. */
const OLD_WORDS: Record<string, string> = { INVOICE: 'Invoice', PROFORMA: 'Proforma', PACKING_LIST: 'Packing list', PHOTO: 'Photo' }
const CLOSED = new Set(['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL'])

export const isClosedPaper = (kind: string | undefined) => CLOSED.has(kind ?? '')
export const paperWord = (kind: string | undefined) => PAPER_KINDS.find((k) => k.code === kind)?.word ?? OLD_WORDS[kind ?? ''] ?? 'Paper'
/** Beside the kind: short enough for one line on a phone, so nothing moves when another kind is chosen. */
export const whoOpens = (kind: string | undefined) => (isClosedPaper(kind) ? 'Only for people who see what we pay' : 'Everybody can open it')

/** Words in a file name. The kinds with prices come first: "invoice and packing list" stays closed. */
const NAMES: ReadonlyArray<[PaperCode, RegExp]> = [
  ['QUOTE', /\b(quot(e|ation)s?|offers?|prices?|price ?lists?|invoices?|pro ?forma|offert[ae]|preventiv[oi]|prezz[oi]|listin[oi]|fattur[ae]|angebote?|preise?|preis ?listen?|rechnung(en)?|devis|prix|factures?)\b/],
  ['CONTRACT', /\b(contracts?|agreements?|contratt[oi]|accord[oi]|vertrag|contrats?)\b/],
  ['OTHER', /\b(packing ?lists?|packing|pack ?listen?|delivery ?notes?|ddt|boll[ae]|lieferscheine?|bons? de livraison|colisage)\b/],
  ['LABEL', /\b(labels?|barcodes?|ean|fnsku|etichett[ae]|etikett(en)?|etiquettes?)\b/],
]
/** The first choice for a new file. Null: its name says nothing, and the server takes a PDF for a quote, as always. Who may not see what we pay has
 *  read their own paper already: a closed kind is never set for them. */
export function kindFromName(name: string, seesWhatWePay: boolean): PaperCode | null {
  const words = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z]+/g, ' ')
  const kind = NAMES.find(([, says]) => says.test(words))?.[0] ?? null
  return kind && !seesWhatWePay && isClosedPaper(kind) ? null : kind
}

/** The choice beside a file, in two groups that say who can open it. The kind of an old file stays in its group. */
export function paperGroups(now: string | undefined, seesWhatWePay: boolean): Array<{ label: string; kinds: PaperKind[] }> {
  const kinds: PaperKind[] = !now || PAPER_KINDS.some((k) => k.code === now) ? [...PAPER_KINDS] : [...PAPER_KINDS, { code: now, word: paperWord(now) }]
  const open = { label: whoOpens('OTHER'), kinds: kinds.filter((k) => !isClosedPaper(k.code)) }
  return seesWhatWePay ? [open, { label: whoOpens('QUOTE'), kinds: kinds.filter((k) => isClosedPaper(k.code)) }] : [open]
}
