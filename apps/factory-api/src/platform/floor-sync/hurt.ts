import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { ACCIDENT_REPORT_KIND, CALL_ANSWER_KIND, CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import type { CommandTx } from '../../core/command'

/**
 * A call for a hurt person that was refused on its way here, or a refused answer to one, is no call: it stands in FloorRefusedAction with who
 * pressed and on which device. A refused CALL is whole while somebody may still have to be found: until somebody closes it, a day at most. A
 * refused ANSWER finds nobody: it is as open as the call it answers. After that it is somebody's health, as the call itself
 * (modules/safety/incidents/call-health.ts): only the safety people read who, where from and the words, and after its term it goes
 * (platform/privacy/retention/rules/hurt-calls.ts). A refused REPORT of an accident (somebody named in it had left before the phone was online)
 * finds nobody either: it is the safety people's from the moment it came, whatever it says, and one sent without a name is nobody's.
 */
/** What a refusal about a hurt person can be. */
export const HURT_KINDS = [CALL_SEND_KIND, CALL_ANSWER_KIND, ACCIDENT_REPORT_KIND] as const
type Reader = FactoryClient | CommandTx

export interface HurtRefusal {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  /** Since when it is over, whatever its own state says; null: not yet. */
  readonly endedAt: Date | null
  /** A report sent without a name: nobody reads who sent it or from which device, the safety people neither. */
  readonly withoutName: boolean
}
/** A refused call nobody closed is over after a day. */
export const REFUSED_CALL_MS = 24 * 3_600_000
export const isOver = (refusal: HurtRefusal, now: Date): boolean => refusal.endedAt !== null && refusal.endedAt.getTime() <= now.getTime()

const textOf = (payload: unknown, key: string): string | null => {
  const value = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : null
  return typeof value === 'string' ? value : null
}

/** A report without a name never belongs in a queue (it is refused there): what was kept of it says nobody. */
export const sentWithoutName = (payload: unknown): boolean => typeof payload === 'object' && payload !== null && (payload as Record<string, unknown>).anonymous === true

/** Somebody was hurt, or somebody is named in it. */
export const saysWhoWasHurt = (payload: unknown): boolean => {
  const people = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).people : null
  return textOf(payload, 'kind') === 'INJURY' || (Array.isArray(people) && people.length > 0)
}

/** Of these refused actions: those about a hurt person (the database asks the same: factory_refused_hurt_call_over). */
export async function hurtRefusals(db: Reader, ids: readonly string[]): Promise<Map<string, HurtRefusal>> {
  if (ids.length === 0) return new Map()
  const rows = await db.floorRefusedAction.findMany({
    where: { id: { in: [...new Set(ids)] }, kind: { in: [...HURT_KINDS] } },
    select: { id: true, companyId: true, siteId: true, kind: true, payload: true, serverTime: true, resolvedAt: true, discardedAt: true },
  })
  const idsAt = (key: string) => [...new Set(rows.flatMap((row) => textOf(row.payload, key) ?? []).filter(isUuid))]
  const [typeIds, callIds] = [idsAt('typeId'), idsAt('callId')]
  const types = new Set((typeIds.length === 0 ? [] : await db.helpCallType.findMany({ where: { id: { in: typeIds }, code: SAFETY_CODE }, select: { id: true } })).map((row) => row.id))
  const calls = new Map((callIds.length === 0 ? [] : await db.helpCall.findMany({ where: { id: { in: callIds }, type: { code: SAFETY_CODE } }, select: { id: true, solvedAt: true, cancelledAt: true } })).map((row) => [row.id, row]))
  const found = new Map<string, HurtRefusal>()
  for (const row of rows) {
    const answered = calls.get(textOf(row.payload, 'callId') ?? '')
    const place = { id: row.id, companyId: row.companyId, siteId: row.siteId, withoutName: false }
    if (row.kind === ACCIDENT_REPORT_KIND) {
      found.set(row.id, { ...place, endedAt: row.serverTime, withoutName: sentWithoutName(row.payload) })
    } else if (row.kind === CALL_ANSWER_KIND) {
      if (answered) found.set(row.id, { ...place, endedAt: answered.solvedAt ?? answered.cancelledAt })
    } else if (textOf(row.payload, 'code') === SAFETY_CODE || types.has(textOf(row.payload, 'typeId') ?? '')) {
      found.set(row.id, { ...place, endedAt: row.discardedAt ?? row.resolvedAt ?? new Date(row.serverTime.getTime() + REFUSED_CALL_MS) })
    }
  }
  return found
}
