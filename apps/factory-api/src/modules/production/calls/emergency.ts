import { siteEmergencyNumber } from '../../../platform/auth/floor/emergency'
import type { Reader } from './store'

/** The number to call for a person who is badly hurt: the one the office said for this site, else its country's (platform/auth/floor/emergency). */
export const siteNumberOf = (db: Reader, siteId: string): Promise<string> => siteEmergencyNumber(db, siteId)
