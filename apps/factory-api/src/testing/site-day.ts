import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'

/**
 * Today on the clock of the seeded sites, in SQL. The app keeps the day of a site; the database's own `current_date` is the day in UTC, which is
 * yesterday there from midnight until one or two in the morning.
 */
export const SITE_TODAY = `(now() AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`
