'use client'

/**
 * Outbound › Shipments and End of day — a cell's grey sub-line whose SKU or tracking number stays whole (boards O18–O20,
 * O34: people copy them) while the words beside it give way with an ellipsis. The DS sub-line shrinks its SKU first and
 * keeps every other child whole; this one span is its only child and lays out its own parts:
 *
 *   <SubLine><Keep sku …/><GiveWay>· Red · S · × 1</GiveWay><Keep>· +1 more</Keep></SubLine>
 *
 * The span grows into the sub-line (inline flex: the DS's own rule for a sub-line's children would keep it at its
 * content's width and cut it without an ellipsis).
 */
import type { ReactNode } from 'react'
import s from './shipments.module.css'

const GROW = { flex: '1 1 auto', minWidth: 0 } as const

/** `wrap`: a phone card's line — a part that does not fit goes to the next line whole (never "+1 mor"). */
export function SubLine({ children, wrap }: { children: ReactNode; wrap?: boolean }) {
  return <span className={wrap ? `${s.subLine} ${s.subLineWrap}` : s.subLine} style={GROW}>{children}</span>
}

/** Drawn whole: a SKU or a tracking number (`mono`: the DS's SKU type), or a "+n more" trigger. */
export function Keep({ children, mono, title }: { children: ReactNode; mono?: boolean; title?: string }) {
  return <span className={mono ? `nds-cell-sku ${s.keep}` : s.keep} title={title}>{children}</span>
}

/** Gives way first, with an ellipsis; the whole text in its tooltip. */
export function GiveWay({ children, title }: { children: ReactNode; title?: string }) {
  return <span className={s.giveWay} title={title}>{children}</span>
}
