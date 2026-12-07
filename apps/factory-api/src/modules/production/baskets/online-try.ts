import type { CommandCaller } from '../../../core/command'
import { floorOf } from '../calls/access'

/**
 * owr-a-gh1 (glitch hunt 2026-12-07, row A5) — the ONLINE try of a kept act, when the office wrote it and the answer was lost on its
 * way back (a shaky WiFi). The phone tries the act online under the Idempotency-Key it sends (the act's client event id); the network
 * failed before the answer came, so the phone kept the act, and its queue replays it under `<device>.<client event id>`. Under that
 * other key the command would run again: the row's unique client id refused it (P2002, a 500 that held the whole send, and every
 * later act of the device, for ever), or a second act was written. The try's own receipt answers the replay instead: `duplicate`,
 * with what the try wrote. Read where the try left it: its command (the receipt's scope), its key, this person (the queue sends only
 * the signed-in person's acts), this site (the floor role reads its own site's receipts only). A suggestion WITHOUT the name was
 * written by another actor under another key (safety/incidents anonymousKey): never found here, so the queue's ledger never links it.
 */
export async function onlineTryOf<Result>(caller: CommandCaller, scope: string, clientEventId: string): Promise<Result | null> {
  const context = floorOf(caller)
  const receipt = await caller.withClient((db) => db.idempotencyReceipt.findFirst({ where: { scope, key: clientEventId, actorId: context.actorId }, select: { response: true } }))
  const response = receipt?.response as { readonly result?: Result } | null | undefined
  return response?.result ?? null
}
