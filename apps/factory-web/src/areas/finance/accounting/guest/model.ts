import { PARTNER_WORDS } from '@nexus/factory-domain/auth/partners/rules'
import { addDays, dayOf, endOfDay } from '../../../admin/users/partners/model'
import type { Accountant, Accountants, Firm } from './api'

/**
 * Accountant access on Finance › Close (B-W2b-201), the pure part: the people rows (every firm's accountants in one list),
 * what holds each act and why, the invite draft and its problems, the end of access as a day (the whole day, Europe/Rome:
 * the partners screens' rule), the refusals in words (by issue path).
 */

export const NS = 'portal-accountant'

export interface AccountantRow extends Accountant {
  firmId: string
  firmName: string
  everyCompany: boolean
}

/** Every firm's accountants, the live ones first (by name), those who left last. */
export function accountantRows(answer: Pick<Accountants, 'firms'>, showLeft: boolean): AccountantRow[] {
  const rows = answer.firms.flatMap((firm) => firm.people.map((person) => ({ ...person, firmId: firm.party.id, firmName: firm.party.name, everyCompany: firm.party.everyCompany })))
  return rows
    .filter((row) => showLeft || row.status !== 'DEACTIVATED')
    .sort((a, b) => Number(a.status === 'DEACTIVATED') - Number(b.status === 'DEACTIVATED') || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id))
}

export const STATUS_TONE: Readonly<Record<Accountant['status'], 'success' | 'info' | 'warning' | 'neutral'>> = { ACTIVE: 'success', INVITED: 'info', SUSPENDED: 'warning', DEACTIVATED: 'neutral' }

/** A row that cannot be chosen for "End access N": one whose access ended already. */
export const rowHeld = (row: AccountantRow): string | null => (row.status === 'DEACTIVATED' ? 'office.held.left' : null)

// ── F-CP-159 (customer page lane, the money wall; Owner O3, the API's B-CP-011) ────────────────────────────────────────────
/**
 * The accountant reads our invoices and registers, so it sees our prices: only the Owner gives the access or moves its end
 * later (the API answers 403 `roleKey/onlyOwnerGivesPrices` / `accessUntil/onlyOwnerGivesPrices`, "Only the Owner gives a
 * role that sees prices."). Bringing the end earlier and ending it now stay finance's.
 *
 * Who gives it: the API says so before the click (follow-up 13), `may.give` on GET /accounting/accountants — true only for a
 * live holder of the Owner role (the API's own rule, `onlyOwnerGivesPrices`), never guessed from the session's permissions.
 * Until the list is read nobody gives it; a refusal that still comes is said in the same words (`writeProblemKey`).
 */
export const OWNER_GIVES = 'moneyWall.ownerGives'
export const OWNER_LATER = 'moneyWall.ownerLater'

/** The reader gives the access and moves its end later (the API's `may.give`); false until the list is read. */
export const mayGive = (answer: Pick<Accountants, 'may'> | null): boolean => answer?.may.give ?? false

/** Why a new end of access is the Owner's (a key), or null: it falls later than the end the access has now. */
export function laterEndHeld(row: Pick<AccountantRow, 'accessUntil'>, until: string, give: boolean): string | null {
  if (give || !until || row.accessUntil === null) return null
  return Date.parse(endOfDay(until)) > Date.parse(row.accessUntil) ? OWNER_LATER : null
}

/** Why "Save the date" waits (a key), or null: a change on its way, no day, a past day, or a later end only the Owner gives. */
export function changeSaveHeld(change: { readonly row: Pick<AccountantRow, 'accessUntil'>; readonly until: string; readonly today: string; readonly busy: boolean }, give: boolean): string | null {
  if (change.busy) return 'office.held.busy'
  if (!change.until) return 'office.invite.problem.until'
  if (change.until < change.today) return 'office.invite.problem.past'
  return laterEndHeld(change.row, change.until, give)
}
// ── end F-CP-159 ──

/** Why "Give access" cannot act (a key), or null. */
export function inviteHeld(answer: { readonly firms: readonly Firm[]; readonly may: Accountants['may'] } | null): string | null {
  if (!answer) return 'office.held.reading'
  // F-CP-159: only the Owner gives the accountant access (it sees prices): the API's `may.give` (follow-up 13).
  if (!answer.may.give) return OWNER_GIVES
  if (!answer.may.manage) return 'office.held.noManage'
  return null
}

