'use client'

/**
 * Outbound — why a person must look at an order first, in its row: the server's words ("The buyer wants size 43, not 42"). See `_lib/askFirst.ts`.
 *
 *   AskLine    one line in a grid cell: cut with "…", whole in a tip on hover and by keyboard. `after`: words that stand before it in the same
 *              line and give way first.
 *   AskWords   the whole reason, on a card or in a list.
 */
import type { ReactNode } from 'react'
import { InfoTip } from '@/design-system/primitives'
import s from './askLine.module.css'

export function AskLine({ why, after }: { why: string; after?: ReactNode }) {
  const line = <InfoTip tip={why}><span className={`${s.words} ${s.cut}`} tabIndex={0} role="note" aria-label={`Look first: ${why}`}>{why}</span></InfoTip>
  return after ? <span className={s.beside}>{after}{line}</span> : line
}

export const AskWords = ({ why }: { why: string }) => <span className={s.words}>{why}</span>
