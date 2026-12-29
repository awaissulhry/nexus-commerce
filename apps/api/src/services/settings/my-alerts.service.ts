/**
 * Settings › My account › My alerts — what reaches ONE person. Kept in `NotificationPreference` (person × kind).
 *
 * Only kinds that Nexus really sends stand here. The older rows of that table (`NEW_ORDER`, `LOW_STOCK` …) are read by nothing: the
 * page shows them as "Not in use yet". Browser messages are kept by the browser itself (`lib/notifications/browser-notifications.ts`).
 */
import prisma from '../../db.js'
import { mailsLeave } from '../email/transport.js'

/** The mail when a shop's sign-in ended (`cx/sign-in-ended.service.ts`). On for everybody who may sign in again, until they switch it off. */
export const SIGN_IN_ENDED_ALERT = 'SIGN_IN_ENDED'
/** The mail with what a replenishment rule did (`replenishment/rule-notice.service.ts`). Off for everybody, until they switch it on. */
export const RULE_NOTICE_ALERT = 'REPLENISHMENT_RULE'
export interface MyAlerts {
  signInEnded: { mail: boolean; /** Only people who may sign in again get this mail. */ forMe: boolean }
  ruleNotice: { mail: boolean; /** Only people who may run Replenishment get this notice, in the bell and by mail. */ forMe: boolean }
  /** Mails leave this server. When not, a switch is kept and nothing is sent. */
  mailsLeave: boolean
}

export async function readMyAlerts(userId: string, may: { connect: boolean; replenish: boolean }): Promise<MyAlerts> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId, eventType: { in: [SIGN_IN_ENDED_ALERT, RULE_NOTICE_ALERT] } }, select: { eventType: true, email: true } })
  const mail = (type: string, born: boolean) => rows.find((r) => r.eventType === type)?.email ?? born
  return {
    signInEnded: { mail: mail(SIGN_IN_ENDED_ALERT, true), forMe: may.connect },
    ruleNotice: { mail: mail(RULE_NOTICE_ALERT, false), forMe: may.replenish },
    mailsLeave: await mailsLeave(),
  }
}
export async function saveMyAlerts(userId: string, input: { signInEndedMail?: boolean; ruleNoticeMail?: boolean }): Promise<void> {
  for (const [eventType, email] of [[SIGN_IN_ENDED_ALERT, input.signInEndedMail], [RULE_NOTICE_ALERT, input.ruleNoticeMail]] as const) {
    if (email === undefined) continue
    const row = await prisma.notificationPreference.findFirst({ where: { userId, eventType }, select: { id: true } })
    if (row) await prisma.notificationPreference.update({ where: { id: row.id }, data: { email } })
    else await prisma.notificationPreference.create({ data: { userId, eventType, email, inApp: true } })
  }
}
/** Of these people, the ones who switched this mail off. */
export async function mailIsOffFor(userIds: readonly string[], eventType: string): Promise<Set<string>> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId: { in: [...userIds] }, eventType, email: false }, select: { userId: true } })
  return new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))
}
