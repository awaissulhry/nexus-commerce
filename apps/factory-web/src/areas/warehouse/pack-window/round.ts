import type { DoorItem, Passed } from '../leaving/door'
import { nameOf } from '../leaving/door'
import type { FinishInput } from './api'
import type { NewShipmentBody } from '../shipments/api'

/** One thing the press of "Pack…" makes: the shipment that is there, or a new one of one order or of several. Pure. */
export interface PackWork {
  readonly create: NewShipmentBody | null
  readonly body: FinishInput
  /** What the door asks about when it stops. */
  readonly item: Omit<DoorItem, 'stops'>
}
/** What the door asked of ONE of them and the person passed goes with that one alone. */
export function bodyWith(body: FinishInput, passed: Passed): FinishInput {
  const overrides = [...new Set([...(body.overrides ?? []), ...(passed.overrides ?? [])])]
  return { ...body, ...(overrides.length > 0 ? { overrides } : {}), ...(passed.override ? { override: passed.override } : {}) }
}

export interface Stopped {
  readonly work: PackWork
  readonly error: unknown
  readonly before: Passed
}
/**
 * One round of a press: each of them that is not made yet, with its own answer (`answers`, by the goods' name). A question of the door stops only
 * the one it is about, the others go on; any other problem ends the round. `skips`: those that stay, because nobody answered for them.
 */
export async function packRound<Done>(input: {
  readonly works: readonly PackWork[]
  readonly made: Map<string, Done>
  readonly answers?: ReadonlyMap<string, Passed> | null
  readonly skips?: ReadonlySet<string>
  readonly asks: (error: unknown) => boolean
  readonly finish: (work: PackWork, body: FinishInput) => Promise<Done>
}): Promise<{ readonly asked: readonly Stopped[]; readonly failed: Stopped | null }> {
  const asked: Stopped[] = []
  for (const work of input.works) {
    const name = nameOf(work.item)
    if (input.made.has(name) || input.skips?.has(name)) continue
    const before = input.answers?.get(name) ?? {}
    try {
      input.made.set(name, await input.finish(work, bodyWith(work.body, before)))
    } catch (error) {
      if (!input.asks(error)) return { asked, failed: { work, error, before } }
      asked.push({ work, error, before })
    }
  }
  return { asked, failed: null }
}

/** What the end of the press says of those that are not made: each with ITS reason, and those that nobody tried. */
export const notMade = (works: readonly PackWork[], made: ReadonlyMap<string, unknown>, stays: ReadonlyMap<string, unknown>): readonly { readonly number: string; readonly error: unknown; readonly tried: boolean }[] =>
  works.filter((work) => !made.has(nameOf(work.item))).map((work) => ({ number: work.item.number, error: stays.get(nameOf(work.item)) ?? null, tried: stays.has(nameOf(work.item)) }))
