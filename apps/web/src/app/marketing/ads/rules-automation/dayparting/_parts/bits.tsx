/** The small pieces every part of the Hourly bids pages draws: a level with its colour and name, and a week as a picture. */
import { colour, WeekPicture } from '../../../_parts/week/bits'
import { levelIn, type Level } from '../_model/levels'
import type { Moment, Week } from '../_model/week'

export { colour, moveIn, pressed } from '../../../_parts/week/bits'

export function Lv({ level, word }: { level: Level; word?: string }) {
  return <span className="ads-lv" style={colour(level)}><i /><span className="nm">{word ?? level.name}</span></span>
}

/** 7 days × 24 hours in the colours of the levels, with "now". A screen reader hears `label`. */
export function WeekMini({ levels, ...p }: { week: Week; rest: string; levels: readonly Level[]; label: string; size?: 'sm' | 'lg'; now?: Moment | null }) {
  return <WeekPicture {...p} of={(k) => levelIn(levels, k).color} />
}