export const changeHeld = (row: AccountantRow, may: boolean): string | null => (!may ? 'office.held.noManage' : row.status === 'DEACTIVATED' ? 'office.held.left' : null)
/** "New link": for somebody who never came in; it gives the access anew, so it is the Owner's. */
export const againHeld = (row: AccountantRow, may: boolean, give: boolean): string | null => (!may ? 'office.held.noManage' : !give ? OWNER_GIVES : row.status !== 'INVITED' ? 'office.held.cameIn' : null)
export const endHeld = (row: AccountantRow, may: boolean): string | null => (!may ? 'office.held.noManage' : row.status === 'DEACTIVATED' ? 'office.held.left' : row.status === 'INVITED' && !row.invitationExpiresAt ? 'office.held.expired' : null)

// ── the invite ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The choice "another firm": it is named below. */
export const OTHER_FIRM = 'other'

export interface InviteDraft {
  /** A firm that is here, or OTHER_FIRM. */
  partyId: string
  /** Its name, when it is not in the list. */
  firmName: string
  displayName: string
  email: string
  locale: 'it' | 'en'
  /** The last day of access (YYYY-MM-DD, the site's day). */
  until: string
}

/** A fresh draft: the only firm chosen, three months of access. */
export function blankInvite(firms: readonly Firm[], today: string): InviteDraft {
  return { partyId: firms.length === 0 ? OTHER_FIRM : firms.length === 1 ? firms[0]!.party.id : '', firmName: '', displayName: '', email: '', locale: 'it', until: addDays(today, 92) }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What holds the invite, by field (keys). */
export function inviteProblems(draft: InviteDraft, today: string): Record<string, string> {
  const problems: Record<string, string> = {}
  if (!draft.partyId) problems.partyId = 'office.invite.problem.firm'
  else if (draft.partyId === OTHER_FIRM && draft.firmName.trim().length < 2) problems.firmName = 'office.invite.problem.firmName'
  if (draft.displayName.trim() === '') problems.displayName = 'office.invite.problem.name'
  if (!EMAIL.test(draft.email.trim())) problems.email = 'office.invite.problem.email'
  if (!draft.until) problems.until = 'office.invite.problem.until'
  else if (draft.until < today) problems.until = 'office.invite.problem.past'
  return problems
}

export const inviteBody = (companyId: string, draft: InviteDraft) => ({
  companyId,
  ...(draft.partyId === OTHER_FIRM ? { firmName: draft.firmName.trim() } : { partyId: draft.partyId }),
  email: draft.email.trim(),
  displayName: draft.displayName.trim(),
  locale: draft.locale,
  accessUntil: endOfDay(draft.until),
})

/** The day an end of access falls on (for the date field). */
export const untilDay = (accessUntil: string | null): string => (accessUntil ? dayOf(accessUntil) : '')
export { endOfDay, addDays, dayOf }

/** A refusal of the API in words (by issue path, else by kind). */
export function writeProblemKey(error: unknown): string {
  const issues = (error as { issues?: readonly { path?: unknown }[] } | null)?.issues ?? []
  const paths = issues.map((issue) => (typeof issue.path === 'string' ? issue.path : ''))
  // F-CP-159: the money wall's refusal (B-CP-011): giving access, or a later end, is the Owner's.
  if (paths.includes('roleKey/onlyOwnerGivesPrices')) return OWNER_GIVES
  if (paths.includes('accessUntil/onlyOwnerGivesPrices')) return OWNER_LATER
  if (paths.includes('partyId')) return 'office.problem.firm'
  // The firm chosen is our customer or our supplier too.
  if (paths.includes('kind') || paths.includes('roleKey')) return 'office.problem.notAlone'
  if (paths.includes('body/firmName')) return 'office.invite.problem.firmName'
  // Invited already, and the link still works: that is not somebody else's address.
  if (paths.includes('refusal/STILL_INVITED')) return 'office.problem.stillInvited'
  const says = (sentence: string) => issues.some((issue) => (issue as { message?: unknown }).message === sentence)
  if (says(PARTNER_WORDS.alreadyIn)) return 'office.problem.alreadyIn'
  if (says(PARTNER_WORDS.otherOrganisation) || says(PARTNER_WORDS.otherOrganisationEnded)) return 'office.problem.elsewhere'
  if (paths.includes('email')) return 'office.problem.email'
  if (paths.includes('accessUntil')) return 'office.problem.until'
  const kind = (error as { kind?: string } | null)?.kind
  if (kind === 'conflict') return 'office.problem.conflict'
  if (kind === 'forbidden') return 'office.problem.forbidden'
  if (kind === 'invalid') return 'office.problem.invalid'
  if (kind === 'unavailable') return 'office.problem.unavailable'
  return 'office.problem.generic'
}
