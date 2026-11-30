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
export function flagOf(call: CallRow, now: Date) {
  return { callId: call.id, typeCode: call.typeCode, state: call.status, minutes: minutesOpen(call.sentAt, now), escalated: call.escalatedAt !== null, spot: call.spot, to: askTo(call.typeCode, call.askTo) }
}

/** The ask the page shows: the open one, else the newest answered one; null: none. */
export function askOf(calls: readonly CallRow[], now: Date): ReturnType<typeof flagOf> | null {
  const open = calls.find((row) => IN_CALLS.includes(row.status) && floorGroupOf(row.typeCode) === 'ASK')
  if (open) return flagOf(open, now)
  const answered = calls.find((row) => row.status === 'SOLVED' && floorGroupOf(row.typeCode) === 'ASK')
  return answered ? flagOf(answered, now) : null
}
