/**
 * FBA home › Proposals as one table (look/TABLE-RULES.md, F7 and F8) — PURE, tested in Node. A card is a document row, its
 * SKU lines are the child rows. Two rows are not data: the band under an open card (what Approve does, who waits) and a
 * line's Why. The view keeps what is open; `_ui/table` puts the children under their card.
 */
import { activeLines, tableLines, type Proposal, type ProposalLine } from './proposalsModel'

export interface CardRow { kind: 'card'; id: string; card: Proposal }
export interface LineRow { kind: 'line'; id: string; card: Proposal; line: ProposalLine }
/** A full-width row: under the card, or under one line (its Why, its edit reason, "say why"). */
export interface PanelRow { kind: 'panel'; id: string; card: Proposal; line: ProposalLine | null }
export type ProposalRow = CardRow | LineRow | PanelRow

export const lineId = (cardId: string, productId: string): string => `${cardId}~${productId}`
const panelId = (id: string): string => `${id}~panel`

export const cardRows = (cards: readonly Proposal[]): CardRow[] => cards.map((card) => ({ kind: 'card', id: card.id, card }))

/** The rows under an open card: its band, then its lines, each with its panel when `panelOf` says so. */
export function underCard(card: Proposal, o: { band: boolean; panelOf: (line: ProposalLine) => boolean }): ProposalRow[] {
  return [
    ...(o.band ? [{ kind: 'panel' as const, id: panelId(card.id), card, line: null }] : []),
    ...tableLines(card).flatMap((line): ProposalRow[] => {
      const id = lineId(card.id, line.productId)
      return [{ kind: 'line', id, card, line }, ...(o.panelOf(line) ? [{ kind: 'panel' as const, id: panelId(id), card, line }] : [])]
    }),
  ]
}

/** Skip is the one action that takes ticks, and only a pending card can be skipped: nothing else has a box. */
export const canTick = (row: ProposalRow): boolean => row.kind !== 'panel' && row.card.status === 'PENDING'

/** One Skip call: the whole card (`productIds` null) or some of its lines. */
export interface SkipTarget { card: Proposal; productIds: string[] | null }

/**
 * What Skip does with the ticks, one call per card. Only rows on the screen count (`shown`): a tick on a row that a filter,
 * a closed card or a newer read took away does nothing. A ticked card takes all its lines, so its line ticks add nothing.
 * Every sending line ticked = the whole card: the server does the same, and then the words say it.
 */
export function skipTargets(shown: readonly ProposalRow[], ticked: ReadonlySet<string>): SkipTarget[] {
  const rows = shown.filter((r) => ticked.has(r.id) && canTick(r))
  const out = new Map<string, SkipTarget>()
  for (const r of rows) if (r.kind === 'card') out.set(r.card.id, { card: r.card, productIds: null })
  for (const r of rows) {
    if (r.kind !== 'line') continue
    const at = out.get(r.card.id)
    if (!at) out.set(r.card.id, { card: r.card, productIds: [r.line.productId] })
    else if (at.productIds) at.productIds.push(r.line.productId)
  }
  for (const t of out.values()) {
    const ids = t.productIds
    const sending = activeLines(t.card)
    if (ids && sending.length > 0 && sending.every((l) => ids.includes(l.productId))) t.productIds = null
  }
  return [...out.values()]
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** "1 proposal and 2 SKUs": what Skip will take. */
export function skipWords(targets: readonly SkipTarget[]): string {
  const cards = targets.filter((t) => !t.productIds).length
  const skus = targets.reduce((n, t) => n + (t.productIds?.length ?? 0), 0)
  return [cards ? plural(cards, 'proposal') : null, skus ? plural(skus, 'SKU') : null].filter(Boolean).join(' and ')
}
