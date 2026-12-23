import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { newId } from '@nexus/factory-domain/core/ids'
import { alwaysToldKind, alwaysToldPage, choiceOfNotice, isAlwaysTold, kindOf, type EventKind } from '@nexus/factory-domain/notifications/preferences/preferences'
import { notificationPage, pushMessageOf } from '@nexus/factory-domain/notifications/preferences/push'
import { paramsFor, peopleOf, sentenceOf, type DigestLocale } from '@nexus/factory-domain/notifications/rules'
import { notSentWordsOf } from '@nexus/factory-domain/production/calls/phone-ring'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { heldRoles } from '../../auth/roles/access'
import { processEmail } from '../../email-out/service'
import { ringOffice } from '../../../modules/production/calls/phone-ring/engine'
import { companyCodeOf, pushToPerson } from '../push/subscriptions'
import { processPush } from '../push/service'
import type { PushUrgency } from '../push/web-push'
import { logDeliveries, NOTIFICATION_COLUMNS } from '../store'
import { alwaysSubject, sendInstantMail } from './mail'
// B-TH-080 (threads plan TH-6, thread-G11): the instant mail quotes the message it is about, cut for its reader.
import { officeQuotes } from '../../email-out/digest/message-text'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { matrixOf } from './store'

/**
 * What a fan-out's notifications bring outside the app AS IT HAPPENS (B-W2b-385; PLT-140, PLT-141, PLT-152): after the
 * fan-out's command, for each notification of the event whose person's matrix says "as it happens" for its kind, one e-mail
 * (mail.ts) and one push to each of their live devices (push/subscriptions.ts). Each is written for its reader at this moment:
 * their language, the names of the people it names, its params cut to the grains they hold now (a price only for a person who
 * may see prices; a floor worker has no office mail, and on their phone only the alarm of a call for help). A push waits in the bell at
 * night and on days off (push/quiet.ts); the news nobody can switch off does not.
 *
 * The delivery log is the memory: a notification that has an EMAIL (or PUSH) delivery row is not sent that way again, so the
 * worker's retry of the same event (the fan-out answers from its receipt) delivers only what is still missing. A push that
 * reached no device because the person has none writes no row (no SKIPPED flood, as W2a); one that every device refused is
 * FAILED with why. The daily digest (platform/email-out/digest) takes the DAILY_DIGEST ones later.
 */

/** The notices of a call that ring: it was sent, or nobody came. One that only tells the place later changes the bell alone. */
const RINGS: ReadonlySet<string> = new Set(['raised', 'raisedNear', 'raisedBasket', 'raisedTeam', 'raisedUnknown', 'raisedLate', 'raisedLateNear', 'raisedLateBasket', 'raisedLateUnknown', 'escalated', 'escalatedNear', 'escalatedBasket', 'escalatedUnknown'].map((key) => `notifications.calls.${key}`))
const URGENT: ReadonlySet<EventKind> = new Set(['APPROVAL_WAITING', 'AREA_ALERT'])
const urgencyOf = (kind: EventKind): PushUrgency => (URGENT.has(kind) ? 'high' : 'normal')

/** Where its link leads: the notification's page; the news nobody can switch off at once to the page where it is put right. */
const pageOf = (row: { readonly id: string; readonly messageKey: string; readonly recordId: string }, companyCode: string): string =>
  isAlwaysTold(row.messageKey) ? `/w/${encodeURIComponent(companyCode)}${alwaysToldPage(row.messageKey, row.recordId)}` : notificationPage(companyCode, row.id)

/** Which ways are delivered now: a mail may take long (a slow mail service), and a push must not wait for it. */
export type InstantWay = 'EMAIL' | 'PUSH'

/**
 * The instant mails and pushes of one event's notifications; how many went out each way. The worker sends the pushes with the bell and the
 * mails in the mails' own queue (`instantMailHandler`), so a call for help never waits behind a mail. `again`: only the news nobody can switch
 * off whose mail did not go yet (./alarms.ts).
 */
