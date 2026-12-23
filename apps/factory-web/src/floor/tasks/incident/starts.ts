import { AsOfMemory } from '../shared/as-of'
import type { IncidentStart } from './api'

/** What the report starts with, kept while somebody is signed in for an offline open. It holds the names of the people of the site: gone with the sign-out. */
export const STARTS = new AsOfMemory<IncidentStart>(1)
export const forgetIncidentStart = (): void => STARTS.clear()
