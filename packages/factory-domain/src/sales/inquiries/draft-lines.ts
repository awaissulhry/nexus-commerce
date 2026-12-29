import { CUSTOM_LINE_LIMITS, lineShapeProblems, ORDERING_LIMITS, type SizeAsk } from '../portal-ordering/rules'
import { sizeShown } from '../../product/sizes/shown'

/** The draft's subject: 1 to 200 trimmed characters (the PortalOrderRequest guard; the API's requests.ts SUBJECT_MAX). */
const SUBJECT_LIMIT = 200

/**
 * owr-s2-ov1c (BLOCKS A3; the order start's rule, od-: an order starts "with almost nothing"; design prototype core.js:548 — an order
 * that "came as text", its lines "As in the message"): "Make order" on a request starts the office's DRAFT order with what the request
 * has. Pure: the API reads the customer's catalogue and says, per line, what it holds of it; this file shapes the draft's header and
 * lines within the draft's own limits (the portal ordering rules), so every word of the request goes over and the database never
 * meets a value it refuses.
 *
 *   a line with a style, its colourway and pieces by size, all of the customer's catalogue today   → a CATALOGUE line
 *   every other line (words only, no colour or sizes yet, a style the catalogue does not offer)     → a DESCRIBED line: its words, its
 *                                                                                                     colour in words, a style of the
 *                                                                                                     catalogue kept, else said in words
 *
 * What a line still lacks (its product, colour, sizes) is the draft's Still open, asked at its Confirm.
 */

/** One line of the request, as it is kept (InquiryLine). */
export interface RequestLineFacts {
  readonly seq: number
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly colourText: string | null
  readonly description: string | null
  /** Pieces per size code ({ "50": 5 }); {} when not given by size. */
  readonly sizes: Readonly<Record<string, number>>
  readonly quantity: number | null
  readonly note: string | null
}

/** What the customer's catalogue holds of the line today (the API reads it). */
export interface LineInCatalogue {
  /** Its style, colourway and every size asked are of the customer's catalogue today (sold, the colour available, each size offered). */
  readonly complete: boolean
  /** Its style is in the customer's catalogue: a described line may name it. */
  readonly style: boolean
  /** Its colourway is an available colour of that style. */
  readonly colourway: boolean
  /** The style's own words ("JKT-02 Race jacket"), said in the line's words when the catalogue does not offer it; null: no style. */
  readonly styleWords: string | null
  /** The colourway's name, said as the colour in words when it does not go as a colour of the catalogue; null: none. */
  readonly colourWords: string | null
}

export type DraftLineOf =
  | { readonly kind: 'CATALOGUE'; readonly seq: number; readonly styleId: string; readonly colourwayId: string; readonly sizes: readonly SizeAsk[]; readonly note: string | null }
  | {
      readonly kind: 'DESCRIBED'
      readonly seq: number
      readonly description: string | null
      readonly colourText: string | null
      readonly styleId: string | null
      readonly colourwayId: string | null
      /** The pieces in all when they are not by size (1 to CUSTOM_LINE_LIMITS.total); null: by size, or not said. */
      readonly quantity: number | null
      readonly sizes: readonly SizeAsk[]
      /** A size run of the catalogue (STANDARD) when it has sizes; else not decided yet (null). */
      readonly sizing: 'STANDARD' | null
      readonly note: string | null
    }

/** Words cut to a limit (an ellipsis at the end when cut); blank → null. */
export function cutWords(value: string | null | undefined, limit: number): string | null {
  const words = value?.trim() ?? ''
  if (words === '') return null
  return words.length > limit ? `${words.slice(0, limit - 1).trimEnd()}…` : words
}

const joined = (parts: readonly (string | null)[], limit: number): string | null => cutWords(parts.filter((part): part is string => part !== null && part.trim() !== '').join(' · '), limit)

/** The draft line a request line becomes (see the module's head). */
export function draftLineOf(line: RequestLineFacts, held: LineInCatalogue): DraftLineOf {
  const sizes: SizeAsk[] = Object.entries(line.sizes).map(([size, quantity]) => ({ size: size.trim(), quantity }))
  const sizesFit = sizes.length > 0 && lineShapeProblems({ styleId: '', colourwayId: '', sizes, note: null }).length === 0
  const note = cutWords(line.note, ORDERING_LIMITS.lineNote)
  if (held.complete && line.styleId !== null && line.colourwayId !== null && sizesFit) return { kind: 'CATALOGUE', seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, sizes, note }
  const styleId = held.style ? line.styleId : null
  const colourwayId = styleId !== null && held.colourway ? line.colourwayId : null
  const total = sizes.reduce((sum, ask) => sum + ask.quantity, 0) || line.quantity
  const totalFits = total !== null && Number.isInteger(total) && total >= 1 && total <= CUSTOM_LINE_LIMITS.total
  // Pieces the draft cannot keep as they were asked (sizes or a total over its limits) are said in the line's note, never lost.
  const lost = sizes.length > 0 && !sizesFit ? sizes.map((ask) => `${sizeShown(ask.size)}: ${ask.quantity}`).join(', ') : !totalFits && total !== null ? `${total} pieces` : null
  const asked = lost === null ? null : `As in the message: ${lost}.`
  return {
    kind: 'DESCRIBED',
    seq: line.seq,
    // A style the customer's catalogue does not offer is said in words before the customer's own.
    description: joined([styleId === null ? held.styleWords : null, line.description], CUSTOM_LINE_LIMITS.description),
    colourText: cutWords(line.colourText ?? (colourwayId === null && line.colourwayId !== null ? held.colourWords : null), CUSTOM_LINE_LIMITS.colourText),
    styleId,
    colourwayId,
    quantity: sizesFit || !totalFits ? null : total,
    sizes: sizesFit ? sizes : [],
    sizing: sizesFit ? 'STANDARD' : null,
    note: asked === null ? note : joined([asked, line.note], ORDERING_LIMITS.lineNote),
  }
}

/** What the request gives the draft's header. */
export interface RequestHeaderFacts {
  /** The request in the customer's words (the mail's text or the call's notes). */
  readonly request: string
  readonly customerRef: string | null
}

/**
 * The draft's subject and message from the request: its first line as the subject (as a mail's), its words as the draft's message
 * (the customer's note: the order "came as text"), each within the draft's limits; their PO as it is.
 */
export function draftHeaderOf(facts: RequestHeaderFacts): { readonly subject: string | null; readonly note: string | null; readonly customerRef: string | null } {
  const first = facts.request.split(/\r?\n/).find((line) => line.trim() !== '') ?? null
  return { subject: cutWords(first, SUBJECT_LIMIT), note: cutWords(facts.request, ORDERING_LIMITS.note), customerRef: cutWords(facts.customerRef, ORDERING_LIMITS.customerRef) }
}
