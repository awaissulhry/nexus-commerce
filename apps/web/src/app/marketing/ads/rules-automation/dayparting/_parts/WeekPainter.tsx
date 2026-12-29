'use client'

/** The painter of a week (../../../_parts/week) with the words of an hourly plan: a level sets bids and places, and has the price of a click. */
import { useMemo } from 'react'
import { LevelPalette as Palette, WeekPainter as Painter, type PainterProps, type PaintWords } from '../../../_parts/week/WeekPainter'
import { WeekList as List } from '../../../_parts/week/WeekList'
import { levelIn, levelSays, levelShort, priceWords, type Level, type PriceKit } from '../_model/levels'
import type { Week } from '../_model/week'

export type { Bars } from '../../../_parts/week/WeekPainter'

function useWords(levels: readonly Level[], prices: PriceKit): PaintWords<Level> {
  return useMemo(() => {
    const money = prices.money ?? ((c: number) => (c / 100).toFixed(2))
    return {
      of: (key) => levelIn(levels, key), says: (l) => levelSays(l, money), short: (l) => levelShort(l, money), cost: (l) => priceWords(l, prices),
      aloud: (p) => `about ${p} a click`, unit: (p) => (p.startsWith('×') ? ' my bid' : ' a click'), note: (p) => <>About <b>{p}</b> a click</>,
    }
  }, [levels, prices])
}
type Kit = { levels: readonly Level[]; prices: PriceKit }
export function WeekPainter({ prices, ...p }: Omit<PainterProps<Level>, 'words'> & Kit) {
  return <Painter {...p} words={useWords(p.levels, prices)} />
}
export function LevelPalette({ prices, ...p }: Kit & { brush: string; onBrush: (key: string) => void; week: Week }) {
  return <Palette {...p} words={useWords(p.levels, prices)} />
}
export function WeekList({ prices, ...p }: Kit & { week: Week; brush: string; onWeek?: (w: Week) => void }) {
  return <List {...p} words={useWords(p.levels, prices)} />
}
