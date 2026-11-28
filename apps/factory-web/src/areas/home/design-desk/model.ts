import type { DeskRead } from './api'

/**
 * owb-of7 step 1 (design plan § 5f, § 5zl "a counter tile is a button: it goes to its part of the page"; prototype office.js
 * designDesk) — the Design desk's rules, pure: its four sections in order, each tile's count, where a row opens, the scan codes in
 * words. No price anywhere (the read has none).
 */
export const DESK_SECTIONS = ['floor', 'asked', 'approvals', 'codes'] as const
export type DeskSection = (typeof DESK_SECTIONS)[number]

/** owb-of-lm1 (LOOK MATCH, prototype designDesk): a tile's key; "A change is asked" and "Ready for the print" go to a section too. */
export type DeskTileKey = DeskSection | 'change' | 'print'

/** The design's answers: a change is asked (refused, or approved with changes) · waits (open) · approved (not on the desk). */
export const changeAsked = (state: string): boolean => state === 'REFUSED' || state === 'APPROVED_WITH_CHANGES'
export const waitsForApproval = (state: string): boolean => state === 'OPEN'

/**
 * The tiles, in the prototype's order (office.js designDesk): The floor asks you · Asked for graphics help · A change is asked ·
 * Waits for approval · Place the scan code (the orders not yet all placed; null before S3's placements) · Ready for the print (only
 * for one who prints: the confirmed orders before the print). Each goes to its section.
 */
export function deskTilesOf(read: DeskRead, prints = false): { readonly key: DeskTileKey; readonly to: DeskSection; readonly count: number | null }[] {
  return [
    { key: 'floor', to: 'floor', count: read.floor.length },
    { key: 'asked', to: 'asked', count: read.asked.length },
    { key: 'change', to: 'asked', count: read.approvals.filter((row) => changeAsked(row.state)).length },
    { key: 'approvals', to: 'approvals', count: read.approvals.filter((row) => waitsForApproval(row.state)).length },
    { key: 'codes', to: 'codes', count: read.codes ? read.codes.filter((row) => row.placed < row.pages).length : null },
    ...(prints ? [{ key: 'print' as const, to: 'codes' as const, count: read.codes ? read.codes.length : null }] : []),
  ]
}

/** Who prints and starts the work here (S3's window): production.print.start. */
export const mayPrintStart = (permissions: readonly string[]): boolean => permissions.includes('production.print.start')

/** The section's address on the page (a tile scrolls there). */
export const deskAnchorOf = (section: DeskSection): string => `desk-${section}`

/** Where a row opens: a confirmed order its page, a Draft or Sent order the office's draft page (L3). */
export const deskHrefOf = (prefix: string, row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }): string =>
  row.kind === 'ORDER' ? `${prefix}/sales/orders/${encodeURIComponent(row.id)}` : `${prefix}/sales/orders/new?draft=${encodeURIComponent(row.id)}`

/** "2 of 3 placed" and its tone: all placed → success; else warning. */
export const placedOf = (row: { readonly placed: number; readonly pages: number }): { readonly done: boolean; readonly placed: number; readonly pages: number } => ({ done: row.pages > 0 && row.placed >= row.pages, placed: Math.min(row.placed, row.pages), pages: row.pages })

/** Who may place a code here: production.print.start, or the designer (on his orders: the read lists only those). */
export const mayPlaceCode = (permissions: readonly string[]): boolean => permissions.includes('production.print.start') || permissions.includes('orders.view.own')

/** Who answers the floor's asks: production.calls.answer (the designer has it). */
export const mayAnswerFloor = (permissions: readonly string[]): boolean => permissions.includes('production.calls.answer')
