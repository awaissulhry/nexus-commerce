import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { CALL_ANSWER_KIND, CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import type { CommandTx } from '../../core/command'

/**
 * A call for a hurt person that was refused on its way here, or a refused answer to one, is no call: it stands in FloorRefusedAction with who
 * pressed and on which device. While it is open the site must find that person, so whoever reads the refused actions reads it whole. Once it
 * is closed it is somebody's health, as the call itself (modules/safety/incidents/call-health.ts): only the safety people read who, where from
 * and the words, and after its term it goes (platform/privacy/retention/rules/hurt-calls.ts).
 */
type Reader = FactoryClient | CommandTx

export interface HurtRefusal {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly open: boolean
}

const textOf = (payload: unknown, key: string): string | null => {
  const value = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : null
  return typeof value === 'string' ? value : null
}

/** Of these refused actions: those about a hurt person (the database asks the same: factory_refused_hurt_call_over). */
export async function hurtRefusals(db: Reader, ids: readonly string[]): Promise<Map<string, HurtRefusal>> {
  if (ids.length === 0) return new Map()
  const rows = await db.floorRefusedAction.findMany({ where: { id: { in: [...new Set(ids)] }, kind: { in: [CALL_SEND_KIND, CALL_ANSWER_KIND] } }, select: { id: true, companyId: true, siteId: true, status: true, payload: true } })
  const idsAt = (key: string) => [...new Set(rows.flatMap((row) => textOf(row.payload, key) ?? []).filter(isUuid))]
  const [typeIds, callIds] = [idsAt('typeId'), idsAt('callId')]
  const types = new Set((typeIds.length === 0 ? [] : await db.helpCallType.findMany({ where: { id: { in: typeIds }, code: SAFETY_CODE }, select: { id: true } })).map((row) => row.id))
  const calls = new Set((callIds.length === 0 ? [] : await db.helpCall.findMany({ where: { id: { in: callIds }, type: { code: SAFETY_CODE } }, select: { id: true } })).map((row) => row.id))
  const hurt = (payload: unknown) => textOf(payload, 'code') === SAFETY_CODE || types.has(textOf(payload, 'typeId') ?? '') || calls.has(textOf(payload, 'callId') ?? '')
  return new Map(rows.filter((row) => hurt(row.payload)).map((row) => [row.id, { id: row.id, companyId: row.companyId, siteId: row.siteId, open: row.status === 'OPEN' }]))
}
