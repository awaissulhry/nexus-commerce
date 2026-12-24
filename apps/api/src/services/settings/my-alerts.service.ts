/**
 * Settings › My account › My alerts — what reaches ONE person. Kept in `NotificationPreference` (person × kind).
 *
 * Only kinds that Nexus really sends stand here. The older rows of that table (`NEW_ORDER`, `LOW_STOCK` …) are read by nothing: the
 * page shows them as "Not in use yet". Browser messages are kept by the browser itself (`lib/notifications/browser-notifications.ts`).
 */
import prisma from '../../db.js'

/** The mail when a shop's sign-in ended (`cx/sign-in-ended.service.ts`). On for everybody who may sign in again, until they switch it off. */
export const SIGN_IN_ENDED_ALERT = 'SIGN_IN_ENDED'
export interface MyAlerts { signInEnded: { mail: boolean; /** Only people who may sign in again get this mail. */ forMe: boolean } }

export async function readMyAlerts(userId: string, mayConnect: boolean): Promise<MyAlerts> {
  const row = await prisma.notificationPreference.findFirst({ where: { userId, eventType: SIGN_IN_ENDED_ALERT }, select: { email: true } })
  return { signInEnded: { mail: row?.email ?? true, forMe: mayConnect } }
}
export async function saveMyAlerts(userId: string, input: { signInEndedMail: boolean }): Promise<void> {
  const row = await prisma.notificationPreference.findFirst({ where: { userId, eventType: SIGN_IN_ENDED_ALERT }, select: { id: true } })
  if (row) await prisma.notificationPreference.update({ where: { id: row.id }, data: { email: input.signInEndedMail } })
  else await prisma.notificationPreference.create({ data: { userId, eventType: SIGN_IN_ENDED_ALERT, email: input.signInEndedMail, inApp: true } })
}
/** Of these people, the ones who switched this mail off. */
export async function mailIsOffFor(userIds: readonly string[], eventType: string): Promise<Set<string>> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId: { in: [...userIds] }, eventType, email: false }, select: { userId: true } })
  return new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))
}