export async function deliverInstant(caller: CommandCaller, eventId: string, ways: readonly InstantWay[] = ['PUSH', 'EMAIL'], again = false): Promise<{ readonly mailed: number; readonly pushed: number }> {
  const context = caller.factoryContext
  const tenantId = context && 'tenantId' in context ? context.tenantId : null
  if (!tenantId) return { mailed: 0, pushed: 0 }
  const now = serverClock.now()
  const calls = new Map<string, { readonly id: string; readonly userId: string }[]>()
  /** The mail of a try that did not go: the same one goes again. */
  const before = new Map<string, string>()
  const rows = await caller.withClient(async (client) => {
    const made = await client.notification.findMany({ where: { eventId, partyId: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500, select: NOTIFICATION_COLUMNS })
    const delivered = made.length ? await client.notificationDelivery.findMany({ where: { notificationId: { in: made.map((row) => row.id) }, channel: { in: ['EMAIL', 'PUSH'] } }, select: { notificationId: true, channel: true, outcome: true, emailOutboundId: true } }) : []
    const done = new Set(delivered.filter((row) => !again || row.outcome === 'SENT').map((row) => `${row.notificationId}:${row.channel}`))
    for (const row of delivered) if (again && row.channel === 'EMAIL' && row.emailOutboundId) before.set(row.notificationId, row.emailOutboundId)
    // A call for help rings by its own alarm (modules/production/calls/phone-ring), with its own words: here it only has its mail.
    const wanted: { row: (typeof made)[number]; kind: EventKind; email: boolean; push: boolean }[] = []
    const matrices = new Map<string, Awaited<ReturnType<typeof matrixOf>>>()
    // A push only for a person with a live device (most have none): the push runtime is asked only then.
    const devices = new Map<string, boolean>()
    for (const row of made) {
      const kind = kindOf(row)
      if (kind === null || (again && !isAlwaysTold(row.messageKey))) continue
      if (!matrices.has(row.userId)) matrices.set(row.userId, await matrixOf(client, row.userId, now))
      const choice = choiceOfNotice(matrices.get(row.userId)!.cells, row)
      const email = ways.includes('EMAIL') && choice.emailNow && !done.has(`${row.id}:EMAIL`)
      const pushes = ways.includes('PUSH') && choice.pushNow
      if (pushes && !devices.has(row.userId)) devices.set(row.userId, (await client.pushSubscription.count({ where: { userId: row.userId, revokedAt: null } })) > 0)
      const push = pushes && devices.get(row.userId) === true && !done.has(`${row.id}:PUSH`)
      if (push && row.recordType === 'HelpCall' && RINGS.has(row.messageKey)) calls.set(row.recordId, [...(calls.get(row.recordId) ?? []), row])
      if (email || (push && row.recordType !== 'HelpCall')) wanted.push({ row, kind, email, push: push && row.recordType !== 'HelpCall' })
    }
    return wanted
  })
  let rang = 0
  for (const [callId, told] of calls) {
    for (const one of (await ringOffice(caller, callId, told.map((row) => row.userId))) ?? []) {
      if (one.took) rang += 1
      for (const row of told.filter((entry) => entry.userId === one.userId)) await logDelivery(caller, row.id, 'PUSH', one.took ? 'SENT' : 'FAILED', null, one.took ? null : `no device took it (${one.detail})`)
    }
  }
  if (rows.length === 0) return { mailed: 0, pushed: rang }

  // Each person as they are now: language, address, grains; the names their sentences name; their company's code for links.
  const people = new Map<string, { email: string; displayName: string; locale: DigestLocale; grains: ReturnType<typeof heldGrains>; actor: Actor } | null>()
  // B-TH-080: per notification mailed, the message it is about (while its reader may read the thread now).
  const quotes = new Map<string, string>()
  const names = new Map<string, string>()
  const codes = new Map<string, string>()
  await caller.withClient(async (client) => {
    for (const { row } of rows) {
      if (!people.has(row.userId)) {
        const user = await client.user.findFirst({ where: { id: row.userId, status: 'ACTIVE' }, select: { email: true, displayName: true, locale: true } })
        const grants = user ? sessionGrants({ requireMfa: false }, await heldRoles(client, row.userId, now), true) : []
        people.set(row.userId, user ? { email: user.email, displayName: user.displayName, locale: user.locale === 'en' ? 'en' : 'it', grains: heldGrains({ audience: 'office', tenantId, grants }), actor: { audience: 'office', tenantId, grants } } : null)
      }
      const key = row.companyId ?? ''
      if (!codes.has(key)) codes.set(key, await companyCodeOf(client, row.companyId))
    }
    for (const { row, email: byMail } of rows) {
      const person = people.get(row.userId)
      if (byMail && person) for (const [id, quote] of await officeQuotes(client, person.actor, row.userId, [row])) quotes.set(id, quote)
    }
    const ids = [...new Set(rows.flatMap(({ row }) => peopleOf(row)))].filter((id) => !names.has(id))
    if (ids.length) for (const user of await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })) names.set(user.id, user.displayName)
  })

  // Each runtime only when something goes that way (a test or a run without push keys never asks for push).
  const email = rows.some((entry) => entry.email) ? processEmail() : null
  const push = rows.some((entry) => entry.push) ? processPush() : null
  let mailed = 0
  let pushed = rang
  // Every push first, then the mails.
  for (const { row, kind, push: byPush } of rows) {
    const person = people.get(row.userId)
    if (!person) continue
    const page = pageOf(row, codes.get(row.companyId ?? '') ?? 'all')
    // At night and on a day off the phone stays quiet: the bell has it. Not for the news nobody can switch off: money may leave before the morning.
    if (byPush && push && push.unavailable === null && (isAlwaysTold(row.messageKey) || !(await push.quiet(caller, row.companyId, now)))) {
      // The words of a call that did not go out name who pressed: a lock screen says only what happened.
      const words = row.messageKey === 'notifications.calls.notSent' ? { ...pushMessageOf(row, person, names, page), ...notSentWordsOf(person.locale) } : pushMessageOf(row, person, names, page)
      const results = await pushToPerson(caller, { tenantId, userId: row.userId, message: words, urgency: isAlwaysTold(row.messageKey) ? 'high' : urgencyOf(kind) }, push)
      if (results.length === 0) continue
      const took = results.filter((entry) => entry.outcome === 'SENT').length
      if (took > 0) pushed += 1
      await logDelivery(caller, row.id, 'PUSH', took > 0 ? 'SENT' : 'FAILED', null, took > 0 ? null : `no device took it (${results.map((entry) => entry.status || 'unreachable').join(', ')})`)
    }
  }
  for (const { row, email: byMail } of rows) {
    const person = people.get(row.userId)
    if (!person) continue
    const page = pageOf(row, codes.get(row.companyId ?? '') ?? 'all')
    if (byMail && email) {
      const sentence = sentenceOf({ ...row, params: paramsFor(row.params, person.grains) }, names, person.locale)
      let outcome: { outcome: 'SENT' | 'FAILED'; outboundId: string | null; detail: string | null }
      try {
        outcome = await sendInstantMail(caller, email, { person: { id: row.userId, email: person.email, displayName: person.displayName, locale: person.locale }, companyId: row.companyId, subject: (isAlwaysTold(row.messageKey) ? alwaysSubject(person.locale, row.recordLabel, alwaysToldKind(row.messageKey)) : `${row.recordLabel}: ${sentence}`).slice(0, 200), sentence, link: `${email.webOrigin}${page}`, quote: quotes.get(row.id) ?? null, always: isAlwaysTold(row.messageKey) ? alwaysToldKind(row.messageKey) : null, again: before.get(row.id) ?? null })
      } catch {
        outcome = { outcome: 'FAILED', outboundId: null, detail: 'the mail could not be made' }
      }
      if (outcome.outcome === 'SENT') mailed += 1
      // A second try that did not go either says nothing new, once its mail is known.
      if (!again || outcome.outcome === 'SENT' || (outcome.outboundId && !before.has(row.id))) await logDelivery(caller, row.id, 'EMAIL', outcome.outcome, outcome.outboundId, outcome.detail, again ? `-again-${outcome.outcome}` : '')
    }
  }
  return { mailed, pushed }
}

/** One delivery row, in its own command keyed by the notification and the channel (a retry writes none twice). */
async function logDelivery(caller: CommandCaller, notificationId: string, channel: 'EMAIL' | 'PUSH', outcome: 'SENT' | 'FAILED', outboundId: string | null, detail: string | null, time = ''): Promise<void> {
  await command(caller, { name: 'notifications.delivered', idempotencyKey: `notify-deliver-${notificationId}-${channel}${time}`, input: { notificationId, channel } }, async (tools) => {
    await logDeliveries(tools.tx, [{ id: newId(), notificationId, outcome, emailOutboundId: outboundId, detail: outcome === 'SENT' ? null : detail }], tools.now, tools.context.requestId, channel)
    tools.audit({ recordType: 'Notification', recordId: notificationId, after: { channel, outcome, ...(outboundId ? { emailOutboundId: outboundId } : {}) } })
    return null
  })
}
