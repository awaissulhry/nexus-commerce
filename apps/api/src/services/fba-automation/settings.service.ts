/**
 * FBA settings save (visual pass B5c) — `BrandSettings.fba*` (the send maths: one set per business) and `fbaAuto*` (the
 * automation's run time, kill switch, caps, stale limits, feed warehouses). Until now nothing saved them (the page was
 * held). Spec: visual/notes/P3-backend.md PR5c, P2-fba-spec.md §B4.
 *
 * Every field is optional (absent = keep); a field sent wrong is refused, never replaced by a default. The kill switch is
 * the Owner's (403 for anyone else). The business's row is made when it has none. Every save writes an audit row.
 */
import { Prisma } from '@prisma/client'
import {
  FBA_PACK_MODES, FBA_ROUNDINGS, FBA_SEND_DEFAULTS, FBA_SETTING_MAX_DAYS, isFbaPackMode, isFbaRounding,
} from '@nexus/shared/fba-send-qty'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { FBA_AUTO_RUN_AT_DEFAULT, FbaAutoError, isRunAt, type FbaAutoActor } from './common.js'

const SELECT = {
  fbaDaysToAmazon: true, fbaSafetyDays: true, fbaTargetCoverDays: true, fbaKeepBackDays: true, fbaRounding: true, fbaPackMode: true,
  fbaAutoRunAt: true, fbaAutoKill: true, fbaAutoMaxUnitsPerRun: true, fbaAutoMaxUnitsPerSku: true, fbaAutoMinUnits: true,
  fbaAutoStaleHours: true, fbaAutoIgnoreStuckDays: true, fbaAutoFeedLocationIds: true,
} satisfies Prisma.BrandSettingsSelect

export type FbaSettingsView = Prisma.BrandSettingsGetPayload<{ select: typeof SELECT }> & { source: 'BUSINESS' | 'DEFAULTS' }

const DEFAULTS: Omit<FbaSettingsView, 'source'> = {
  fbaDaysToAmazon: FBA_SEND_DEFAULTS.daysToAmazon, fbaSafetyDays: FBA_SEND_DEFAULTS.safetyDays,
  fbaTargetCoverDays: FBA_SEND_DEFAULTS.targetCoverDays, fbaKeepBackDays: FBA_SEND_DEFAULTS.keepBackDays,
  fbaRounding: FBA_SEND_DEFAULTS.rounding, fbaPackMode: FBA_SEND_DEFAULTS.packMode,
  fbaAutoRunAt: FBA_AUTO_RUN_AT_DEFAULT, fbaAutoKill: false, fbaAutoMaxUnitsPerRun: null, fbaAutoMaxUnitsPerSku: null, fbaAutoMinUnits: null,
  fbaAutoStaleHours: 26, fbaAutoIgnoreStuckDays: 30, fbaAutoFeedLocationIds: [],
}

export async function readFbaSettings(): Promise<FbaSettingsView> {
  const row = await prisma.brandSettings.findFirst({ select: SELECT })
  return row ? { ...row, source: 'BUSINESS' } : { ...DEFAULTS, source: 'DEFAULTS' }
}

const refused = (message: string) => new FbaAutoError('REFUSED', message)
const whole = (v: unknown, field: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw refused(`${field} must be a whole number ${min}–${max}`)
  return v
}
const capOrNull = (v: unknown, field: string): number | null => (v === null ? null : whole(v, field, 1, 100_000))

