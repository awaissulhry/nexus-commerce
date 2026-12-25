/**
 * Three ready weeks for a budget schedule, made from the hours of the picked campaigns themselves (60 days), never from a
 * rule of thumb. Pure. When their numbers do not support one it is held, and says why: a busy time that is half the day is a
 * bigger budget for the month, not a schedule.
 */
import type { HourGrid, HourSums } from '../../dayparting/_model/hourNumbers'
import { addUp } from '../../dayparting/_model/hourNumbers'
import { emptyWeek, hh, HOURS, paint, type Week } from '../../dayparting/_model/week'
import { READY } from './levels'

export interface Starter { key: 'peak' | 'dead' | 'weekend'; name: string; /** What their numbers say. */ why: string; /** What it paints. */ does: string; week: Week | null }
/** Hours at 60% or more of the busiest one, in one piece around it. */
const NEAR = 0.6
/** From here on "the busy hours" says nothing any more. */
const TOO_WIDE = 12

function peakOf(by: readonly number[]): [number, number] | null {
  const top = Math.max(...by), at = by.indexOf(top)
  if (top <= 0) return null
  let a = at, b = at
  while (a > 0 && by[a - 1]! >= top * NEAR) a--
  while (b < 23 && by[b + 1]! >= top * NEAR) b++
  return [a, b + 1]
}
/** The longest run of 2 hours or more that cost money and sold nothing; under 1% of a usual hour a cost is noise. */
function deadOf(cost: readonly number[], sales: readonly number[]): [number, number] | null {
  const least = Math.max(50, (cost.reduce((x, y) => x + y, 0) / 24) * 0.01)
  let best: [number, number] | null = null, from = -1
  for (let h = 0; h <= 24; h++) {
    if (h < 24 && cost[h]! >= least && sales[h] === 0) { if (from < 0) from = h; continue }
    if (from >= 0 && h - from >= 2 && (!best || h - from > best[1] - best[0])) best = [from, h]
    from = -1
  }
  return best
}

export interface StarterInput { campaigns: number; /** null: not read. */ grid: HourGrid | null; /** How many of them are at €1 already. */ atLowest: number; /** This person may not see money. */ noMoney?: boolean; money: (cents: number) => string }
export function startersOf({ campaigns, grid, atLowest, noMoney, money }: StarterInput): Starter[] {
  const names = { peak: 'Money for the hours that sell', dead: 'Less in the dead hours', weekend: 'Weekend × 1.5' } as const, none = (why: string): Starter[] => (['peak', 'dead', 'weekend'] as const).map((key) => ({ key, name: names[key], why, does: '', week: null }))
  if (!campaigns) return none('Add campaigns first: a ready week is made from their own hours')
  if (noMoney) return none('A ready week is made from what the hours cost, and you may not see money')
  if (!grid) return none('Reading their hours…')
  const all = addUp(grid.flat()), hours = HOURS.map((h) => addUp(grid.map((r) => r[h]!)))
  if (!all.cost) return none('These campaigns have no numbers by hour in 60 days, so no week can be made from them')
  const cost = hours.map((h) => h.cost), sales = hours.map((h) => h.sales), sum = (xs: readonly HourSums[]) => money(addUp(xs).cost), peak = peakOf(cost), dead = deadOf(cost, sales), wide = peak ? peak[1] - peak[0] : 0, weekend = addUp(grid.slice(5).flat()).cost
  const end = (h: number) => (h === 24 ? '24:00' : hh(h)), [up, , x15, , down] = READY
  return [
    peak && wide < TOO_WIDE
      ? { key: 'peak', name: names.peak, why: `${hh(peak[0])} to ${end(peak[1])} took ${sum(hours.slice(...peak))} of the ${money(all.cost)} they spent in 60 days`, does: '+50% there, every day', week: paint(emptyWeek(), up!.key, (_d, h) => h >= peak[0] && h < peak[1]) }
      : { key: 'peak', name: names.peak, why: `Their spend is even over the day: ${wide} of 24 hours are close to the busiest one. More money in ${wide} hours is a bigger month budget, not a schedule`, does: '', week: null },
    dead
      ? { key: 'dead', name: names.dead, why: `${hh(dead[0])} to ${end(dead[1])} cost ${sum(hours.slice(...dead))} and sold nothing${atLowest ? `. ${atLowest} of the ${campaigns} ${atLowest === 1 ? 'is' : 'are'} at €1 already: this cannot move ${atLowest === 1 ? 'it' : 'them'}` : ''}`, does: '−30% there, every day', week: paint(emptyWeek(), down!.key, (_d, h) => h >= dead[0] && h < dead[1]) }
      : { key: 'dead', name: names.dead, why: 'No two hours in a row cost money and sold nothing. So there are no dead hours to save on', does: '', week: null },
    { key: 'weekend', name: names.weekend, why: `Saturday and Sunday took ${Math.round((weekend / all.cost) * 100)}% of the money`, does: '× 1.5 on both, the whole day', week: paint(emptyWeek(), x15!.key, (d) => d > 4) },
  ]
}
