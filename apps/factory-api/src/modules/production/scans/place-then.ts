import { AsyncLocalStorage } from 'node:async_hooks'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { signedInThen } from '../calls/store'

/**
 * Where a person stood when they did something that the device kept without a network. The department they had picked is of the sign-in of
 * that moment, not of who is signed in when it arrives (a tablet that was signed out over night has a new sign-in without a pick, and its own
 * station may do another kind of work). The server keeps every sign-in with its pick, so the device says nothing more than when, and who.
 *
 * `atPlaceThen` runs one kept action with that place; ./store.ts workStationOf reads it, by the same rule as for the sign-in of now.
 */
interface PlaceThen {
  readonly deviceId: string
  /** The station of the department picked then; null: none was picked. */
  readonly stationId: string | null
}
const then = new AsyncLocalStorage<PlaceThen>()

/** Set only inside `atPlaceThen`, and only for its own device. */
export const placeThen = (deviceId: string): PlaceThen | null => {
  const place = then.getStore()
  return place?.deviceId === deviceId ? place : null
}

/** Null: it was done in the sign-in of now, or nobody knows when or who: the place of now counts. */
export async function placeThenOf(caller: CommandCaller, context: FloorContext, done: { readonly workerId: string | undefined; readonly at: Date | null }): Promise<PlaceThen | null> {
  const { workerId, at } = done
  if (workerId === undefined || at === null) return null
  const session = await caller.withClient((db) => signedInThen(db, { siteId: context.siteId, deviceId: context.deviceId, workerId, at, pastShift: true }))
  return session && session.endedAt !== null ? { deviceId: context.deviceId, stationId: session.stationId } : null
}

export const atPlaceThen = <T>(place: PlaceThen | null, run: () => Promise<T>): Promise<T> => (place === null ? run() : then.run(place, run))
