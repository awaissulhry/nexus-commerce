import { ISSUE_WARNING_CODES } from '@nexus/factory-domain/invoicing/checks'
import { onePerCustomer } from '@nexus/factory-domain/invoicing/presses/rules'
import { HOLDS_WITH_REASON } from '@nexus/factory-domain/receivables/reminders'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { checkOf, DEPOSIT_FIRST, type FinanceAbilities, type Phrase } from '../../_shared/model'
import type { Reminder } from '../../receivables/api'
import type { Asked, DraftRow, Found, Goods, GoodsRow, LateRow, Look, MailState, NotSentRow, PaperFrame, Press, PressProblem, RefusedRow, SaidRow, Work } from './api'
import type { OrderVat } from '../../../_shared/vat-check/api'

/**
 * The page Invoices, pure: its four lists, what is picked, what the side shows, what a press answers. Everything a person sees is a key of
 * the catalogue `finance-desk`.
 */
export const DESK_TABS = ['todo', 'unpaid', 'paid', 'all'] as const
export type DeskTab = (typeof DESK_TABS)[number]
/** What each list of invoices asks of the money, for the list of all invoices. */
export const PAYMENT_OF: Readonly<Record<Exclude<DeskTab, 'todo'>, readonly string[] | null>> = { unpaid: ['UNPAID', 'PART_PAID', 'OVERDUE'], paid: ['PAID'], all: null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Params = { get(name: string): string | null } | null
/** The words an old link holds that belong to the list of all invoices. */
const OF_ALL = ['f', 'status', 'docType', 'return'] as const
export interface DeskAddress {
  /** Null: nobody said; the page opens with what waits, or with who has not paid. */
  readonly tab: DeskTab | null
  readonly byCustomer: boolean
  /** The row the side shows. */
  readonly pick: string | null
  /** Goods to start with (Orders' "Invoice shipped goods for N"). */
  readonly ddts: readonly string[]
  readonly q: string
}
export function deskAddressOf(params: Params): DeskAddress {
  const asked = params?.get('tab') ?? null
  const tab = (DESK_TABS as readonly string[]).includes(asked ?? '') ? (asked as DeskTab) : OF_ALL.some((name) => params?.get(name)) ? 'all' : params?.get('ddts') || params?.get('new') === '1' ? 'todo' : null
  return { tab, byCustomer: params?.get('by') === 'customer', pick: params?.get('pick') ?? null, ddts: [...new Set((params?.get('ddts') ?? '').split(',').map((part) => part.trim().toLowerCase()).filter((part) => UUID.test(part)))].slice(0, 100), q: params?.get('q')?.trim() ?? '' }
}

// ── what waits ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** An invoice that has its number and whose mail did not go. */
export const unsent = (press: Press): boolean => press.kind === 'INVOICE_SEND' && press.status === 'DONE' && press.mail.state === 'NOT_SENT'
export const underWay = (press: Press): boolean => press.status === 'WAITING' || press.status === 'ACTED'
export const refusedPress = (presses: readonly Press[], recordId: string): Press | null => presses.find((press) => press.recordId === recordId && press.status === 'REFUSED') ?? null

export type Row =
  | { readonly kind: 'press'; readonly key: string; readonly row: Press }
  | { readonly kind: 'unsent'; readonly key: string; readonly row: Press }
  | { readonly kind: 'goods'; readonly key: string; readonly row: GoodsRow }
  | { readonly kind: 'vat'; readonly key: string; readonly row: OrderVat }
  | { readonly kind: 'refused'; readonly key: string; readonly row: RefusedRow }
  | { readonly kind: 'notSent'; readonly key: string; readonly row: NotSentRow }
  | { readonly kind: 'said'; readonly key: string; readonly row: SaidRow }
  | { readonly kind: 'late'; readonly key: string; readonly row: LateRow }
  | { readonly kind: 'draft'; readonly key: string; readonly row: DraftRow }
export type RowKind = Row['kind']
export interface Group {
  readonly kind: RowKind
  readonly count: number
  readonly rows: readonly Row[]
}

/** The groups of To do, in the order a morning asks for them; an empty one is not there. */
export function groupsOf(work: Work | null, presses: readonly Press[]): Group[] {
  const away = presses.filter(underWay)
  const notSent = presses.filter(unsent)
  const groups: Group[] = [
    { kind: 'press', count: away.length, rows: away.map((row) => ({ kind: 'press', key: `press|${row.id}`, row })) },
    { kind: 'unsent', count: notSent.length, rows: notSent.map((row) => ({ kind: 'unsent', key: `unsent|${row.id}`, row })) },
    ...(work?.goods ? [{ kind: 'goods' as const, count: work.goods.count, rows: work.goods.rows.map((row) => ({ kind: 'goods' as const, key: row.key, row })) }] : []),
    ...(work?.vat ? [{ kind: 'vat' as const, count: work.vat.count, rows: work.vat.rows.map((row) => ({ kind: 'vat' as const, key: `vat|${row.order.id}`, row })) }] : []),
    ...(work?.refused ? [{ kind: 'refused' as const, count: work.refused.count, rows: work.refused.rows.map((row) => ({ kind: 'refused' as const, key: `refused|${row.id}`, row })) }] : []),
    ...(work?.notSent ? [{ kind: 'notSent' as const, count: work.notSent.count, rows: work.notSent.rows.map((row) => ({ kind: 'notSent' as const, key: `notSent|${row.id}`, row })) }] : []),
    ...(work?.said ? [{ kind: 'said' as const, count: work.said.count, rows: work.said.rows.map((row) => ({ kind: 'said' as const, key: `said|${row.id}`, row })) }] : []),
    ...(work?.late ? [{ kind: 'late' as const, count: work.late.count, rows: work.late.rows.map((row) => ({ kind: 'late' as const, key: `late|${row.id}`, row })) }] : []),
    ...(work?.drafts ? [{ kind: 'draft' as const, count: work.drafts.count, rows: work.drafts.rows.map((row) => ({ kind: 'draft' as const, key: `draft|${row.id}`, row })) }] : []),
  ]
  return groups.filter((group) => group.count > 0)
}
/** What waits for a person: a press that is on its way waits for nobody. */
export const waitingCount = (groups: readonly Group[]): number => groups.filter((group) => group.kind !== 'press').reduce((sum, group) => sum + group.count, 0)
export const rowOf = (groups: readonly Group[], key: string | null): Row | null => (key ? (groups.flatMap((group) => group.rows).find((row) => row.key === key) ?? null) : null)

/** The tab the page shows: the one asked for; else what waits, and who has not paid when nothing waits. */
export const tabShown = (address: DeskAddress, work: Work | null, groups: readonly Group[]): DeskTab => address.tab ?? (work !== null && groups.length === 0 ? 'unpaid' : 'todo')

// ── picking several ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A row that can be ticked: goods with their price, and a late one whose reminder is a mail that is ready. */
export function mayTick(row: Row, can: Pick<FinanceAbilities, 'issueInvoices' | 'manageInvoices'> & { readonly remind: boolean }): boolean {
  if (row.kind === 'goods') return can.issueInvoices && can.manageInvoices && !row.row.noPrice
  if (row.kind === 'late') return can.remind && row.row.reminder?.action === 'EMAIL' && row.row.reminder.status === 'PREPARED'
  return false
}
export const goodsOf = (row: GoodsRow): Goods => (row.ddtId ? { ddtIds: [row.ddtId] } : { shipmentId: row.shipmentId!, ...(row.salesOrderId ? { salesOrderId: row.salesOrderId } : {}) })
/** The invoices the ticked goods become, and the reminders the ticked late ones are (one reminder may name several invoices). */
export function picksOf(rows: readonly Row[]): { readonly invoices: (Goods & { readonly seen?: { readonly goods: number } })[]; readonly reminders: { id: string; version: number }[] } {
  const goods = rows.flatMap((row) => (row.kind === 'goods' ? [{ companyId: row.row.companyId, partyId: row.row.party.id, currency: row.row.currency, ddtId: row.row.ddtId, shipmentId: row.row.shipmentId, salesOrderId: row.row.salesOrderId, leftOn: row.row.leftOn, terms: row.row.terms }] : []))
  const reminders = new Map(rows.flatMap((row) => (row.kind === 'late' && row.row.reminder ? [[row.row.reminder.id, { id: row.row.reminder.id, version: row.row.reminder.version }] as const] : [])))
  // What the picked rows showed goes with the press: a sum that changed since then is looked at again.
  const seenOf = (ask: Goods): { readonly goods: number } | undefined => {
    const own = rows.flatMap((row) => (row.kind === 'goods' && (row.row.ddtId ? ask.ddtIds?.includes(row.row.ddtId) : ask.shipmentId === row.row.shipmentId && (ask.salesOrderId ?? null) === row.row.salesOrderId) ? [row.row.amount] : []))
    return own.some((amount) => amount === undefined) ? undefined : { goods: own.reduce<number>((sum, amount) => sum + amount!, 0) }
  }
  const invoices = onePerCustomer(goods).map((ask) => {
    const seen = seenOf(ask)
    return seen ? { ...ask, seen } : ask
  })
  return { invoices, reminders: [...reminders.values()] }
}

// ── the side: the paper before it goes ───────────────────────────────────────────────────────────────────────────────

export interface Before {
  /** Mail to a person of the customer; null while there is none to write to. */
  readonly contactId: string | null
  readonly mail: boolean
  /** Null: nobody touched it, and it follows the company's link as it is now. */
  readonly taxOffice: boolean | null
  readonly message: string
}
/** How the ticks stand first: the mail when it can go, the tax office only when the company is linked to it. */
export const beforeOf = (look: Look): Before => ({ contactId: look.mail.contacts[0]?.id ?? null, mail: look.mail.contacts.length > 0 && look.mail.problem !== 'NO_RIGHT', taxOffice: null, message: '' })

/** The tick of the tax office: a person's own word, else the link's. */
export const goesToTaxOffice = (look: Pick<Look, 'taxOffice'>, before: Pick<Before, 'taxOffice'>): boolean => before.taxOffice ?? (look.taxOffice === 'linked' || look.taxOffice === 'practice')
/** A link that is there and does not work now: the press asks "switch it on, or to the customer only". */
export const linkStopped = (look: Pick<Look, 'taxOffice'>): 'paused' | 'several' | null => (look.taxOffice === 'paused' || look.taxOffice === 'several' ? look.taxOffice : null)
/** What the press says of the tax office: a person's word, else nothing, and the server looks at the invoice's own company. */
export const saidOfTaxOffice = (before: Pick<Before, 'taxOffice'>): { readonly taxOffice?: boolean } => (before.taxOffice === null ? {} : { taxOffice: before.taxOffice })
const LINK_STOPS: readonly string[] = ['LINK_PAUSED', 'LINK_SEVERAL']
export const heldByLink = (problems: readonly PressProblem[]): boolean => problems.some((problem) => LINK_STOPS.includes(problem.code))

/** A warning asks for a reason at the press; everything else stops the invoice until it is repaired. */
export const isStop = (problem: { readonly code: string }): boolean => !ISSUE_WARNING_CODES.includes(problem.code)
/** What the side says before the press: every stop, and what would leave the customer without a way to pay. */
export const saidBefore = (problems: readonly PressProblem[]): PressProblem[] => problems.filter((problem) => isStop(problem) || ['BANK_MISSING', 'GOODS_START', 'NO_TAX_NUMBER'].includes(problem.code))

/** An invoice of a company outside Italy (no tax office) with no day to pay by: said before the press, it stops nobody. */
export const termsMissing = (look: Pick<Look, 'taxOffice' | 'dueDate' | 'docType'>): boolean => look.taxOffice === null && look.dueDate === null && look.docType !== 'TD04'

/** An invoice that does not say where to pay: said before the press, it stops nobody (a company outside Italy is asked for a reason instead). */
export const accountMissing = (look: Pick<Look, 'noAccount' | 'problems'>): boolean => look.noAccount === true && !look.problems.some((problem) => problem.code === 'BANK_MISSING')

/** The place that repairs a problem, and the word of its link; null: not this person's to open. */
export function fixLink(fix: ReturnType<typeof checkOf>['fix'], to: { readonly prefix: string; readonly partyId: string; readonly companyId: string; readonly draft: string | null; readonly can: Pick<FinanceAbilities, 'viewParties' | 'manageCompanies'> }): { readonly href: string; readonly key: string } | null {
  if (fix === 'party') return to.can.viewParties ? { href: `${to.prefix}/sales/customers/${to.partyId}?tab=terms`, key: 'fix.party' } : null
  if (fix === 'partyTax') return to.can.viewParties ? { href: `${to.prefix}/sales/customers/${to.partyId}?tab=terms&new=identity`, key: 'fix.partyTax' } : null
  // The card of the paper stands on the invoice's own page.
  if (fix === 'paper') return { href: `${to.draft ?? ''}#paper`, key: 'fix.paper' }
  if (fix === 'terms') return { href: `${to.prefix}/finance/settings?topic=terms`, key: 'fix.terms' }
  if (fix === 'bank') return { href: `${to.prefix}/finance/settings?topic=bank`, key: 'fix.bank' }
  if (fix === 'companyPage' && to.can.manageCompanies) return { href: `${to.prefix}/admin/companies/${to.companyId}`, key: 'fix.companyPage' }
  if (fix === 'company' || fix === 'companyPage' || fix === 'series') return { href: `${to.prefix}/finance/settings`, key: 'fix.company' }
  return to.draft ? { href: to.draft, key: 'fix.draft' } : null
}

/** A stop said at once, with the place that repairs it. */
export const stopWords = (problem: PressProblem): ReturnType<typeof checkOf> => checkOf(problem)

const MAIL_PROBLEMS = ['CAME_BACK', 'NO_MAILBOX', 'NO_CONTACT', 'NO_PRICES', 'BOUNCED', 'NO_PAPER', 'NO_RIGHT', 'REFUSED'] as const
export const mailProblemKey = (code: string | null): string => `mail.why.${code !== null && (MAIL_PROBLEMS as readonly string[]).includes(code) ? code : 'REFUSED'}`
const PRESS_PROBLEMS = ['LINK_PAUSED', 'LINK_SEVERAL', 'CHANGED', 'GONE', 'ALREADY', 'NO_RIGHT', 'PRESSED_ALREADY', 'SWITCHED_OFF', 'NO_CONTACT', 'NO_MAILBOX', 'PRICE_TO_FOLLOW', 'SOFT_LOCKED', 'NOT_PREPARED', 'FINAL', 'VERSION', 'NO_TIME', 'FAILED', 'DAY_CHANGED', 'NOT_READY', 'INTERNAL_ERROR', 'DATABASE_RULE', 'SEEN_CHANGED', 'NOTHING_LATE', 'SENT_TODAY', 'OPEN_AT_LEVEL', 'NOTHING_OPEN'] as const
/** What holds a reminder, as a press names it (HOLD_<REASON>): said in the words of the late invoice's side. */
const HOLD = 'HOLD_'
export const holdKey = (code: string): string => `late.why.${code.slice(HOLD.length)}`
/** What of a reminder's holds no reason passes: a stop is lifted, a changed sum is written again. */
export const hardHolds = (held: Reminder['held']): Reminder['held'] => held.filter((entry) => !HOLDS_WITH_REASON.includes(entry.code))
/** Why a press was refused, in this page's words, else in the words of the checks before an issue (catalogue `finance`). */
export function pressProblemOf(problem: PressProblem): { readonly from: 'finance-desk' | 'finance'; readonly key: string; readonly params?: { readonly account: string } } {
  const code = problem.path === 'body/version' || problem.path.endsWith('/version') ? 'VERSION' : problem.code
  if (code.startsWith(HOLD)) return { from: 'finance-desk', key: holdKey(code) }
  if ((DEPOSIT_FIRST as readonly string[]).includes(code)) return { from: 'finance', key: `problem.write.${code}` }
  return (PRESS_PROBLEMS as readonly string[]).includes(code) ? { from: 'finance-desk', key: `why.${code}` } : { from: 'finance', key: checkOf(problem).key, params: checkOf(problem).params }
}
export const UNDO_REFUSALS = ['ACTED', 'TAKEN_BACK', 'REFUSED'] as const

/** The warnings a person may pass with a reason ("Do it anyway"); null: one of them is a stop. */
export function warningsOf(problems: readonly PressProblem[]): OverrideWarning[] | null {
  if (problems.length === 0 || problems.some((problem) => !problem.path.startsWith('override/'))) return null
  return problems.map((problem) => ({ code: problem.path.slice('override/'.length), words: problem.message, ...(problem.said ? { said: problem.said } : {}) }))
}

/** What a press answered: what is on its way (its presses are taken back together), and the rows that could not go. */
export function answerOf(asked: Asked): { readonly going: Press[]; readonly refused: { readonly index: number; readonly problems: PressProblem[] }[] } {
  return { going: asked.results.flatMap((row) => (row.press ? [row.press] : [])), refused: asked.results.flatMap((row) => (row.press ? [] : [{ index: row.index, problems: row.problems.length > 0 ? row.problems : [{ code: 'OTHER', path: '', message: '' }] }])) }
}
/** What the message at the foot says after a press. */
export function saidOf(going: readonly Press[]): Phrase {
  const first = going[0]
  if (going.length !== 1 || !first) {
    if (first?.kind === 'REMINDER_SEND') return { key: 'done.reminders', params: { count: going.length } }
    // What is true of them all: how many of them the tax office gets.
    const there = going.filter((press) => press.taxOffice.state !== 'NOT_ASKED').length
    return { key: there === 0 ? 'done.invoicesCustomers' : there === going.length ? 'done.invoicesBoth' : 'done.invoicesSome', params: { count: going.length, there } }
  }
  if (first.kind === 'REMINDER_SEND') return { key: 'done.reminder', params: { customer: first.party.name } }
  const taxOffice = first.taxOffice.state !== 'NOT_ASKED'
  const mail = first.mail.state !== 'NOT_ASKED'
  return { key: mail && taxOffice ? 'done.invoiceBoth' : mail ? 'done.invoiceMail' : taxOffice ? 'done.invoiceTax' : 'done.invoiceOnly', params: { number: first.number ?? '—', customer: first.party.name } }
}

/** A read or a write that failed, by its first path (`mail/NO_MAILBOX`). */
export const failedAt = (error: unknown): string | null => (isApiError(error) && error.issues[0] ? issuePath(error.issues[0]) : null)

export interface PanelModel {
  readonly look: Look | null
  readonly frame: PaperFrame | null
  readonly problem: string | null
  /** The goods make no invoice yet: the fields that are missing, by name. */
  readonly missing?: readonly PressProblem[]
  readonly before: Before | null
}
export interface UnsentModel {
  readonly mail: MailState | null
  readonly link: string | null
}
export interface FoundModel {
  readonly q: string
  readonly found: Found | null
  readonly problem: string | null
}
