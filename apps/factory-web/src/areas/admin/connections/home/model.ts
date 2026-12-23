import { looksLikeAppPassword, MAIL_REFUSALS, mailboxAddressOf, mailboxServerOf, type MailboxPort, type MailboxProblem, type MailboxService } from '@nexus/factory-domain/email/mailbox'
import { canLookForReturned } from '@nexus/factory-domain/email/returned'
import type { IntegrationAccount, IntegrationProvider } from '../api'
import type { MailboxState, NotGoneMail, Waited } from './api'

/**
 * The page Connections, its rules without React: one line for each thing the factory needs from outside, what does not work now, what
 * to do until then, and the one button that repairs it. A state is only said when it is there: the tax office and the carriers have no
 * connection the app can make, so their line says how it is done meanwhile.
 */

export const NS = 'connections-home'

/**
 * Doors that name a part of the page by its anchor. `#mail` ("Your mail address", "Mail is not connected") is this page, where the mailbox is
 * connected in plain words. The capture address stands on the technician's page only; a door that means a mail DOMAIN and its records says
 * `?view=technician#mail` itself (TECHNICIAN_MAIL).
 */
export const opensTechnician = (view: View, hash: string): boolean => view === 'connections' && hash === '#capture'
/** The records of a mail domain (SPF, DKIM), for who looks after the web address. */
export const TECHNICIAN_MAIL = '/admin/connections?view=technician#mail'

/** The tabs, in the address (`?view=`). TECHNICIAN is the page of before: every service with its mode, calls, region and history. */
export const VIEWS = ['connections', 'not-sent', 'blocked', 'technician'] as const
export type View = (typeof VIEWS)[number]
export const viewOf = (value: string | null | undefined): View => VIEWS.find((view) => view === value) ?? 'connections'

/** The services nobody sets: the app looks after them. */
export const OWN_SERVICES: readonly IntegrationProvider[] = ['R2', 'ECB', 'VIES']

export type LineTone = 'success' | 'warning' | 'danger' | 'neutral'
export type LineAct = 'connect' | 'reconnect' | 'goOn' | 'pause' | 'howTax' | 'howCarrier' | 'look'

export interface Line {
  readonly id: string
  readonly kind: 'mail' | 'tax' | 'carrier' | 'own'
  /** Whose it is: company names (null: every company). */
  readonly companies: string | null
  readonly tone: LineTone
  /** Keys under `line.<kind>`: the state's word, what does not work, what to do until then (null: a dash). */
  readonly state: string
  readonly what: string
  readonly until: string | null
  readonly act: LineAct | null
  /** What stands in the words. */
  readonly count?: number
  readonly at?: string | null
  readonly problem?: MailboxProblem | null
  readonly names?: readonly IntegrationProvider[]
  readonly address?: string
}

export interface CompanyRow {
  readonly id: string
  readonly name: string
  readonly country: string | null
}

export function mailLine(state: MailboxState): Line {
  const base = { id: 'mail', kind: 'mail', companies: null } as const
  const { mailbox, queue } = state
  const waiting = queue?.waiting ?? null
  if (state.status === 'NOT_CONNECTED' || !mailbox) {
    return state.otherSender
      ? { ...base, tone: 'success', state: 'worksDomain', what: 'nothingDomain', until: null, act: 'connect' }
      : { ...base, tone: 'danger', state: 'notConnected', what: 'none', until: 'copy', act: 'connect' }
  }
  if (state.status === 'STOPPED') return { ...base, tone: 'danger', state: 'stopped', what: 'stopped', until: 'reconnect', act: 'reconnect', problem: mailbox.problem?.code ?? null, count: waiting?.count ?? 0 }
  if (state.status === 'PAUSED') return { ...base, tone: 'warning', state: 'paused', what: waiting ? 'paused' : 'pausedNone', until: 'goOn', act: 'goOn', count: waiting?.count ?? 0 }
  if (state.status === 'RESTS') return { ...base, tone: 'warning', state: 'rests', what: waiting ? 'rests' : 'restsNone', until: 'byItself', act: 'pause', count: waiting?.count ?? 0, at: waiting?.nextAt ?? null }
  if (state.status === 'NO_ANSWER') return { ...base, tone: 'danger', state: 'silent', what: waiting ? 'silent' : 'silentNone', until: 'triesAgain', act: 'reconnect', count: waiting?.count ?? 0 }
  // It lets the app in and takes no mail.
  if (mailbox.problem?.code === 'MAIL_REFUSED') return { ...base, tone: 'danger', state: 'refuses', what: 'refuses', until: 'lookThere', act: 'pause' }
  // Works, and some wait: the day is full, or nobody answered a moment ago.
  if (waiting) return { ...base, tone: 'warning', state: 'works', what: waiting.for === 'DAILY_LIMIT' ? 'waits' : 'waitsSoon', until: 'byItself', act: 'pause', count: waiting.count, at: waiting.nextAt }
  return { ...base, tone: 'success', state: 'works', what: mailbox.lastSentAt ? 'nothingLast' : 'nothing', until: null, act: 'pause', at: mailbox.lastSentAt, address: mailbox.address }
}

