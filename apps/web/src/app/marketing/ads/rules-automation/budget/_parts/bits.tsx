'use client'

/** The small pieces of a budget schedule: a level with its colour, the week as a picture, and the painter with the words of money. */
import { useMemo } from 'react'
import { roomFor } from '../../../_parts/money/room'
import { signOf, euro } from '../../../_parts/money/format'
import { colour, WeekPicture } from '../../../_parts/week/bits'
import { LevelPalette as Palette, WeekPainter as Painter, type PainterProps, type PaintWords } from '../../../_parts/week/WeekPainter'
import { WeekList as List } from '../../../_parts/week/WeekList'
import type { Moment, Week } from '../../dayparting/_model/week'
import { dayMost, total } from '../_data/board'
import { levelSays, OWN, shortName, sumAt, type MoneyLevel } from '../_model/levels'
import { moneyWords } from '../_model/words'

export const Lvl = ({ level }: { level: MoneyLevel | null }) => <span className="ads-lv" style={colour(level ?? OWN)}><i />{(level ?? OWN).name}</span>
export const levelOf = (levels: readonly MoneyLevel[], key: string): MoneyLevel => (key ? levels.find((l) => l.key === key) ?? { ...OWN, key, name: 'A level that is gone', dead: true } : OWN)
export function MoneyWeek({ week, levels, owns, currency, now = null, size }: { week: Week; levels: readonly MoneyLevel[]; owns: readonly number[]; currency: string | null; now?: Moment | null; size?: 'sm' | 'lg' }) {
  return <WeekPicture week={week} rest="" of={(k) => levelOf(levels, k).color} size={size} now={now} label={moneyWords(week, levels, owns, currency).map((g) => `${g.days}: ${g.text}`).join('. ')} />
}

export interface MoneyKit { levels: readonly MoneyLevel[]; owns: readonly number[]; currency: string | null }
function useWords({ levels, owns, currency }: MoneyKit): PaintWords<MoneyLevel> {
  return useMemo(() => ({
    of: (key) => levelOf(levels, key), says: levelSays, short: (l) => (!l.key ? 'Own' : l.dead ? '–' : shortName(l, signOf(currency))),
    cost: (l) => (owns.length && currency ? euro(sumAt(l, owns), currency) : null), aloud: (c) => `${c} a day for all`, unit: () => ' a day', note: (c) => <><b>{c}</b> a day for all of them</>,
  }), [levels, owns, currency])
}
/** `end`: the highest total of each day stands at the right. */
export function MoneyPainter({ owns, currency, ...p }: Omit<PainterProps<MoneyLevel>, 'words' | 'rest' | 'end'> & MoneyKit) {
  const base = total(owns), end = owns.length && currency ? { head: 'Highest a day', wide: roomFor(62, [base, ...p.week.map((w) => dayMost(w, p.levels, owns))].map((v) => euro(v, currency)), 12, 10), cell: (d: number) => { const v = dayMost(p.week[d]!, p.levels, owns); return v > base ? <b>{euro(v, currency)}</b> : euro(base, currency) } } : null
  return <Painter {...p} rest="" end={end} words={useWords({ levels: p.levels, owns, currency })} />
}
export function MoneyPalette({ owns, currency, ...p }: MoneyKit & { brush: string; onBrush: (key: string) => void; week: Week }) {
  return <div className="ads-m-levels"><Palette {...p} words={useWords({ levels: p.levels, owns, currency })} /></div>
}
export function MoneyList({ owns, currency, ...p }: MoneyKit & { week: Week; brush: string; onWeek?: (w: Week) => void }) {
  return <List {...p} words={useWords({ levels: p.levels, owns, currency })} />
}
