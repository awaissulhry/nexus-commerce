import { askTo, floorGroupOf, minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import type { CallRow } from './store'

/**
 * owr-s5-14 (look/S5.md W-19; walk 19 "Then Omar … basket B-0405: you see Designer · Logo missing · Answered"; P/floor.js floorBasket
 * `fasksOf` keeps a done ask on the basket with its "Answered" chip) — which ask the basket page shows, from the basket's calls (newest
 * first, as ./store.ts readCalls reads them): the open one (sent, seen, someone on it), else the newest ANSWERED one (SOLVED). A
 * cancelled ask shows nothing. Pure, so the tests hold it.
 */

const IN_CALLS: readonly string[] = ['SENT', 'SEEN', 'ON_THE_WAY']

/**
 * A call as the page's flag shows it: its id, code, state, minutes since it was told, escalated, the place on the picture. owr-s5-15
 * (W-19 (2)): `to` — who answers an ask: the person the worker picked (HelpCall.askTo), else by the code; null for a problem.
 */
export function flagOf(call: CallRow, now: Date, deviceId?: string | null) {
  // `mine`: sent from the device that reads it, so its sender may take it back ("By mistake"; calls/own.ts isPressersCall says the same).
  // owr-s5-f2 (FLOOR finish audit row 3; P fplus.js:50 ASK_STATE.cust): `withCustomer` — the office passed it to the customer (a fact of
  // the call, never who did it); the card says "With the customer" while it is open.
  return { callId: call.id, typeCode: call.typeCode, state: call.status, minutes: minutesOpen(call.sentAt, now), escalated: call.escalatedAt !== null, spot: call.spot, to: askTo(call.typeCode, call.askTo), withCustomer: call.customerAskedAt !== null, ...(deviceId === undefined ? {} : { mine: call.deviceId !== null && call.deviceId === deviceId }) }
}

/** The ask the page shows: the open one, else the newest answered one; null: none. */
export function askOf(calls: readonly CallRow[], now: Date, deviceId?: string | null): ReturnType<typeof flagOf> | null {
  const open = calls.find((row) => IN_CALLS.includes(row.status) && floorGroupOf(row.typeCode) === 'ASK')
  if (open) return flagOf(open, now, deviceId)
  const answered = calls.find((row) => row.status === 'SOLVED' && floorGroupOf(row.typeCode) === 'ASK')
  return answered ? flagOf(answered, now, deviceId) : null
}
