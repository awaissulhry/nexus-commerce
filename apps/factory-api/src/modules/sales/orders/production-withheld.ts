// Imports nothing: the orders' contract reads it while the modules load (./production-columns reads the server).

/** The parts of the production columns a reader without workorders.view over the order does not get (null, named here). */
export const PRODUCTION_WITHHELD = ['supervisorMark', 'openIssues'] as const

/** The most rows `ids=` re-reads at once. */
export const IDS_TERM_MAX = 50
