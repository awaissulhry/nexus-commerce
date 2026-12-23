import { ApiError, issuePath } from '../../../lib/api/errors'
import type { OldPiece } from '@nexus/factory-domain/production/one-first/rules'
import type { OneFirst, OnePiece } from './api'

/** "Make one first" without React or the network. */
export const ONE_FIRST_NS = 'production-one-first'

export interface Pick {
  readonly salesOrderLineId: string
  readonly size: string
}
/** What stands picked when the window opens: the first line, in its middle size (the one a sample is usually made in). */
export function firstPick(offer: Pick2): Pick | null {
  const line = offer.lines.find((one) => one.sizes.length > 0)
  const size = line?.sizes[Math.floor((line.sizes.length - 1) / 2)]
  return line && size ? { salesOrderLineId: line.salesOrderLineId, size: size.size } : null
}
type Pick2 = { readonly lines: OneFirst['lines'] }

/** The pieces that wait for the yes to this one: of its product in its colour. In place of a piece that leaves the order, its place is free again. */
export const restOf = (line: { readonly speaksFor: number } | null, old: OldPiece | null = null): number => Math.max(0, (line?.speaksFor ?? 0) - (old === 'OUT' ? 0 : 1))

/** What the window offers: the lines without a first piece, or in place of `piece` the lines that one speaks for. */
export interface Offer {
  readonly lines: OneFirst['lines']
  readonly piece: OnePiece | null
}
export function offerOf(answer: Pick2 & { readonly pieces: OneFirst['pieces'] }, pieceId: string | null): Offer {
  const piece = pieceId === null ? null : (answer.pieces.find((one) => one.id === pieceId) ?? null)
  return { piece, lines: piece ? piece.another.lines : answer.lines }
}
/** Another product or colour of the order has pieces to make too: they do not wait for this one. */
export const othersToo = (answer: Pick2, line: { readonly salesOrderLineId: string; readonly speaksFor: number } | null): boolean => line !== null && answer.lines.reduce((sum, one) => sum + one.sizes.reduce((count, size) => count + size.open, 0), 0) > line.speaksFor

/** Another piece in place of the one that is there: the same line and size stand picked. */
export const samePick = (offer: { readonly piece: OnePiece | null }): Pick | null => (offer.piece ? { salesOrderLineId: offer.piece.salesOrderLineId, size: offer.piece.size } : null)

/** What can be picked: a size with a piece still to make; the size of the piece that leaves the order has its place free again. */
export function offeredLines(offer: Offer, old: OldPiece | null): OneFirst['lines'] {
  const own = samePick(offer)
  return offer.lines.map((line) => ({ ...line, sizes: line.sizes.filter((size) => size.open > 0 || (old === 'OUT' && own?.salesOrderLineId === line.salesOrderLineId && own.size === size.size)) })).filter((line) => line.sizes.length > 0)
}
/** The pick that still stands for what is offered, else the first one. */
export function pickFor(offer: Offer, old: OldPiece | null, picked: Pick | null): Pick | null {
  const lines = offeredLines(offer, old)
  return picked && lines.some((line) => line.salesOrderLineId === picked.salesOrderLineId && line.sizes.some((size) => size.size === picked.size)) ? picked : firstPick({ lines })
}

/**
 * Why the server did not do it, in its own words: what the law, the money, the set-up or a hold stops, a rule of the order, a number that does
 * not fit. `NEWER`: somebody changed the order in between and it says nothing more. null: another error (the page's own words).
 */
export const NEWER = 'NEWER'
export function stopsSaid(error: unknown, locale: string): readonly string[] | null {
  return said(error, locale, () => true)
}
/** Only what this part of the server says by its code (`problem/…`, `refusal/…`); null: another refusal, for the page's own words. */
export function refusalSaid(error: unknown, locale: string): readonly string[] | null {
  const words = said(error, locale, (path) => /^(problem|refusal)\//.test(path))
  return words?.includes(NEWER) ? null : words
}
function said(error: unknown, locale: string, mine: (path: string) => boolean): readonly string[] | null {
  if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 400)) return null
  const words = [...new Set(error.issues.filter((issue) => mine(issuePath(issue))).map((issue) => (locale === 'it' ? issue.words?.it : issue.words?.en) ?? issue.message ?? ''))].filter(Boolean)
  return words.length > 0 ? words : error.status === 409 ? [NEWER] : null
}
