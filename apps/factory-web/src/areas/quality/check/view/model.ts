import type { ReactNode } from 'react'
import type { Read } from '../../_shared/model'
import type { LiveState, Notice } from '../../_shared/model'
import type { CheckBasket, Checks, ReleasedRow, Wait, WaitingRow } from '../api'
import type { CheckTab, Draft, GroupId, LabelRights, Outcome, Show } from '../model'

/** What the Quality check page draws, and what a person can do on it. */

/** "Not good…" on a group of points: which basket and which point. */
export interface NotGoodState {
  readonly group: GroupId
  readonly bundleId: string | null
  readonly key: string | null
}
/** "Not good: send back…": which baskets, the word (one of the fixed ones, or their own), and the step. */
export interface BackState {
  readonly bundleIds: readonly string[]
  readonly word: string | null
  readonly note: string
  readonly step: string | null
}

export interface QualityCheckModel {
  readonly prefix: string
  /** The reader sees the stock: a door to what lies on hold. */
  readonly mayStock?: boolean
  readonly tab: CheckTab
  readonly checks: Read<Checks>
  readonly live: LiveState
  readonly now: Date
  readonly show: Show
  readonly chosen: readonly string[]
  /** The baskets read for the choice (to check: one of each work order; to release: each); null while they are read. */
  readonly baskets: Read<readonly CheckBasket[]>
  readonly draft: Draft
  /** Why the pieces chosen go without a garment label, when none can be printed for them; '' : not said. */
  readonly labelReason: string
  readonly notGood: NotGoodState | null
  readonly back: BackState | null
  readonly busy: boolean
  readonly outcome: Outcome | null
  readonly notice: Notice | null
  /** Who signs. */
  readonly signer: string
  /** "Make the standard label" of a product, drawn beside the wait that names it. */
  readonly labelAct?: ((styleId: string, line: ReactNode) => ReactNode) | undefined
  /** The labels that released garments still need (record-panels/labels-owed); nothing to say draws nothing. */
  readonly labelsOwed?: ReactNode
  /** What this reader may put right for a label that cannot print. */
  readonly mayLabel?: LabelRights | undefined
  /** "Add the paper…" of a product, for who keeps the declarations. */
  readonly paperAct?: ((styleId: string) => ReactNode) | undefined
  /** A label that names no fibres for a textile part: where they are filled in, and "Print without them". */
  readonly fibresAct?: ((wait: Wait) => ReactNode) | undefined
  readonly can: { readonly orders: boolean; readonly workOrders: boolean; readonly bundles: boolean; readonly record: boolean; readonly reverse: boolean }
}

export type QualityCheckAction =
  | { readonly type: 'tab'; readonly tab: CheckTab }
  | { readonly type: 'show'; readonly show: Show }
  | { readonly type: 'choose'; readonly bundleId: string }
  | { readonly type: 'toggle'; readonly row: WaitingRow }
  | { readonly type: 'chooseAll'; readonly on: boolean }
  | { readonly type: 'draft'; readonly draft: Draft }
  | { readonly type: 'labelReason'; readonly reason: string }
  | { readonly type: 'notGood'; readonly state: NotGoodState | null }
  | { readonly type: 'back'; readonly state: BackState | null }
  | { readonly type: 'sendBack' }
  | { readonly type: 'press' }
  | { readonly type: 'undo'; readonly row: ReleasedRow }
  | { readonly type: 'dismiss' }
  | { readonly type: 'retry' }
export type OnAction = (action: QualityCheckAction) => void
