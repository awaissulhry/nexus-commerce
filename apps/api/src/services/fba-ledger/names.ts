/**
 * The nightly read of what Amazon itself writes about our pieces (its inventory ledger, and how long pieces lie there): the name
 * in the run list and the two switches, both off when nothing is said. One read serves both: the ledger is asked for once.
 */
export const AMAZON_LEDGER_JOB = 'amazon-ledger-read'
/** Stock › Amazon FBA › FBA vs Nexus: Amazon's own book (lost, found, damaged). */
export const AMAZON_LEDGER_FLAG = 'NEXUS_ENABLE_AMAZON_LEDGER_READ'
/** Stock › Amazon FBA › Per centre, Aged, Unfulfillable. */
export const AMAZON_PANEU_FLAG = 'NEXUS_ENABLE_AMAZON_PANEU_READ'

export const ledgerReadOn = (env: NodeJS.ProcessEnv = process.env): boolean => env[AMAZON_LEDGER_FLAG] === '1'
export const panEuReadOn = (env: NodeJS.ProcessEnv = process.env): boolean => env[AMAZON_PANEU_FLAG] === '1'
