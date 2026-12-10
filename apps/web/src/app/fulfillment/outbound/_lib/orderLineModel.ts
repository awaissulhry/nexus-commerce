/**
 * Outbound v2 — the words of an order line (P1-wave1 §1b, OrderLine). Pure: Node tests import it.
 *
 *   orderLineWords(lines)   title = the first line's title (+ " +n more"); sub = "SKU × qty · variant"
 *   lineSub(line)           one line's "SKU × qty · variant"; lineRest(line) the part after the SKU
 */

export interface OrderLineItem {
  sku: string
  /** The product's title; missing → the SKU stands in. */
  title?: string | null
  variant?: string | null
  qty: number
  image?: string | null
}

export interface OrderLineWords {
  /** The first line's title, with " +n more" when the order has more lines. '—' for no line. */
  title: string
  /** The first line's title alone (for a `title` attribute). */
  firstTitle: string
  /** "SKU × qty · variant" of the first line; '' for no line. */
  sub: string
  /** Lines after the first. */
  more: number
  /** The first line's picture, or null. */
  image: string | null
}

/** "GALE-M × 2 · Black / M" (no variant → "GALE-M × 2"). */
export function lineSub(line: OrderLineItem): string {
  return `${line.sku} ${lineRest(line)}`
}

/** What follows the SKU: "× 2 · Black / M" (the screen draws the SKU in its own mono span). */
export function lineRest(line: OrderLineItem): string {
  const variant = line.variant?.trim()
  return [`× ${line.qty}`, variant || null].filter(Boolean).join(' · ')
}

/** The title a line shows: its title, else its SKU. */
export function lineTitle(line: OrderLineItem): string {
  return line.title?.trim() || line.sku
}

export function orderLineWords(lines: readonly OrderLineItem[]): OrderLineWords {
  const first = lines[0]
  if (!first) return { title: '—', firstTitle: '—', sub: '', more: 0, image: null }
  const more = lines.length - 1
  const firstTitle = lineTitle(first)
  return {
    title: more > 0 ? `${firstTitle} +${more} more` : firstTitle,
    firstTitle,
    sub: lineSub(first),
    more,
    image: first.image ?? null,
  }
}
