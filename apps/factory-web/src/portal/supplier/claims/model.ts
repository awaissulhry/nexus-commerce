import { ANSWER_FILES, PORTAL_CLAIM_READS, PORTAL_CLAIM_SHOWS } from '@nexus/factory-domain/purchasing/claims/portal'
import { CLAIM_LIMITS } from '@nexus/factory-domain/purchasing/claims/rules'
import { isApiError } from '../../../lib/api/errors'
import type { AnswerBody, Claim, ClaimAnswer, ClaimCard, ClaimShow, ClaimState } from './api'

/** What the supplier's claim pages say and allow. Pure; the words are keys of `portal-claims`. */

export const NS = 'portal-claims'

export type Words = { readonly key: string; readonly params?: Readonly<Record<string, string | number>> }

/** Who reads our claims: who sees the orders with us, and who keeps the papers and the quality of them. */
export const readsClaims = (permissions: readonly string[]): boolean => PORTAL_CLAIM_READS.some((name) => permissions.includes(name))

export const claimsHref = (prefix: string, show?: ClaimShow): string => `${prefix}/orders/claims${show && show !== 'waiting' ? `?show=${show}` : ''}`
export const claimHref = (prefix: string, id: string): string => `${prefix}/orders/claims/${encodeURIComponent(id)}`

/** What the address asks for; nothing asked: what waits, and everything open when nothing does. */
export const showOf = (asked: string | null | undefined): ClaimShow | null => ((PORTAL_CLAIM_SHOWS as readonly string[]).includes(asked ?? '') ? (asked as ClaimShow) : null)

export const stateTone = (state: ClaimState): 'warning' | 'success' | 'neutral' => (state === 'WAITS_YOU' ? 'warning' : state === 'YOU_SAID_YES' ? 'success' : 'neutral')

/** The three answers, the one we ask for first, no last. */
export const answersFor = (asked: ClaimCard['asked']): readonly ClaimAnswer[] => (asked === 'CREDIT' ? ['CREDIT', 'REPLACEMENT', 'NO'] : ['REPLACEMENT', 'CREDIT', 'NO'])

/** A credit note needs nothing more; new goods need a day, and a no needs why: those two ask in a small window. */
export const asksMore = (answer: ClaimAnswer): boolean => answer !== 'CREDIT'

export interface Draft {
  readonly answer: Exclude<ClaimAnswer, 'CREDIT'>
  readonly by: string
  readonly words: string
}

export const WORDS_MAX = CLAIM_LIMITS.answer

/** What is still missing in the window, and where; null: it can go. `today`: the day now, YYYY-MM-DD. */
export function missingIn(draft: Draft, today: string): { readonly field: 'by' | 'words'; readonly key: string } | null {
  if (draft.answer === 'REPLACEMENT' && draft.by === '') return { field: 'by', key: 'window.missing.by' }
  if (draft.answer === 'REPLACEMENT' && draft.by < today) return { field: 'by', key: 'window.missing.past' }
  if (draft.answer === 'NO' && draft.words.trim() === '') return { field: 'words', key: 'window.missing.words' }
  return null
}

export const bodyOf = (version: number, answer: ClaimAnswer, draft: Draft | null, fileIds: readonly string[]): AnswerBody => ({
  version,
  answer,
  ...(draft && draft.words.trim() !== '' ? { words: draft.words.trim() } : {}),
  ...(draft && answer === 'REPLACEMENT' ? { by: draft.by } : {}),
  ...(fileIds.length > 0 ? { fileIds } : {}),
})

/** The one sentence that says where the claim stands. */
export function standsAt(claim: Pick<Claim, 'state' | 'answer' | 'askedAgain' | 'asked'>, day: (iso: string) => string): Words {
  const { answer } = claim
  if (claim.state === 'WAITS_YOU') return { key: claim.askedAgain ? 'stands.again' : `stands.waits.${claim.asked}` }
  if (claim.state === 'CLOSED') return { key: 'stands.closed' }
  if (claim.state === 'YOU_SAID_NO') return { key: 'stands.no' }
  if (answer?.said === 'REPLACEMENT') return answer.by ? { key: 'stands.newGoodsBy', params: { day: day(answer.by) } } : { key: 'stands.newGoods' }
  return { key: 'stands.credit' }
}

/** What the message with Undo says while the answer has not gone yet. */
export const goesSoon = (body: AnswerBody, day: (iso: string) => string): Words => (body.answer === 'REPLACEMENT' && body.by ? { key: 'soon.REPLACEMENT', params: { day: day(body.by) } } : { key: `soon.${body.answer}` })

/** Why an answer did not go: `again` says the same press is safe once more. */
export function refusalOf(error: unknown): { readonly key: string; readonly again: boolean } {
  if (!isApiError(error)) return { key: 'problem.lost', again: true }
  if (error.kind === 'conflict') return { key: 'problem.answered', again: false }
  if (error.kind === 'not_found') return { key: 'problem.gone', again: false }
  if (error.kind === 'signed_out') return { key: 'problem.signedOut', again: true }
  if (error.kind === 'forbidden') return { key: 'problem.mayNot', again: false }
  if (error.kind === 'invalid') return { key: 'problem.words', again: false }
  return { key: 'problem.lost', again: true }
}

const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic']
export const FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic'
export const FILE_MAX = 15 * 1_048_576
export const FILES_MAX = ANSWER_FILES

/** Why a chosen file cannot go, or null. */
export function fileProblem(file: { readonly type: string; readonly size: number }): string | null {
  if (!TYPES.includes(file.type === 'image/jpg' ? 'image/jpeg' : file.type)) return 'files.problem.type'
  if (file.size === 0) return 'files.problem.empty'
  return file.size > FILE_MAX ? 'files.problem.size' : null
}

export const isPicture = (file: { readonly contentType: string }): boolean => /^image\/(jpeg|png|webp|gif)$/.test(file.contentType)

/** A paper opens in a page of its own, as the files of a conversation do. */
export const fileHref = (id: string): string => `/api/files/${encodeURIComponent(id)}/download`
