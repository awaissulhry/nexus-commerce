import type { DraftChoice } from '../order-draft/schema'
import { NO_OWN_COLUMNS, type OwnColumn, type RecordOwnColumns } from './schema'

/** What the lines of an order share at both doors, beside the lines grid itself (lib/lines-grid). No React, no API. */

/** A product the lines' list offers (the customer's catalogue: its own label = Your designs, else The factory's range). */
export interface ModelStyle {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly ownLabel: boolean
  /** Its colourways (the Material of a line with this style); absent: not known. */
  readonly colours?: readonly { readonly id: string; readonly name: string }[]
  /** Session 2 PR 2 (the lines grid): its sizes, its product type and the factory's own name of its kind; absent: not known. */
  readonly sizes?: readonly string[]
  readonly productType?: string | null
  readonly kindName?: string | null
  readonly picture?: string | null
  /** The leathers it is offered in; absent: not known. */
  readonly leathers?: readonly string[]
}

/** The host's money for the Your price column; null = the reader has no price grain: no column, no key, nothing. */
export interface LinePrices {
  readonly currency: string
  /** May the reader type their own price now (a draft, a price holder). */
  readonly edit: boolean
  /** Line id → today's list price (`list`, decimal string or null) and the customer's own price (`own`). */
  readonly byLine: Readonly<Record<string, { readonly list: string | null; readonly own: string | null; /** The office: where our price comes from, and its list's name. */ readonly source?: 'HAND' | 'AGREED' | 'OFFER' | 'LIST' | null; readonly listName?: string | null }>>
}

const MATERIAL_TOPIC = /^(material|materiale|materials|materiali|leather|pelle)$/i

/** The line's "Material" option (od- choices): the first whose topic names a material. */
export const materialChoiceOf = (choices: readonly DraftChoice[] | null | undefined): DraftChoice | null => (choices ?? []).find((choice) => MATERIAL_TOPIC.test(choice.topic.trim())) ?? null

/** The columns the table draws after the fixed ones: the record's own columns in their order (closed ones it still uses stay). */
export const ownColumnsOfRecord = (own: RecordOwnColumns | undefined): readonly OwnColumn[] => (own ?? NO_OWN_COLUMNS).used
