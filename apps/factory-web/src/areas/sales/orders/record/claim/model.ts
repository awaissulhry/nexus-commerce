import { isApiError } from '../../../../../lib/api/errors'
import type { ClaimKind } from '../../../../../lib/order-claim/view/ClaimWindow'
import type { LogBody, OfficeChannel } from '../../../../quality/complaints/api'
import type { NewReturnBody, ReasonOption, ReturnableLine } from '../../../returns/api'
import { returnableKey } from '../../../returns/model'
import type { Order } from '../../api'

/**
 * owr-s2-33 (W-14f; prototype ship.js:188-193 `claimModal`, ship.js:125 `claimAdd`) — the office's "Log a complaint or a return": the
 * ONE window (lib/order-claim) on this order, saved through the EXISTING commands, nothing new stored:
 *
 *   A complaint  POST /quality/complaints (Quality's log: quality.complaints.log) — this order's company and customer, the order, the
 *                shipment when it came from a shipment's row, the one line as the description, and HOW IT CAME IN: a required fact
 *                the design names none of, so the window asks it (the office's four channels, nothing picked first).
 *   A return     POST /sales/returns (Returns' create: sales.returns.manage) — ONE line of this order still to come back (the only one,
 *                or "Which piece?"), one piece, the reason from the factory's list, the one line as the reason's note: as the portal's
 *                window does (the command refuses a return without a line).
 *
 * The rules here are pure (the container OfficeClaimDoor.tsx reads and writes); every word is a key of `order-claim` (its `office.*`
 * words are the office door's own). Save is filled at once: what is still to fill is said on the press (the portal's rule, owr-s2-17);
 * only a missing right, the pieces' read or a return with nothing left to come back holds it.
 */

/** The reader's rights on the two commands (the order page's own abilities). */
export interface OfficeClaimCan {
  readonly complaintsLog?: boolean
  readonly returnsManage?: boolean
}

export interface OfficeClaimState {
  readonly kind: ClaimKind
  /** How the complaint came in: '' until picked (no default). */
  readonly channel: OfficeChannel | ''
  readonly pieceKey: string
  readonly reasonCode: string
  readonly text: string
  /** The parcel lies here already: the customer is not asked to send it. */
  readonly here: boolean
  /** What may come back of this order (read only for who may open a return; `idle`: not read). */
  readonly returnable: { readonly state: 'idle' | 'loading' | 'ready' | 'error'; readonly lines: readonly ReturnableLine[] | null }
  readonly reasons: readonly ReasonOption[] | null
  readonly busy: boolean
  /** A key of `order-claim`: what is still to fill (said on the press) or the refusal; null: none. */
  readonly failed: string | null
}

/** The window opens on the kind the reader may save: a complaint (the design's first card) unless only a return is theirs. */
export function claimStartOf(can: OfficeClaimCan): OfficeClaimState {
  return {
    kind: can.complaintsLog || !can.returnsManage ? 'COMPLAINT' : 'RETURN',
    channel: '',
    pieceKey: '',
    reasonCode: '',
    text: '',
    here: false,
    returnable: { state: 'idle', lines: null },
    reasons: null,
    busy: false,
    failed: null,
  }
}

/** The pieces of THIS order still to come back (the returnable read of the order, or of one of its shipments). */
export function claimPiecesOf(lines: readonly ReturnableLine[] | null, orderId: string): ReturnableLine[] {
  return (lines ?? []).filter((line) => (line.order === null || line.order.id === orderId) && line.left > 0)
}

/** The piece chosen: the only one, or the one picked. */
export function claimPieceOf(state: Pick<OfficeClaimState, 'returnable' | 'pieceKey'>, orderId: string): ReturnableLine | null {
  const rows = claimPiecesOf(state.returnable.lines, orderId)
  return rows.length === 1 ? rows[0]! : (rows.find((line) => returnableKey(line) === state.pieceKey) ?? null)
}

/** A piece in the window's words: what it is, and its size ("Race suit · size 52"). */
export function pieceWordsOf(line: Pick<ReturnableLine, 'description' | 'size'>, sizeWords: (size: string) => string): string {
  return [line.description, line.size ? sizeWords(line.size) : null].filter(Boolean).join(' · ')
}

/** A reason of the factory's list in the reader's language. */
export const reasonWordsOf = (reason: Pick<ReasonOption, 'labelIt' | 'labelEn'>, locale: string): string => (locale === 'it' ? reason.labelIt : reason.labelEn)

/** Why Save waits (a key of `order-claim`), or null: the right of the kind, then (a return) the pieces' read and what is left. */
export function claimHeldOf(state: Pick<OfficeClaimState, 'kind' | 'returnable'>, can: OfficeClaimCan, orderId: string): string | null {
  if (state.kind === 'COMPLAINT') return can.complaintsLog ? null : 'office.held.mayComplaint'
  if (!can.returnsManage) return 'office.held.mayReturn'
  if (state.returnable.state !== 'ready') return 'reading'
  if (claimPiecesOf(state.returnable.lines, orderId).length === 0) return 'office.held.nothing'
  return null
}

/** What is still to fill, said on the press (a key of `order-claim`), or null. */
export function claimMissingOf(state: OfficeClaimState, orderId: string): string | null {
  if (state.kind === 'COMPLAINT' && !state.channel) return 'office.held.channel'
  if (state.kind === 'RETURN' && !claimPieceOf(state, orderId)) return 'office.held.piece'
  if (state.kind === 'RETURN' && !state.reasonCode) return 'office.held.reason'
  if (!state.text.trim()) return 'office.held.text'
  return null
}

type Owner = Pick<Order, 'id' | 'companyId' | 'partyId'>

/** The complaint as Quality's log takes it: this order's company and customer, the order (and the row's shipment), the line. */
export function complaintBodyOf(order: Owner, state: Pick<OfficeClaimState, 'channel' | 'text'>, shipmentId: string | null): LogBody {
  return {
    companyId: order.companyId,
    partyId: order.partyId,
    channel: state.channel as OfficeChannel,
    description: state.text.trim(),
    salesOrderId: order.id,
    ...(shipmentId ? { shipmentId } : {}),
  }
}

/** The return as Returns' create takes it: ONE line of this order (an invoice line, else the order line and size), one piece. */
export function returnBodyOf(order: Owner, line: ReturnableLine, state: Pick<OfficeClaimState, 'reasonCode' | 'text'> & { readonly here?: boolean }): NewReturnBody {
  return {
    companyId: order.companyId,
    partyId: order.partyId,
    salesOrderId: order.id,
    ...(state.here ? { goodsHere: true } : {}),
    lines: [
      {
        ...(line.invoiceLineId ? { invoiceLineId: line.invoiceLineId } : { salesOrderLineId: line.salesOrderLineId, size: line.size }),
        quantity: 1,
        reasonCode: state.reasonCode,
        reasonNote: state.text.trim(),
      },
    ],
  }
}

/** A refusal in our words (a key of `order-claim`): the command said no to what was sent, or it did not answer. */
export const claimRefusalOf = (error: unknown): string => (isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict') ? 'office.refused' : 'office.failed')