/** Save the fields sent. → the settings as stored. */
export async function saveFbaSettings(body: Record<string, unknown>, who: FbaAutoActor): Promise<FbaSettingsView> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw refused('Send the settings to change')
  const known = new Set(Object.keys(SELECT))
  const unknown = Object.keys(body).filter((k) => !known.has(k))
  if (unknown.length) throw refused(`Unknown setting: ${unknown.join(', ')}`)
  const data: Prisma.BrandSettingsUpdateInput = {}
  if (body.fbaDaysToAmazon !== undefined) data.fbaDaysToAmazon = whole(body.fbaDaysToAmazon, 'fbaDaysToAmazon', 1, FBA_SETTING_MAX_DAYS)
  if (body.fbaSafetyDays !== undefined) data.fbaSafetyDays = whole(body.fbaSafetyDays, 'fbaSafetyDays', 0, FBA_SETTING_MAX_DAYS)
  if (body.fbaTargetCoverDays !== undefined) data.fbaTargetCoverDays = whole(body.fbaTargetCoverDays, 'fbaTargetCoverDays', 1, FBA_SETTING_MAX_DAYS)
  if (body.fbaKeepBackDays !== undefined) data.fbaKeepBackDays = whole(body.fbaKeepBackDays, 'fbaKeepBackDays', 0, FBA_SETTING_MAX_DAYS)
  if (body.fbaRounding !== undefined) {
    if (!isFbaRounding(body.fbaRounding)) throw refused(`fbaRounding: ${FBA_ROUNDINGS.join(', ')}`)
    data.fbaRounding = body.fbaRounding
  }
  if (body.fbaPackMode !== undefined) {
    if (!isFbaPackMode(body.fbaPackMode)) throw refused(`fbaPackMode: ${FBA_PACK_MODES.join(', ')}`)
    data.fbaPackMode = body.fbaPackMode
  }
  if (body.fbaAutoRunAt !== undefined) {
    if (!isRunAt(body.fbaAutoRunAt)) throw refused('fbaAutoRunAt: HH:MM, Rome time')
    data.fbaAutoRunAt = body.fbaAutoRunAt
  }
  if (body.fbaAutoKill !== undefined) {
    if (typeof body.fbaAutoKill !== 'boolean') throw refused('fbaAutoKill is true or false')
    if (!who.isOwner) throw new FbaAutoError('FORBIDDEN', 'Only the Owner moves the kill switch')
    data.fbaAutoKill = body.fbaAutoKill
  }
  if (body.fbaAutoMaxUnitsPerRun !== undefined) data.fbaAutoMaxUnitsPerRun = capOrNull(body.fbaAutoMaxUnitsPerRun, 'fbaAutoMaxUnitsPerRun')
  if (body.fbaAutoMaxUnitsPerSku !== undefined) data.fbaAutoMaxUnitsPerSku = capOrNull(body.fbaAutoMaxUnitsPerSku, 'fbaAutoMaxUnitsPerSku')
  if (body.fbaAutoMinUnits !== undefined) data.fbaAutoMinUnits = capOrNull(body.fbaAutoMinUnits, 'fbaAutoMinUnits')
  if (body.fbaAutoStaleHours !== undefined) data.fbaAutoStaleHours = whole(body.fbaAutoStaleHours, 'fbaAutoStaleHours', 1, 168)
  if (body.fbaAutoIgnoreStuckDays !== undefined) data.fbaAutoIgnoreStuckDays = whole(body.fbaAutoIgnoreStuckDays, 'fbaAutoIgnoreStuckDays', 1, FBA_SETTING_MAX_DAYS)
  if (body.fbaAutoFeedLocationIds !== undefined) {
    const ids = body.fbaAutoFeedLocationIds
    if (!Array.isArray(ids) || ids.length > 20 || ids.some((id) => typeof id !== 'string' || !id.trim())) throw refused('fbaAutoFeedLocationIds: a list of warehouse ids')
    const list = [...new Set((ids as string[]).map((id) => id.trim()))]
    const found = list.length ? await prisma.stockLocation.findMany({ where: { id: { in: list }, type: 'WAREHOUSE', isActive: true }, select: { id: true } }) : []
    const missing = list.filter((id) => !found.some((f) => f.id === id))
    if (missing.length) throw refused(`Not an active warehouse: ${missing.join(', ')}`)
    data.fbaAutoFeedLocationIds = list
  }

  const before = await readFbaSettings()
  if (Object.keys(data).length === 0) return before
  const existing = await prisma.brandSettings.findFirst({ select: { id: true } })
  if (existing) await prisma.brandSettings.update({ where: { id: existing.id }, data })
  else await prisma.brandSettings.create({ data: data as Prisma.BrandSettingsCreateInput })
  const after = await readFbaSettings()
  const changed = Object.keys(data) as Array<keyof typeof DEFAULTS>
  await auditLogService.write({
    userId: who.userId, entityType: 'BrandSettings', entityId: existing?.id ?? 'fba-settings', action: 'set_fba_settings',
    before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])),
  }).catch(() => undefined)
  return after
}
