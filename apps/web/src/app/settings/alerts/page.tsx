import { prisma } from '@nexus/database'
import { currentWebProfile } from '@/lib/workspaces/server'
import { AlertsPage } from '../_alerts/AlertsPage'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Alerts · Settings · Nexus' }

/** The choices of the old "Event preferences" table. Nothing reads them: they are kept and shown as "Not in use yet". */
const OLD = [['NEW_ORDER', 'New order', true, true], ['LOW_STOCK', 'Low stock', true, true], ['RETURN_REQUEST', 'A return', true, true], ['SYNC_FAILURE', 'Changes do not arrive', true, true], ['AI_COMPLETE', 'AI is done', false, true]] as const

export default async function AlertsSettingsPage() {
  let rows: Array<{ eventType: string; userId: string | null; email: boolean; sms: boolean; inApp: boolean; digestCadence: string }> = []
  try {
    const me = await currentWebProfile()
    rows = await prisma.notificationPreference.findMany({ where: { OR: [{ userId: me?.id ?? null }, { userId: null }] }, select: { eventType: true, userId: true, email: true, sms: true, inApp: true, digestCadence: true } })
  } catch (error) { console.error('[settings/alerts] the old choices could not be read:', error) }
  const unused = OLD.map(([key, label, mail, bell]) => {
    const row = rows.find((r) => r.eventType === key && r.userId) ?? rows.find((r) => r.eventType === key)
    const ways = [(row?.inApp ?? bell) && 'bell', (row?.email ?? mail) && 'mail', row?.sms && 'SMS'].filter(Boolean).join(', ')
    return { label, value: row?.digestCadence === 'off' || !ways ? 'Off' : ways.charAt(0).toUpperCase() + ways.slice(1) }
  })
  return <AlertsPage unused={unused} />
}
