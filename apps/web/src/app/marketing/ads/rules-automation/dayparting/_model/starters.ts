/**
 * Ready weeks from Nexus, beside the ones a person saved. They use only the levels Nexus comes with, so they work from the
 * first day; one whose level is gone is not offered. Pure.
 */
import { emptyWeek, paint, windowsOf, type PlanWindow, type Week } from './week'

export interface WeekTemplate { id: string; name: string; windows: PlanWindow[]; defaultTargetKey: string | null; ready?: true }

const week = (...parts: Array<[string, (d: number, h: number) => boolean]>): Week => parts.reduce((w, [key, on]) => paint(w, key, on), emptyWeek())
const night = (_d: number, h: number) => h >= 1 && h < 6
const READY: Array<[string, string, Week]> = [
  ['evening', 'Evening push', week(['pause', night], ['own-top', (_d, h) => h >= 19])],
  ['lunch', 'Lunch and evening', week(['pause', night], ['defend-top', (_d, h) => h >= 12 && h < 15], ['own-top', (_d, h) => h >= 19 && h < 23])],
  ['weekend', 'Weekend push', week(['pause', night], ['own-top', (d, h) => d > 4 && h >= 10 && h < 23])],
  ['night', 'Night rest only', week(['pause', night])],
]
export const readyWeeks = (levelKeys: ReadonlySet<string>): WeekTemplate[] =>
  READY.map(([id, name, w]) => ({ id: `ready-${id}`, name, windows: windowsOf(w), defaultTargetKey: levelKeys.has('rest-of-search') ? 'rest-of-search' : null, ready: true as const })).filter((t) => t.windows.every((x) => levelKeys.has(x.targetKey!)))
