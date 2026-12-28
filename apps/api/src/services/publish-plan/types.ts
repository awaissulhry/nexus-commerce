/**
 * Publish on a day — the shapes. A plan is ONE product family that a person reviewed in the publish window and planned for a
 * later hour (`PlannedPublish`). `request` says what goes, `seen` what the person saw: the check at the hour is measured
 * against `seen`, never against "roughly the same".
 */
import type { StudioPublishScope } from '@nexus/shared/studio-publication'

export type PlanStatus = 'WAITING' | 'CHECKING' | 'SENT' | 'ASKED' | 'TAKEN_BACK'

/** Why a plan was not sent (`PlannedPublish.askKind`). */
export type AskKind =
  | 'late' // its hour is more than two hours over
  | 'off' // planned publishing was switched off on this server
  | 'clock' // the business has another time zone now
  | 'right' // the person may not publish any more
  | 'gone' // the product was deleted
  | 'signin' // the sign-in of an account ended
  | 'unread' // the channel gave no answer, three times
  | 'stopped' // Nexus stopped in the middle, three times
  | 'changed' // something is not as the person saw it
  | 'red' // a check says no
  | 'refused' // the publish door itself said no

/** Nothing changed for these: the same plan may get a new hour. After any other one the person looks at it again first. */
export const MOVABLE_ASKS: ReadonlySet<string> = new Set<AskKind>(['late', 'off', 'clock', 'right', 'unread', 'stopped'])

export interface PlanPlace {
  key: string
  /** "eBay · IT"; an alias adds its name. */
  label: string
  scope: StudioPublishScope
  /** The ticked fields; null: no content goes here, only a status change. An empty list: the whole product (Shopify). */
  ticks: string[] | null
  confirmOverwrite?: true
  locationId?: string
}

export interface PlanRequest {
  v: 1
  /** The window it was reviewed in: one product, or many products from the list. The check at the hour uses that window's review. */
  via: 'window' | 'many'
  /** Many products: "New listings start as", as the person chose it. */
  startAs?: 'active' | 'inactive'
  /** The product of the window (any member of the family). */
  productId: string
  places: PlanPlace[]
  /** The ticked waiting status changes, as the review names them: each pins its listing, its value and when it was set. */
  lifecycle: string[]
  /** Values that no longer applied: cleared with the send, as "Now" does. */
  outgrown: string[]
}

/** One line of the review: short marks of both sides, and the words for a person. */
export interface SeenLine {
  id: string
  sku: string
  label: string
  status: string
  selectable: boolean
  /** Marks (hashes) of Nexus's value and of the channel's; null: not known. A stock number is never part of a mark. */
  ours: string | null
  theirs: string | null
  oursWords: string | null
  theirsWords: string | null
}

export interface SeenReview {
  action: string
  visibility: string | null
  excluded: number
  /** Product id → [SKU, mark of what this review does with the row]. */
  rows: Record<string, [string, string]>
  lines: SeenLine[]
  /** Marks of every problem and note that stood in the review. */
  issues: string[]
  removals: string[]
  /** Shopify: a mark of the product as Nexus would send it (its review has no lines). Elsewhere: of the prices that go without a line (`priceMark`). */
  whole: string | null
}

export interface SeenPlace { key: string; label: string; review: SeenReview | null }
/** What a ticked status change reached when it was planned: one destination × one action. */
export interface SeenAction { key: string; label: string; action: string; reach: string; sends: string[]; warnings: string[] }
export interface SeenPlan { v: 1; places: SeenPlace[]; actions: SeenAction[] }

/** changed: something is not as it was seen. red: a check says no. unread: the channel gave no answer; it may give one soon. */
export interface Difference { kind: 'changed' | 'red' | 'unread'; text: string }

/** A refusal with its HTTP status and a machine code; the message is what the person reads. */
export class PlannedPublishError extends Error {
  constructor(message: string, readonly statusCode: 400 | 403 | 404 | 409 | 422 = 409, readonly code = 'refused') { super(message) }
}