/**
 * The papers' part of the day is nearly full (four fifths of it): what the limit would be after one press, or null (not full, nobody may, or
 * it is the most the mail service lets go). Said before anything waits, so nobody learns it from a customer.
 */
export function nearlyFull(state: MailboxState): number | null {
  const { queue } = state
  if (!queue || !state.canManage || state.status !== 'WORKS' || queue.waiting?.for === 'DAILY_LIMIT' || queue.papers < queue.keptFrom * 0.8 || queue.dailyLimit >= queue.dailyMost) return null
  return Math.min(queue.dailyMost, queue.dailyLimit * 2)
}

/** A company's connection that really works: LIVE and on. A test account sends nothing outside, so it is not one. */
const works = (accounts: readonly IntegrationAccount[], provider: IntegrationProvider, companyId: string) =>
  accounts.some((account) => account.provider === provider && account.mode === 'LIVE' && account.status === 'ACTIVE' && (account.companyId === companyId || account.companyId === null))

function companyLines(kind: 'tax' | 'carrier', provider: IntegrationProvider, companies: readonly CompanyRow[], accounts: readonly IntegrationAccount[]): Line[] {
  const mine = kind === 'tax' ? companies.filter((company) => company.country === null || company.country === 'IT') : companies
  const on = mine.filter((company) => works(accounts, provider, company.id))
  const off = mine.filter((company) => !works(accounts, provider, company.id))
  const names = (rows: readonly CompanyRow[]) => rows.map((company) => company.name).join(', ')
  return [
    ...(on.length > 0 ? [{ id: `${kind}-on`, kind, companies: names(on), tone: 'success', state: 'works', what: 'nothing', until: null, act: 'look' } satisfies Line] : []),
    ...(off.length > 0 ? [{ id: `${kind}-off`, kind, companies: names(off), tone: kind === 'tax' ? 'warning' : 'neutral', state: 'notConnected', what: 'off', until: 'byHand', act: kind === 'tax' ? 'howTax' : 'howCarrier' } satisfies Line] : []),
  ]
}

function ownLine(accounts: readonly IntegrationAccount[]): Line | null {
  const mine = accounts.filter((account) => OWN_SERVICES.includes(account.provider) && account.status !== 'DISABLED')
  if (mine.length === 0) return null
  const names = OWN_SERVICES.filter((provider) => mine.some((account) => account.provider === provider))
  const broken = mine.filter((account) => account.status === 'PAUSED' || (account.lastErrorAt !== null && (account.lastOkAt === null || account.lastErrorAt > account.lastOkAt)))
  const lost = OWN_SERVICES.filter((provider) => broken.some((account) => account.provider === provider))
  return lost.length > 0
    ? { id: 'own', kind: 'own', companies: null, tone: 'warning', state: 'broken', what: 'broken', until: 'look', act: 'look', names: lost, count: lost.length }
    : { id: 'own', kind: 'own', companies: null, tone: 'success', state: 'work', what: 'nothing', until: null, act: 'look', names, count: names.length }
}

export function linesOf(state: MailboxState | null, accounts: readonly IntegrationAccount[], companies: readonly CompanyRow[]): Line[] {
  const own = ownLine(accounts)
  return [...(state ? [mailLine(state)] : []), ...companyLines('tax', 'SDI', companies, accounts), ...companyLines('carrier', 'SENDCLOUD', companies, accounts), ...(own ? [own] : [])]
}

/** Which connections "Check all now" can look at without doing anything outside (the API holds the others: no harmless call). */
export const checkable = (accounts: readonly IntegrationAccount[]): IntegrationAccount[] => accounts.filter((account) => account.status === 'ACTIVE' && (account.mode === 'FAKE' || account.provider === 'ECB' || account.provider === 'MAILBOX'))

