/**
 * Cancelling an order at its channel: the channel is asked FIRST, and its answer decides. One way for eBay, Amazon and
 * Shopify; what differs (the calls, how long an answer takes) is the channel's door: ebay-cancel.ts, amazon-cancel.ts,
 * shopify-cancel.ts.
 *
 *   1. The order is read on the channel. Cancelled there already → nothing is asked.
 *   2. One claim per order (cancel-tries.ts): of two presses one asks.
 *   3. The call. It is never repeated by itself.
 *   4. The channel's number is written down, then the answer is read with it. Amazon needs minutes: the job reads it
 *      (jobs/channel-cancel-look.job.ts).
 *
 * CANCELLED — done.   REFUSED — surely not, or never asked.   ASKED — the channel has it, not done yet.   NOT_SURE — nobody
 * knows: a person looks on the channel, and Nexus never asks a second time.
 */
import { logger } from '../../utils/logger.js'
import { GatewayRefusal } from '../gateway/gateway.js'
import { claimTry, noteTry, openTry, type CancelAnswer, type CancelChannel, type CancelTry } from './cancel-tries.js'

/** Something broke BEFORE anything went to the channel: surely not asked. */
export class NotAsked extends Error {}

export interface CancelDoor {
  channel: CancelChannel
  /** "eBay", as people read it. */
  name: string
  /** The channel's own word for the reason, kept with the try. */
  channelReason: string | null
  /** How long an answer usually takes, for the words of ASKED. */
  takes?: string
  /** The order on the channel now. Throws when it cannot be read. `NO` = the channel does not cancel it, and why. */
  read(): Promise<{ state: 'OPEN' } | { state: 'CANCELLED' | 'ASKED'; ref: string | null } | { state: 'NO'; words: string }>
  /** Asks. A `GatewayRefusal`, a `NotAsked` or `no` means surely not asked or refused; any other throw means that nobody knows. */
  ask(): Promise<{ ref: string } | { no: string }>
  /** What became of it. Never throws: when it cannot be read, or is not clear, it is ASKED. */
  look(ref: string): Promise<CancelAnswer>
  /** Waits between the looks inside the press itself; none = only the job looks. */
  waits: readonly number[]
}

const plain = (words: string) => words.trim().replace(/[.\s]+$/, '')
export const askedAnswer = (name: string, ref: string | null, takes = ''): CancelAnswer => ({ state: 'ASKED', ref, words: `${name} has the cancel, but it is not done yet${takes ? ` (${takes})` : ''}. Nexus changes nothing until ${name} says that the order is cancelled. Do not ship it. Nexus reads the answer by itself.` })
export const notSureAnswer = (name: string): CancelAnswer => ({ state: 'NOT_SURE', ref: null, words: `Not sure: ${name} gave no clear answer to the cancel. Look at the order on ${name} first. Nexus changed nothing, and it does not ask ${name} a second time.` })
export const refusedAnswer = (words: string, ref: string | null = null): CancelAnswer => ({ state: 'REFUSED', ref, words: `${plain(words)}. Nothing was cancelled.` })

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What an open try is now, read once and written down. The order's own state on the channel says more than its number. */
export async function lookAtTry(door: CancelDoor, open: Pick<CancelTry, 'id' | 'channelRef' | 'state' | 'channelWords'>, seen?: Awaited<ReturnType<CancelDoor['read']>>): Promise<CancelAnswer> {
  const now = seen ?? (await door.read().catch(() => null))
  const answer: CancelAnswer = now?.state === 'CANCELLED' ? { state: 'CANCELLED', ref: now.ref ?? open.channelRef, words: null }
    : open.channelRef ? await door.look(open.channelRef)
      : now?.state === 'ASKED' ? (now.ref ? await door.look(now.ref) : askedAnswer(door.name, null, door.takes))
        // The channel could not be read this time: it stays what it was.
        : !now && open.state === 'ASKED' ? { state: 'ASKED', ref: null, words: open.channelWords }
          : notSureAnswer(door.name)
  await noteTry(open.id, answer, { looked: true })
  return answer
}

/** Cancels one order at its channel, or says exactly what is known. Never throws. */
export async function askChannel(door: CancelDoor, input: { orderId: string; reason: string; actor: string | null }): Promise<CancelAnswer> {
  const { orderId } = input
  const { name } = door
  let seen: Awaited<ReturnType<CancelDoor['read']>>
  try {
    seen = await door.read()
  } catch { return refusedAnswer(`The order could not be read on ${name}, so ${name} was not asked to cancel it. Try again in a moment`) }

  let id: string | null = null
  try {
    if (seen.state === 'CANCELLED') {
      const open = await openTry(orderId)
      if (open) await noteTry(open.id, { state: 'CANCELLED', ref: seen.ref, words: null })
      return { state: 'CANCELLED', ref: seen.ref, words: null }
    }
    if (seen.state === 'NO') return refusedAnswer(seen.words)

    const claim = await claimTry({ orderId, channel: door.channel, reason: input.reason, channelReason: door.channelReason, actor: input.actor })
    if (claim.kind === 'NO') return refusedAnswer(claim.words)
    if (claim.kind === 'OPEN') {
      // Another press is calling the channel at this moment: it says what came of it.
      if (claim.open.state === 'ASKING') return { state: 'ASKED', ref: null, words: `${name} is being asked to cancel this order right now. Do not ship it.` }
      return await lookAtTry(door, claim.open, seen)
    }
    id = claim.id
    // Asked on the channel itself, not by Nexus: written down, so the parcel stands still and the answer is read.
    if (seen.state === 'ASKED') {
      const answer = askedAnswer(name, seen.ref, door.takes)
      await noteTry(id, answer)
      return answer
    }
  } catch (error) {
    logger.error('orders: a cancel could not be written down, so the channel was not asked', { orderId, channel: door.channel, error: error instanceof Error ? error.message : String(error) })
    return refusedAnswer(`Nexus could not write the cancel down, so ${name} was not asked. Try again in a moment`)
  }

  // From here on a fault means "nobody knows", unless the channel or the gateway said a clear no.
  try {
    const said = await door.ask()
    if ('no' in said) {
      const answer = refusedAnswer(said.no)
      await noteTry(id, answer)
      return answer
    }
    let answer = askedAnswer(name, said.ref, door.takes)
    await noteTry(id, answer)
    for (const wait of door.waits) {
      await pause(wait)
      answer = await door.look(said.ref)
      if (answer.state !== 'ASKED') break
    }
    if (door.waits.length) await noteTry(id, answer, { looked: true })
    return answer
  } catch (error) {
    // Nothing left this server.
    const answer = error instanceof GatewayRefusal || error instanceof NotAsked ? refusedAnswer(`${name} was not asked: ${error.message}`) : notSureAnswer(name)
    if (answer.state === 'NOT_SURE') logger.warn('orders: a channel gave no clear answer to a cancel', { orderId, channel: door.channel, kind: error instanceof Error ? error.name : 'unknown' })
    await noteTry(id, answer).catch(() => { /* the look job finds it: nobody knows then either */ })
    return answer
  }
}
