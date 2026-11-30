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
 * of the station is lost. Not Scan (the tab) and not Baskets (the home itself).
 */
export function phoneJobsOf(me: Pick<FloorMe, 'device' | 'permissions' | 'notice'>): TileKey[] {
  if (!onBasketDevice(me)) return []
  return homeTiles(modeOf(me.device.station, me.device.mode), me.permissions, me.notice.blocksScans, me.device.mode)
    .filter((tile) => tile.held === null && tile.key !== 'scan' && tile.key !== 'baskets' && taskOfTile(tile.key) !== null)
    .map((tile) => tile.key)
}
