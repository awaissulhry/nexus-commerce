import type { ApiClient } from '../../../lib/api/client'
import { readRecordRequests, type OfficeRequest } from '../../../record-panels/approvals/api'

/** What the look shows and its send takes. */
export interface DesignShown {
  /** The one that is seen first, then the others that go with it. */
  readonly fileIds: readonly string[]
  readonly language: 'it' | 'en'
  /** Designs of the order that one question cannot hold beside these. */
  readonly leftOut?: number
  /** The customer said no to exactly this picture, and nothing newer is there: when. */
  readonly saidNoAt?: string | null
}

export interface NextDesign {
  readonly requests: readonly OfficeRequest[]
  /** A designer's drawing waits for the office's look. */
  readonly handedOver: boolean
  readonly toOffice: boolean | undefined
  /** Null: there is no design yet. */
  readonly next: DesignShown | null
}

/** When the customer said no to the picture the order has now; null: they did not, their answer was taken back, or it has another one since. */
export function noToThisPicture(requests: readonly OfficeRequest[]): string | null {
  const last = [...requests].filter((request) => (request.kind === 'ARTWORK' || request.kind === 'PROOF') && request.status !== 'WITHDRAWN').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return last?.status === 'REFUSED' && !last.reversed && last.pictureBefore !== true ? (last.answer?.at ?? null) : null
}

/**
 * What the office looks at and sends next for this order, for every page that has "Look and send…" (the order, the sent order, the design desk). Read
 * at the press: the drawing a designer handed over last goes first, all its files; else the order's own (`own`), which may be the one the customer
 * refused, and then the look says so. It throws when it cannot be read: no page shows another drawing in its place.
 */
export async function nextDesignOf(api: ApiClient, record: { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string }, own: Omit<DesignShown, 'saidNoAt'> | null): Promise<NextDesign> {
  const { requests, handedOver, toOffice } = await readRecordRequests(api, record)
  return { requests, handedOver: handedOver !== undefined, toOffice, next: handedOver ?? (own ? { ...own, saidNoAt: noToThisPicture(requests) } : null) }
}