// ---- "Connect your mailbox" -----------------------------------------------------------------------------------------------------------

export interface MailboxDraft {
  readonly service: MailboxService
  readonly address: string
  readonly password: string
  readonly host: string
  readonly port: MailboxPort
  /** "Look for mails that came back" (asked only where the app can). */
  readonly returned: boolean
}
export const EMPTY_DRAFT: MailboxDraft = { service: 'GMAIL', address: '', password: '', host: '', port: 465, returned: false }

/** Can the app look for mails that came back there? (The practice mailbox always.) */
export const canAskReturned = (draft: Pick<MailboxDraft, 'service'>, mode: MailboxState['mode']): boolean => mode === 'FAKE' || canLookForReturned(draft.service)

export type DraftProblems = Partial<Record<'address' | 'password' | 'host', string>>

/** Is a whole address typed that is not the one connected now? */
export const otherAddress = (draft: Pick<MailboxDraft, 'address'>, connected: string | null): boolean => connected !== null && mailboxAddressOf(draft.address) !== null && mailboxAddressOf(draft.address) !== connected.toLowerCase()

/** What is missing, as keys under `connect.wrong`. */
export function draftProblems(draft: MailboxDraft): DraftProblems {
  return {
    ...(mailboxAddressOf(draft.address) ? {} : { address: 'address' }),
    ...(draft.password.trim() === '' ? { password: 'password' } : {}),
    ...(draft.service === 'OTHER' && !mailboxServerOf('OTHER', draft) ? { host: 'host' } : {}),
  }
}

/** Beside the field, before the press: this does not look like Google's 16 letters. A hint, never a stop. */
export const passwordHint = (draft: MailboxDraft): 'length' | null => (draft.service === 'GMAIL' && draft.password.replace(/\s/g, '').length >= 6 && !looksLikeAppPassword(draft.password) ? 'length' : null)

// ---- what waited ------------------------------------------------------------------------------------------------------------------------

/** What can go: whoever has an address no mail goes to (blocked), or none, is shown and not counted. */
export const waitedNames = (waited: Waited | null): string[] => (waited ? [...waited.people.filter((person) => !person.blocked).map((person) => person.name), ...waited.papers.filter((paper) => paper.to !== null && !paper.blocked).map((paper) => paper.number)] : [])
export const waitedCount = (waited: Waited | null): number => waitedNames(waited).length
/** Ticked at first: the links. A paper may have been given by hand, so a person ticks it. */
export const tickedAtFirst = (waited: Waited): string[] => waited.people.filter((person) => !person.blocked).map((person) => person.invitationId)
/** "Vera Volta, Lars Apex, Sara Sales and 4 more" (`rest`: how many more). */
export function firstNames(names: readonly string[], most = 3): { readonly shown: string; readonly rest: number } {
  return { shown: names.slice(0, most).join(', '), rest: Math.max(0, names.length - most) }
}

// ---- the mails that did not go ----------------------------------------------------------------------------------------------------------

/** Why it came back, as a key under `why`: a wrong address that nobody blocked says so. */
export const backKey = (mail: { readonly back: string | null; readonly blocked: boolean }): string => `back.${mail.back === 'WRONG_ADDRESS' && !mail.blocked ? 'WRONG_NOT_BLOCKED' : mail.back}`

/** Why it did not reach anybody, as a key under `why`. */
export function whyKey(mail: Pick<NotGoneMail, 'status' | 'code' | 'waitingFor' | 'back' | 'blocked'>): string {
  if (mail.waitingFor) return `waits.${mail.waitingFor}`
  if (mail.status === 'COMPLAINED') return 'complained'
  if (mail.back) return backKey(mail)
  return mail.code ? `code.${mail.code}` : 'unknown'
}
/** A person must read first that it may arrive twice. */
export const mayArriveTwice = (mail: Pick<NotGoneMail, 'code'>): boolean => mail.code === 'NOT_SURE'

/** Whose words the page uses for the mail service ("Google says…"). */
export const serviceWord = (service: MailboxService): 'google' | 'microsoft' | 'other' => (service === 'GMAIL' ? 'google' : service === 'OUTLOOK' ? 'microsoft' : 'other')

/** The page's own words for what the app refused, by its code (`refusal/<CODE>`); null: a refusal this page does not know. */
export function refusalKey(paths: readonly string[]): string | null {
  const code = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length)
  return code !== undefined && code in MAIL_REFUSALS ? `refusal.${code}` : null
}
