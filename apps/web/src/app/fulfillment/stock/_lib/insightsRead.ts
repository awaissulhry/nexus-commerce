/**
 * The read that Stock › Overview and Transfers › Suggested moves share, so both say the same number of moves between our warehouses.
 * Without `gaps` the server gives the first 8 only.
 */
export const GAPS_LIMIT = 200
export const INSIGHTS_READ_URL = `/api/stock/insights?gaps=${GAPS_LIMIT}`
