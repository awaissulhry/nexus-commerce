import type { FloorMe } from '../../api'
import { basketDeviceOn } from '../../frame/phone-nav'
import { homeTiles, modeOf, type TileKey } from '../../model'
import { taskOfTile } from '../../tasks/routes'

/**
 * owr-s5-4 (R6 D8) — which device opens the basket screens, and the tiles its Me holds. Pure (no app, no React), so the tests read it;
 * home-kit.ts hands it on to the homes, Me and the basket page.
 */

/** This person's device opens the basket screens: a PHONE, or a STATION tablet at a production station (frame/phone-nav.ts). */
export const onBasketDevice = (me: Pick<FloorMe, 'device'> | null | undefined): boolean => Boolean(me && basketDeviceOn(me.device.mode, modeOf(me.device.station, me.device.mode)))

/**
 * The phone's own tiles of today (Report an incident must never fall off: B-W2b-137); none on another tablet (its Home keeps them).
 * owb-fl-lm1: Me draws them (the prototype keeps a person's own things there); the leader's Team part too.
 * owr-s5-4 (R6 D8): a tablet at a production station has no tile Home now (`/floor` is the basket home): its station's tiles — My work,
 * Operation, Machine problem, Clock in & out, Training, Spec & instructions, Call for help, Report an incident … — stand on Me, so no job
 * of the station is lost. Not Scan (the tab). (owb-fl5's Baskets tile is gone: the home is the basket home.)
 */
export function phoneJobsOf(me: Pick<FloorMe, 'device' | 'permissions' | 'notice'>): TileKey[] {
  if (!onBasketDevice(me)) return []
  return homeTiles(modeOf(me.device.station, me.device.mode), me.permissions, me.notice.blocksScans, me.device.mode)
    .filter((tile) => tile.held === null && tile.key !== 'scan' && taskOfTile(tile.key) !== null)
    .map((tile) => tile.key)
}

/** owr-s5-4 (B-W2b-137, D.Lgs. 81/2008): the safety jobs that must never fall off — Call for help, Report an incident. */
export const SAFETY_JOBS: readonly TileKey[] = Object.freeze(['help', 'incident'])

/**
 * owr-s5-4 — a production station's tablet's Me: its station's tiles but My day (Me's own tiles open it), Clock in & out kept (its old
 * Home had it), and Call for help and Report an incident FIRST, so they stand in the first row of the first screen (MeView draws a
 * tablet's tiles right under the person's card). Never held by the worker notice (they take no scan): only floor.work, as before.
 */
export function tabletMeJobsOf(me: Pick<FloorMe, 'device' | 'permissions' | 'notice'>): TileKey[] {
  const jobs = phoneJobsOf(me).filter((key) => key !== 'myday')
  return [...jobs.filter((key) => SAFETY_JOBS.includes(key)), ...jobs.filter((key) => !SAFETY_JOBS.includes(key))]
}
