/**
 * Put a person's notification settings back to what one row of the history says they were (Settings › History › Revert).
 *
 * The snapshot is the page's flat form (apps/web settings/notifications/actions.ts `flattenPrefs`): `EVENT.email`,
 * `EVENT.sms`, `EVENT.inApp` (on/off), `EVENT.cadence` (text), `EVENT.channelFilter` (comma list), and the person's
 * `quietHoursStart` / `quietHoursEnd`. Only the fields named there are written. `null` for an event's field means the
 * person had no setting for that event: it goes away again and the default counts.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'

const SWITCHES = ['email', 'sms', 'inApp'] as const
const QUIET = ['quietHoursStart', 'quietHoursEnd'] as const
type Snapshot = Record<string, unknown>
interface Pref { email: boolean; sms: boolean; inApp: boolean; digestCadence: string; channelFilter: string[] }

const isSwitch = (field: string): field is (typeof SWITCHES)[number] => (SWITCHES as readonly string[]).includes(field)
const listText = (list: readonly string[]) => [...list].sort().join(',')

function readField(row: Pref | null, field: string): unknown {
  if (!row) return null
  if (isSwitch(field)) return row[field]
  return field === 'cadence' ? row.digestCadence : listText(row.channelFilter)
}

function writeField(field: string, value: unknown): Partial<Pref> {
  if (isSwitch(field)) return { [field]: value === true }
  if (field === 'cadence') return { digestCadence: String(value) }
  return { channelFilter: String(value).split(',').filter(Boolean) }
}

/** Answers what stood there and what stands there now, for the history row of the revert itself. */
export async function restoreNotificationSettings(user: { id: string; quietHoursStart?: string | null; quietHoursEnd?: string | null }, snapshot: Snapshot): Promise<{ before: Snapshot; after: Snapshot }> {
  const events = new Map<string, string[]>()
  for (const key of Object.keys(snapshot)) {
    const [eventType, field] = key.split('.')
    if (eventType && field && (isSwitch(field) || field === 'cadence' || field === 'channelFilter')) events.set(eventType, [...(events.get(eventType) ?? []), field])
  }
  const quiet = QUIET.filter((key) => key in snapshot)
  const before: Snapshot = {}
  const after: Snapshot = {}

  await prisma.$transaction(async (tx) => {
    // The person's own row, or what the page shows without one: the row of the whole business.
    const rows = await tx.notificationPreference.findMany({ where: { eventType: { in: [...events.keys()] }, OR: [{ userId: user.id }, { userId: null }] } })
    for (const [eventType, fields] of events) {
      const own = rows.find((row) => row.eventType === eventType && row.userId === user.id) ?? null
      const shared = rows.find((row) => row.eventType === eventType && row.userId === null)
      for (const field of fields) {
        before[`${eventType}.${field}`] = readField(own, field)
        after[`${eventType}.${field}`] = snapshot[`${eventType}.${field}`] ?? null
      }
      if (fields.every((field) => snapshot[`${eventType}.${field}`] == null)) {
        if (own) await tx.notificationPreference.delete({ where: { id: own.id } })
        continue
      }
      const data: Partial<Pref> = Object.assign({}, ...fields.filter((field) => snapshot[`${eventType}.${field}`] != null).map((field) => writeField(field, snapshot[`${eventType}.${field}`])))
      const start = shared ? { email: shared.email, sms: shared.sms, inApp: shared.inApp, digestCadence: shared.digestCadence, channelFilter: shared.channelFilter } : {}
      await tx.notificationPreference.upsert({
        where: { userId_eventType: workspaceKey({ userId: user.id, eventType }) }, update: data, create: { userId: user.id, eventType, ...start, ...data },
      })
    }
    if (quiet.length > 0) {
      const hours = Object.fromEntries(quiet.map((key) => [key, (snapshot[key] as string | null) || null]))
      for (const key of quiet) { before[key] = user[key] ?? null; after[key] = hours[key] }
      await tx.userProfile.update({ where: { id: user.id }, data: hours })
    }
  })
  return { before, after }
}
