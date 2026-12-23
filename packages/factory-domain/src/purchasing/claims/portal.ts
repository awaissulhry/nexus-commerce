import type { Issue } from '../../core/errors'
import { can, type Actor, type Permission } from '../../core/permissions'
import type { BusinessDate } from '../../core/time'
import { PORTAL_PURCHASE_ORDERS_VIEW } from '../portal-orders/permissions'
import { PORTAL_SUPPLIER_DOCUMENTS_VIEW } from '../portal-profile/permissions'
import { CLAIM_LIMITS, type ClaimOutcome, type ClaimRemedy, type ClaimStatus } from './rules'

/**
 * A claim as the supplier has it in its portal, pure: which claims it sees, how one stands for it, and what it can answer.
 *
 *   sees      a claim we sent (SENT, ACCEPTED, REJECTED, CLOSED); a draft or a cancelled one does not exist for it
 *   answers   once, while it waits: yes with a credit note, yes with new goods and by when (whatever we asked for: it says what comes),
 *             or no, and then in words. We ask again after a no; the answer of before stands beside the question
 *   never     a price, the credit we expect, our own note, a customer, another supplier
 */
/**
 * Who opens a claim there: whoever reads our orders, and whoever keeps the papers we ask for (the supplier's Quality, whose work claims are;
 * a claim shows no price). Either is enough; the answer asks portal.approve beside it. No right of its own.
 */
export const PORTAL_CLAIM_READS: readonly Permission[] = Object.freeze([PORTAL_PURCHASE_ORDERS_VIEW, PORTAL_SUPPLIER_DOCUMENTS_VIEW])
export const readsPortalClaims = (actor: Actor, place: { readonly companyId: string; readonly partyId: string }): boolean => PORTAL_CLAIM_READS.some((permission) => can(actor, permission, place))

export const PORTAL_CLAIM_STATES = ['WAITS_YOU', 'YOU_SAID_YES', 'YOU_SAID_NO', 'CLOSED'] as const
export type PortalClaimState = (typeof PORTAL_CLAIM_STATES)[number]
const STATE_OF: Readonly<Partial<Record<ClaimStatus, PortalClaimState>>> = Object.freeze({ SENT: 'WAITS_YOU', ACCEPTED: 'YOU_SAID_YES', REJECTED: 'YOU_SAID_NO', CLOSED: 'CLOSED' })
/** Null: the supplier does not see it. */
export const portalClaimStateOf = (status: ClaimStatus): PortalClaimState | null => STATE_OF[status] ?? null
/** The states of a claim the supplier sees. */
export const PORTAL_CLAIM_STATUSES: readonly ClaimStatus[] = Object.freeze(Object.keys(STATE_OF) as ClaimStatus[])

export const PORTAL_CLAIM_SHOWS = ['waiting', 'open', 'all'] as const
export type PortalClaimShow = (typeof PORTAL_CLAIM_SHOWS)[number]
export const SHOW_STATUSES: Readonly<Record<PortalClaimShow, readonly ClaimStatus[]>> = Object.freeze({ waiting: ['SENT'], open: ['SENT', 'ACCEPTED', 'REJECTED'], all: PORTAL_CLAIM_STATUSES })

export const PORTAL_CLAIM_ANSWERS = ['CREDIT', 'REPLACEMENT', 'NO'] as const
export type PortalClaimAnswer = (typeof PORTAL_CLAIM_ANSWERS)[number]
/** At most so many files go with one answer. */
export const ANSWER_FILES = 10

/** What an answer makes of the claim: the outcome, and what comes (a no changes nothing of what we ask). */
export const outcomeOf = (answer: PortalClaimAnswer): { readonly outcome: ClaimOutcome; readonly remedy: ClaimRemedy | null } => (answer === 'NO' ? { outcome: 'REJECTED', remedy: null } : { outcome: 'ACCEPTED', remedy: answer })

/** What was said, read back from how the claim stands. */
export const saidOf = (outcome: string | null, remedy: string | null): PortalClaimAnswer | null => (outcome === 'REJECTED' ? 'NO' : outcome === 'ACCEPTED' ? (remedy === 'REPLACEMENT' ? 'REPLACEMENT' : 'CREDIT') : null)

type Language = 'it' | 'en'
/** Why an answer cannot be taken as it is, in the reader's language. New goods come by a day; no says why. */
export function portalAnswerProblems(input: { readonly answer: PortalClaimAnswer; readonly words?: string | null | undefined; readonly by?: BusinessDate | null | undefined }, today: BusinessDate, language: Language): Issue[] {
  const { answer, by } = input
  const said = input.words?.trim() ?? ''
  if (answer === 'REPLACEMENT' && !by) return [{ path: 'body/by', message: language === 'it' ? 'Diteci entro quando arriva la merce nuova.' : 'Say by when the new goods come.' }]
  if (answer === 'REPLACEMENT' && by! < today) return [{ path: 'body/by', message: language === 'it' ? 'Quel giorno è già passato.' : 'That day is over already.' }]
  if (answer === 'NO' && said === '') return [{ path: 'body/words', message: language === 'it' ? 'Diteci perché no: bastano poche parole.' : 'Say why not: a few words are enough.' }]
  if (said.length > CLAIM_LIMITS.answer) return [{ path: 'body/words', message: language === 'it' ? `Al massimo ${CLAIM_LIMITS.answer} caratteri.` : `At most ${CLAIM_LIMITS.answer} characters.` }]
  return []
}

/** Why a claim takes no answer now, in words; null: it waits for one. */
export function portalClaimHeld(status: ClaimStatus, language: Language): string | null {
  if (status === 'SENT') return null
  if (status === 'CLOSED') return language === 'it' ? 'Questo reclamo è chiuso.' : 'This claim is closed.'
  return language === 'it' ? 'A questo reclamo è già stato risposto. Se qualcosa cambia, scriveteci nei messaggi.' : 'This claim was answered already. If something changes, write to us in the messages.'
}
