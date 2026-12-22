import { siteEmergencyNumber } from '../../../platform/auth/floor/emergency'
import type { Reader } from './store'

/**
 * The number to call for a person who is badly hurt, on every answer about a call: the site's own as the office typed it, else the start of the
 * country it stands in. One rule for the whole floor (platform/auth/floor/emergency), so no page ever shows another number.
 */
export const siteNumberOf = (db: Reader, siteId: string): Promise<string> => siteEmergencyNumber(db, siteId)
