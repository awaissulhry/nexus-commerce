import { inWords } from '../../core/errors'

/**
 * The warehouse rules the database holds for every stock move (factory-db …_warehouse_depth_w2b_guards, W2b-5 schema wave
 * 36/44, B-W2b-277; SCM-181, SCM-220, SCM-226), read back from the database's own words, pure: a blocked location takes no
 * move in or out, a frozen count line holds its item's moves at its place, and a transit location moves only with its
 * transfer. A command checks these first in words (B-W2b-289, -292, -299, -326); when a write reaches the rule without that
 * check (W1's move routes, a race), the API answers 409 in these words instead of a 500 (apps/factory-api core/errors).
 */

/** The issue paths of the refusals. */
export const WAREHOUSE_REFUSAL_ISSUES = Object.freeze({
  blocked: 'warehouse/LOCATION_BLOCKED',
  frozen: 'warehouse/COUNT_FROZEN',
  transit: 'warehouse/TRANSIT_ONLY_TRANSFER',
  expected: 'warehouse/TRANSFER_EXPECTED',
} as const)

const BLOCK_WORDS: Readonly<Record<string, string>> = Object.freeze({ COUNT: 'a count', DAMAGE: 'damage', CLEAN_UP: 'clean-up', OTHER: 'see the location' })

const BLOCK_WORDS_IT: Readonly<Record<string, string>> = Object.freeze({ COUNT: 'conta', DAMAGE: 'danno', CLEAN_UP: 'pulizia', OTHER: 'vedi il posto' })
/** A place that is blocked, in Italian (databaseWarehouseRefusal says the English). */
export const placeBlockedIt = (code: string, reason: string): string => `Il posto ${code} è bloccato (${BLOCK_WORDS_IT[reason] ?? reason}): niente entra e niente esce finché non si sblocca.`

const BLOCKED = /^inventory: location (\S+) is blocked \(([A-Z_]+)\)/
const FROZEN = /^inventory: count (\S+) is counting this material at location (\S+) \(a frozen line\)/
const TRANSIT = /^inventory: stock move \S+ enters or leaves a transit location without its transfer/
const EXPECTED = /^warehouse: transfer (\S+) is expected not before it leaves/

/** The words and issue path of a warehouse refusal of the database, or null when the message is another one. */
export function databaseWarehouseRefusal(message: string): ({ readonly path: string } & ReturnType<typeof inWords>) | null {
  const blocked = BLOCKED.exec(message)
  if (blocked) {
    return {
      path: WAREHOUSE_REFUSAL_ISSUES.blocked,
      ...inWords(`Location ${blocked[1]} is blocked (${BLOCK_WORDS[blocked[2]!] ?? blocked[2]}): nothing moves in or out of it until it is unblocked.`, placeBlockedIt(blocked[1]!, blocked[2]!)),
    }
  }
  const frozen = FROZEN.exec(message)
  if (frozen) {
    return { path: WAREHOUSE_REFUSAL_ISSUES.frozen, ...inWords(`Count ${frozen[1]} is counting this material at ${frozen[2]}: its moves there wait until the line is counted.`, `La conta ${frozen[1]} sta contando questo materiale in ${frozen[2]}: lì non si muove finché la riga non è contata.`) }
  }
  if (TRANSIT.test(message)) {
    return { path: WAREHOUSE_REFUSAL_ISSUES.transit, ...inWords('Goods in transit move only with their transfer: the ship, the receipt, or a difference written off.', 'La merce in viaggio si muove solo con il suo trasferimento: quando parte, quando arriva, o quando si chiude una differenza.') }
  }
  const expected = EXPECTED.exec(message)
  if (expected) return { path: WAREHOUSE_REFUSAL_ISSUES.expected, ...inWords(`Transfer ${expected[1]}: look at the day it is expected (not before it leaves), its tracking and its note.`, `Trasferimento ${expected[1]}: guarda il giorno di arrivo (non prima della partenza), il tracking e la nota.`) }
  return null
}
