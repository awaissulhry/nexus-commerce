'use client'

/**
 * Outbound › Shipments and End of day — a cell's grey sub-line whose SKU or tracking number stays whole (boards O18–O20,
 * O34: people copy them) while the words beside it give way with an ellipsis. The DS sub-line shrinks its SKU first and
 * keeps every other child whole; this one span is its only child and lays out its own parts:
 *
 *   <SubLine><SkuPart>…</SkuPart><Keep>× 1</Keep><GiveWay>· Red · S</GiveWay></SubLine>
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

/**
 * A SKU or a tracking number, first in its line: whole, up to the room that the parts after it need (`beside`). It does not shrink with
 * them: a hundredth of a pixel was enough to end a number in "…" while the words after it still had room.
 */
export function SkuPart({ children, beside }: { children: string; beside?: 'words' | 'qty' }) {
  return <span className={`nds-cell-sku ${s.sku} ${beside === 'words' ? s.skuWords : beside === 'qty' ? s.skuQty : ''}`} title={children}>{children}</span>
}

/** Gives way first, with an ellipsis (always at least the "…": nothing goes without a sign); the whole text in its tooltip. */
export function GiveWay({ children, title }: { children: ReactNode; title?: string }) {
  return <span className={s.giveWay} title={title}>{children}</span>
}
