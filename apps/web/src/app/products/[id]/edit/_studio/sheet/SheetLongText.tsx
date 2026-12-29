'use client'

import { LongTextCell, type ICellRendererParams } from '@/design-system/grid'
import { longTextMarkLabel, longTextState, type LongTextCaps } from '@/design-system/grid/renderers/longTextState'

import { htmlHasTags, wordsOfHtml } from './htmlText'

const MARK = { filled: '●', near: '◆', over: '▲' } as const

/** The sheets' long-text cell: `LongTextCell`, with the WORDS of a value that holds HTML. The length mark still counts the stored HTML. */
export function SheetLongText(p: ICellRendererParams & LongTextCaps) {
  if (!htmlHasTags(p.value)) return <LongTextCell {...p} />
  const reading = longTextState(p.value, p)
  const mark = reading.state === 'empty' || reading.state === 'unchecked' ? null : reading.state
  return (
    <span className="nds-cell-longtext">
      <span className="nds-cell-longtext-text">{wordsOfHtml(p.value) || 'HTML without text'}</span>
      {mark && <span className={`nds-cell-longtext-mark nds-cell-longtext-mark-${mark}`} role="img" aria-label={longTextMarkLabel(reading)}>{MARK[mark]}</span>}
    </span>
  )
}
