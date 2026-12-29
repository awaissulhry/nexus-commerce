import type { Prisma } from '@nexus/factory-db'
import { events as andonEvents } from '@nexus/factory-domain/andon/events'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { PRODUCTION_CALLS_ANSWER, PRODUCTION_CALLS_MANAGE } from '@nexus/factory-domain/production/calls/permissions'
import { CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { events as floorSyncEvents } from '@nexus/factory-domain/floor-sync/events'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { isPerPersonCode, SAFETY_CODE, toldPlaceOf, type ReaderLocale, type ToldPlace } from '@nexus/factory-domain/production/calls/place'
import { isOpenCall, isPressedNow } from '@nexus/factory-domain/production/calls/rules'
import { officeHears } from '@nexus/factory-domain/production/calls/hearers'
import { SAFETY_INCIDENTS_MANAGE } from '@nexus/factory-domain/safety/incidents/permissions'
import { isAnyFloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { basketNameOfCode } from '../baskets/name'
import { firstAiderUsersOf, heardNow } from './heard'
import { kindForUsers, placeForUsers } from './place-words'
import { placeLocalesOf, respondersOf } from './store'
import { reachesWorkOrder } from '../work-orders/scope' // B-PR-04a
// owb-fl-lm4 (S5 LM round): a team leader's ask is the office's — the production manager is told.
import { isTeamAskCode } from '@nexus/factory-domain/production/baskets/team-day'

/**
 * Who is told of a help call (B-W2b-35; MES-144 "call type → responder group; their phones get a push"): when a station
 * sends a call (`help_call.raised`), each office person behind the type's responder group — the current members of its
 * team, or (no team named) the site's team leaders: the leads of the teams of the call's line, else of the site — gets an
 * ALERT in the bell, anchored to the call (a replay tells nobody twice), if they still reach Home (home.view) and may
 * answer calls at the site now. The floor's people see it on their tablets at once (the live event); a push to a phone
 * is B-W2b-52's (personal phones). Quiet: nobody else, and the caller (a floor worker) never.
 */

const payloadSchema = andonEvents.find((event) => event.type === 'help_call.raised')!.payload
// owb-fl3 (S5 server B; R53): the escalation's notice.
const escalatedSchema = andonEvents.find((event) => event.type === 'help_call.escalated')!.payload
const rungSchema = andonEvents.find((event) => event.type === 'help_call.rung')!.payload
const answeredSchema = andonEvents.find((event) => event.type === 'help_call.answered')!.payload
const changedSchema = andonEvents.find((event) => event.type === 'help_call.changed')!.payload
const refusedSchema = floorSyncEvents.find((event) => event.type === 'floor.action_refused')!.payload

const TITLE_MAX = 80

// ---- the place a notice names -----------------------------------------------------------------------------------------------------
// Whoever comes runs to the place they read here. A call that hangs on a station its sender does not stand at says so
// (HelpCall.standsElsewhere, factory-domain calls/place), and the bell, the mail and the push say that place, its basket, or that nobody knows it yet: never the
// station it only hangs on, and no line. Where the site names workers the caller is named
// then: with no station the person is the way there; and in a SAFETY call, so that two people hurt at one station are read as two. A call
// that names nobody says the name of its device there. A call that was kept on the device says when it was pressed: it is not of now.

const TOLD = {
  id: true,
  siteId: true,
  workerId: true,
  deviceId: true,
  askTo: true,
  escalatedAt: true,
  stationId: true,
  lineId: true,
  status: true,
  standsElsewhere: true,
  place: true,
  callerPlace: true,
  station: { select: { companyId: true, code: true, site: { select: { timezone: true } } } },
  line: { select: { code: true } },
  type: { select: { code: true, kind: true, responderTeamId: true } },
  workOrder: { select: { partyId: true } },
  bundle: { select: { id: true, code: true } },
  team: { select: { name: true } },
  worker: { select: { displayName: true } },
  device: { select: { name: true } },
  deviceTime: true,
  createdAt: true,
  // Who hears it asks if somebody answered a person hurt (./heard.ts).
  sentAt: true,
  pressedAgainAt: true,
  comers: { where: { endedAt: null }, select: { personId: true, comingAt: true, hereAt: true } },
} as const satisfies Prisma.HelpCallSelect

const RAISED = { STATION: 'notifications.calls.raised', NEAR: 'notifications.calls.raisedNear', BASKET: 'notifications.calls.raisedBasket', TEAM: 'notifications.calls.raisedTeam', UNKNOWN: 'notifications.calls.raisedUnknown' } as const satisfies Record<ToldPlace, string>
// The same when it was kept on the device and comes late ({time}: when it was pressed). A team leader's ask is never such a call.
const RAISED_LATE = { STATION: 'notifications.calls.raisedLate', NEAR: 'notifications.calls.raisedLateNear', BASKET: 'notifications.calls.raisedLateBasket', TEAM: 'notifications.calls.raisedTeam', UNKNOWN: 'notifications.calls.raisedLateUnknown' } as const satisfies Record<ToldPlace, string>
// A team leader's ask never escalates (./escalation.ts).
const ESCALATED = { STATION: 'notifications.calls.escalated', NEAR: 'notifications.calls.escalatedNear', BASKET: 'notifications.calls.escalatedBasket', TEAM: 'notifications.calls.escalatedNear', UNKNOWN: 'notifications.calls.escalatedUnknown' } as const satisfies Record<ToldPlace, string>

/** What tells the list of notices to add who called while the call is open. */
const hurtMark = (code: string): { readonly hurt?: true } => (isPerPersonCode(code) ? { hurt: true } : {})

/** How the call is told to these people: where, the name of that place in each one's language, and what is told of it (its kind in words, then its line or its caller). */
async function toldOf(tx: RuleContext['tx'], call: Prisma.HelpCallGetPayload<{ select: typeof TOLD }>, userIds: readonly string[]): Promise<{ readonly told: ToldPlace; readonly labelFor: (userId: string) => string; readonly aboutFor: (userId: string) => readonly string[] }> {
  const localeOf = await placeLocalesOf(tx, [call.station.companyId])
  const placeOf = await placeForUsers(tx, call.place, call.station.companyId, localeOf(call.station.companyId), userIds)
  const callerOf = await placeForUsers(tx, call.callerPlace, call.station.companyId, localeOf(call.station.companyId), userIds)
  const tell = (place: string | null, locale: ReaderLocale, callerPlace: string | null = null) => toldPlaceOf({ standsElsewhere: call.standsElsewhere, place, callerPlace, stationCode: call.station.code, basket: call.bundle ? basketNameOfCode(call.bundle.code) : null, team: call.team?.name ?? null }, locale)
  const { told } = tell(call.place, localeOf(call.station.companyId))
  const line = told === 'STATION' ? call.line?.code : undefined
  // A person hurt: a notice stays for good, so it keeps no name; the list adds it while the call is open (platform/notifications/open-calls.ts).
  const caller = !isPerPersonCode(call.type.code) && (told === 'NEAR' || told === 'UNKNOWN') ? (call.worker?.displayName ?? call.device?.name) : undefined
  const labelFor = (userId: string) => {
    const { place, locale } = placeOf(userId)
    return tell(place, locale, callerOf(userId).place).label
  }
  const kindOf = await kindForUsers(tx, call.type.code, localeOf(call.station.companyId), userIds)
  return { told, labelFor, aboutFor: (userId) => [kindOf(userId), line, caller].filter((part): part is string => Boolean(part)) }
}

/** A moment as the site's clock says it: "10:00", and its day when it was another one ("21/12 10:00"). */
function clockOf(at: Date, now: Date, timeZone: string): string {
  const words = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date)
  const day = { day: '2-digit', month: '2-digit' } as const
  const time = words(at, { hour: '2-digit', minute: '2-digit', hour12: false })
  return words(at, day) === words(now, day) ? time : `${words(at, day)} ${time}`
}

/** The notices of a call from no station: they say its place, its basket, or that nobody knows the place. */
const PLACE_SAID: readonly MessageKey[] = (['NEAR', 'UNKNOWN', 'BASKET'] as const).flatMap((told) => [RAISED[told], RAISED_LATE[told], ESCALATED[told]])
const PLACE_TOLD = 'notifications.calls.placeTold' satisfies MessageKey

/**
 * Whose bell in the office rings (factory-domain calls/hearers officeHears): who answers the kind or keeps the site's help calls; for a person
 * hurt also the safety officer and a first aider with an office login. Everybody only while they still reach Home.
 */
async function officeEarsOf(context: RuleContext, scope: { readonly companyId: string; readonly siteId: string }, hurt: boolean): Promise<(reader: NonNullable<Awaited<ReturnType<RuleContext['reader']>>>, userId: string, responders: readonly string[]) => boolean> {
  const firstAiders = hurt ? await firstAiderUsersOf(context.tx, scope.siteId, context.now) : []
  return (reader, userId, responders) =>
    holds(reader.actor, HOME_VIEW) &&
    officeHears(hurt, {
      answers: can(reader.actor, PRODUCTION_CALLS_ANSWER, scope),
      responder: responders.includes(userId),
      keepsCalls: can(reader.actor, PRODUCTION_CALLS_MANAGE, scope),
      safety: can(reader.actor, SAFETY_INCIDENTS_MANAGE, scope),
      firstAider: firstAiders.includes(userId),
    })
}

/** How long a call waits, short, in every language: "45 min", "3 h 7 min". */
const waited = (minutes: number): string => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`)

/**
 * ONE notice for one call: what is told of it anew stands on top and is unread, and what the same person was told of it before is done. A call
 * that nobody reaches rings for hours, and must not fill the bell with lines about itself.
 */
async function toldBefore(context: RuleContext, callId: string): Promise<readonly string[]> {
  const rows = await context.tx.notification.findMany({ where: { recordType: 'HelpCall', recordId: callId, doneAt: null }, select: { id: true, userId: true, eventId: true } })
  const anew = new Set(rows.filter((row) => row.eventId === context.event?.eventId).map((row) => row.userId))
  return rows.filter((row) => row.eventId !== context.event?.eventId && anew.has(row.userId)).map((row) => row.id)
}

/** A call as it is told when it is sent: to whoever answers it, and to the office. `only`: to these people alone. */
async function tellCall(context: RuleContext, callId: string, only?: ReadonlySet<string>): Promise<Draft[]> {
  const call = await context.tx.helpCall.findUnique({
    where: { id: callId },
    // B-PR-04a: the work order's one customer (the brand wall: a call on a work order tells only who reaches it).
    select: TOLD,
  })
  // Answered or closed before the fan-out ran: nobody needs telling.
  if (!call || call.status === 'SOLVED' || call.status === 'CANCELLED') return []
  const scope = { companyId: call.station.companyId, siteId: call.siteId }
  const hurt = isPerPersonCode(call.type.code)
  const hears = await officeEarsOf(context, scope, hurt)
  const late = call.deviceTime !== null && !isPressedNow(call.deviceTime, call.createdAt) ? clockOf(call.deviceTime, call.createdAt, call.station.site.timezone) : null
  // owb-fl-lm4: a team leader's ask (TEAM_PEOPLE, TEAM_OTHER_TEAM, TEAM_LESS_WORK) tells the people who keep the site's help calls
  // (production.calls.manage: the production manager) at once, never the line's team leaders.
  const teamAsk = isTeamAskCode(call.type.code)
  const { userIds: responders } = teamAsk ? { userIds: [] as string[] } : await respondersOf(context.tx, { siteId: call.siteId, responderTeamId: call.type.responderTeamId, lineId: call.lineId }, { accounts: true })
  // The office hears every call for help, whoever of the floor has a login there: the people who keep the site's help calls. A question
  // about a basket rings there only when nobody of the floor who is signed in has it (after its minutes it does anyhow).
  const office = only !== undefined || teamAsk || !isAnyFloorAskCode(call.type.code) || !(await heardNow(context.tx, call.siteId, call, context.now))
  const people = [...new Set([...responders, ...(office ? await context.people() : [])])].filter((userId) => only === undefined || only.has(userId))
  const { told, labelFor, aboutFor } = await toldOf(context.tx, call, people)
  const titleFor = (userId: string) => aboutFor(userId).join(' · ').slice(0, TITLE_MAX)
  const drafts: Draft[] = []
  for (const userId of people) {
    const reader = await context.reader(userId)
    if (!reader || !hears(reader, userId, responders)) continue
    if (call.workOrder && !hurt && !reachesWorkOrder(reader.actor, PRODUCTION_CALLS_ANSWER, { ...scope, partyId: call.workOrder.partyId })) continue // B-PR-04a
    drafts.push({
      userId,
      category: 'ALERT',
      record: { type: 'HelpCall', id: callId, label: labelFor(userId) },
      companyId: scope.companyId,
      anchor: `call:${callId}`,
      messageKey: (late === null ? RAISED : RAISED_LATE)[told],
      params: { title: titleFor(userId), callId, code: call.type.code, ...hurtMark(call.type.code), ...(late === null ? {} : { time: late }) },
      actorId: null,
    })
  }
  return drafts
}

/** Who was told of it, and has none of these notices open any more. */
export async function toldAndDone(context: RuleContext, where: Prisma.NotificationWhereInput): Promise<ReadonlySet<string>> {
  const rows = await context.tx.notification.findMany({ where, select: { userId: true, doneAt: true } })
  const open = new Set(rows.filter((row) => row.doneAt === null).map((row) => row.userId))
  return new Set(rows.map((row) => row.userId).filter((userId) => !open.has(userId)))
}

const ofCall = (callId: string) => ({ recordType: 'HelpCall', recordId: callId, messageKey: { startsWith: 'notifications.calls.' } }) as const satisfies Prisma.NotificationWhereInput

export const CALL_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'calls.raised',
    events: ['help_call.raised'],
    drafts: (context: RuleContext, raw: unknown) => tellCall(context, (payloadSchema.parse(raw) as { callId: string }).callId),
  },
  // ── owb-fl3 (S5 server B; R53, design "after 10 min: It is at the office now") ──
  // When the job escalates a call nobody came to (`help_call.escalated`, ./escalation.ts), the office is told: the people who keep
  // the site's help calls (production.calls.manage: the production manager) and, again, the type's responders, each only if they
  // still reach Home and may answer calls at the site now, and the call's work order (the brand wall). Anchored to the call's
  // escalation (a replay tells nobody twice). Its own message key `notifications.calls.escalated` (lead 88's yes, shared-asks
  // 09:15), the minutes in its title.
  {
    name: 'calls.escalated',
    events: ['help_call.escalated'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = escalatedSchema.parse(raw) as { callId: string; code: string; lineId: string | null; responderTeamId: string | null; minutes: number }
      const call = await context.tx.helpCall.findUnique({
        where: { id: payload.callId },
        select: TOLD,
      })
      // Someone came or it closed before the fan-out ran: nobody needs telling.
      if (!call || call.status === 'ON_THE_WAY' || call.status === 'SOLVED' || call.status === 'CANCELLED') return []
      const scope = { companyId: call.station.companyId, siteId: call.siteId }
      const hears = await officeEarsOf(context, scope, false)
      const { userIds: responders } = await respondersOf(context.tx, { siteId: call.siteId, responderTeamId: payload.responderTeamId, lineId: payload.lineId }, { accounts: true })
      const everyone = await context.people()
      const { told, labelFor, aboutFor } = await toldOf(context.tx, call, [...new Set([...everyone, ...responders])])
      const titleFor = (userId: string) => [...aboutFor(userId), waited(payload.minutes)].join(' · ').slice(0, TITLE_MAX)
      const drafts: Draft[] = []
      for (const userId of new Set([...everyone, ...responders])) {
        const reader = await context.reader(userId)
        if (!reader || !hears(reader, userId, responders)) continue
        if (call.workOrder && !reachesWorkOrder(reader.actor, PRODUCTION_CALLS_ANSWER, { ...scope, partyId: call.workOrder.partyId })) continue
        drafts.push({
          userId,
          category: 'ALERT',
          record: { type: 'HelpCall', id: payload.callId, label: labelFor(userId) },
          companyId: scope.companyId,
          anchor: `call-escalated:${payload.callId}`,
          messageKey: ESCALATED[told],
          params: { title: titleFor(userId), callId: payload.callId, code: payload.code, ...hurtMark(call.type.code) },
          actorId: null,
        })
      }
      return drafts
    },
  },
  // ── end owb-fl3 ──
  // A call for a person hurt rings again (./ring.ts): the same people hear it again, with how long it waits; pressed again: as a new call.
  {
    name: 'calls.rung',
    events: ['help_call.rung'],
    settles: (context: RuleContext, raw: unknown) => toldBefore(context, (rungSchema.parse(raw) as { callId: string }).callId),
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = rungSchema.parse(raw) as { callId: string; code: string; lineId: string | null; responderTeamId: string | null; cause: string; count: number; minutes: number }
      const call = await context.tx.helpCall.findUnique({ where: { id: payload.callId }, select: TOLD })
      if (!call || call.status === 'SOLVED' || call.status === 'CANCELLED') return []
      const scope = { companyId: call.station.companyId, siteId: call.siteId }
      const hears = await officeEarsOf(context, scope, true)
      const { userIds: responders } = await respondersOf(context.tx, { siteId: call.siteId, responderTeamId: payload.responderTeamId, lineId: payload.lineId }, { accounts: true })
      const people = [...new Set([...(await context.people()), ...responders])]
      const { told, labelFor, aboutFor } = await toldOf(context.tx, call, people)
      const titleFor = (userId: string) => [...aboutFor(userId), waited(payload.minutes)].join(' · ').slice(0, TITLE_MAX)
      const drafts: Draft[] = []
      for (const userId of people) {
        const reader = await context.reader(userId)
        if (!reader || !hears(reader, userId, responders)) continue
        drafts.push({
          userId,
          category: 'ALERT',
          record: { type: 'HelpCall', id: payload.callId, label: labelFor(userId) },
          companyId: scope.companyId,
          anchor: `call-rung:${payload.callId}:${payload.count}`,
          messageKey: (payload.cause === 'PRESSED' ? RAISED : ESCALATED)[told],
          params: { title: titleFor(userId), callId: payload.callId, code: payload.code, ...hurtMark(call.type.code) },
          actorId: null,
        })
      }
      return drafts
    },
  },
  // Somebody solved the call, or it was taken back: it waits for nobody, so its notices leave the bell ("done" in the list of all). A person hurt is not
  // closed by the press that ended the alarm: that notice stays until it is read.
  {
    name: 'calls.over',
    events: ['help_call.answered'],
    drafts: async () => [],
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const { callId } = answeredSchema.parse(raw) as { callId: string }
      // As it is now, not as the event says it: solved by mistake and taken back a moment later, it waits again before this ran.
      const call = await context.tx.helpCall.findUnique({ where: { id: callId }, select: { status: true, type: { select: { code: true } } } })
      if (!call || isOpenCall(call.status) || isPerPersonCode(call.type.code)) return []
      return (await context.tx.notification.findMany({ where: { ...ofCall(callId), doneAt: null }, select: { id: true } })).map((row) => row.id)
    },
  },
  // "Solved" was a mistake and is taken back: the call waits again, so whoever had it in the bell has it again.
  {
    name: 'calls.reopened',
    events: ['help_call.changed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { callId, change } = changedSchema.parse(raw) as { callId: string; change: string }
      return change === 'REOPENED' ? tellCall(context, callId, await toldAndDone(context, ofCall(callId))) : []
    },
  },
  // The place of a call became known after it was told as "not known" (or by its basket), or its person went to another one: whoever read the
  // place before is told where to go now. Once for each place, only while the call is open.
  {
    name: 'calls.placeTold',
    events: ['help_call.changed'],
    // A call that gave way to a new one has nobody to come any more: the new one has its own notice.
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const payload = changedSchema.parse(raw) as { callId: string; change: string }
      if (payload.change !== 'LAPSED') return toldBefore(context, payload.callId)
      return (await context.tx.notification.findMany({ where: { recordType: 'HelpCall', recordId: payload.callId, doneAt: null }, select: { id: true } })).map((row) => row.id)
    },
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = changedSchema.parse(raw) as { callId: string; change: string }
      if (payload.change !== 'DETAILS') return []
      const call = await context.tx.helpCall.findUnique({ where: { id: payload.callId }, select: TOLD })
      if (!call || !call.standsElsewhere || call.place === null || call.status === 'SOLVED' || call.status === 'CANCELLED') return []
      const scope = { companyId: call.station.companyId, siteId: call.siteId }
      const before = await context.tx.notification.findMany({ where: { recordType: 'HelpCall', recordId: payload.callId, messageKey: { in: [...PLACE_SAID, PLACE_TOLD] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { userId: true, recordLabel: true } })
      // Where the hurt person is; where who called went since is no news of that.
      const { labelFor, aboutFor } = await toldOf(context.tx, { ...call, callerPlace: null }, before.map((row) => row.userId))
      const last = new Map(before.map((row) => [row.userId, row.recordLabel]))
      const hears = await officeEarsOf(context, scope, isPerPersonCode(call.type.code))
      const drafts: Draft[] = []
      for (const [userId, label] of last) {
        const reader = label === labelFor(userId) || label?.startsWith(`${labelFor(userId)} · `) ? null : await context.reader(userId)
        if (!reader || !(isPerPersonCode(call.type.code) ? hears(reader, userId, [userId]) : holds(reader.actor, HOME_VIEW) && can(reader.actor, PRODUCTION_CALLS_ANSWER, scope))) continue
        if (call.workOrder && !isPerPersonCode(call.type.code) && !reachesWorkOrder(reader.actor, PRODUCTION_CALLS_ANSWER, { ...scope, partyId: call.workOrder.partyId })) continue
        drafts.push({
          userId,
          category: 'ALERT',
          record: { type: 'HelpCall', id: payload.callId, label: labelFor(userId) },
          companyId: scope.companyId,
          anchor: `call-place:${payload.callId}`,
          messageKey: PLACE_TOLD,
          params: { title: aboutFor(userId).join(' · ').slice(0, TITLE_MAX), callId: payload.callId, code: call.type.code, ...hurtMark(call.type.code) },
          actorId: null,
        })
      }
      return drafts
    },
  },
  // A call for help kept on a device was refused (its kind was switched off since, the site has no station): nobody hears it, so the people
  // who would have come and who keep the site's help calls are told, with the device, the time and, where the site names workers, the person.
  {
    name: 'calls.notSent',
    events: ['floor.action_refused'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = refusedSchema.parse(raw) as { refusedId: string; deviceId: string; kind: string }
      if (payload.kind !== CALL_SEND_KIND) return []
      const row = await context.tx.floorRefusedAction.findUnique({ where: { id: payload.refusedId }, select: { companyId: true, siteId: true, deviceId: true, workerId: true, stationId: true, code: true, payload: true, status: true, deviceTime: true, serverTime: true } })
      if (!row || row.status !== 'OPEN') return []
      const sent = row.payload as { typeId?: unknown; code?: unknown } | null
      const typeId = sent?.typeId
      const type = typeof typeId === 'string' && isUuid(typeId) ? await context.tx.helpCallType.findUnique({ where: { id: typeId }, select: { siteId: true, code: true, responderTeamId: true } }) : sent?.code === SAFETY_CODE ? { siteId: row.siteId, code: SAFETY_CODE, responderTeamId: null } : null
      // A question of the Ask window is no call for help.
      if (type && (isAnyFloorAskCode(type.code) || isTeamAskCode(type.code))) return []
      const [device, site, worker, station] = [
        await context.tx.device.findUnique({ where: { id: row.deviceId }, select: { name: true } }),
        await context.tx.site.findUnique({ where: { id: row.siteId }, select: { timezone: true } }),
        row.workerId ? await context.tx.worker.findUnique({ where: { id: row.workerId }, select: { displayName: true } }) : null,
        row.stationId ? await context.tx.station.findUnique({ where: { id: row.stationId }, select: { code: true, lineId: true } }) : null,
      ]
      if (!device || !site) return []
      const scope = { companyId: row.companyId, siteId: row.siteId }
      const hurt = isPerPersonCode(type?.code ?? '')
      const time = clockOf(row.deviceTime ?? row.serverTime, row.serverTime, site.timezone)
      const { userIds: responders } = await respondersOf(context.tx, { siteId: row.siteId, responderTeamId: type?.responderTeamId ?? null, lineId: station?.lineId ?? null }, { accounts: true })
      const hears = await officeEarsOf(context, scope, hurt)
      const drafts: Draft[] = []
      const people = [...new Set([...(await context.people()), ...responders])]
      const kindOf = await kindForUsers(context.tx, type?.code ?? row.code, (await placeLocalesOf(context.tx, [row.companyId]))(row.companyId), people)
      const titleFor = (userId: string) => [kindOf(userId), station?.code, hurt ? null : worker?.displayName].filter(Boolean).join(' · ').slice(0, TITLE_MAX)
      for (const userId of people) {
        const reader = await context.reader(userId)
        if (!reader || !hears(reader, userId, responders)) continue
        drafts.push({
          userId,
          category: 'ALERT',
          record: { type: 'FloorRefusedAction', id: payload.refusedId, label: device.name },
          companyId: scope.companyId,
          anchor: `call-not-sent:${payload.refusedId}`,
          messageKey: 'notifications.calls.notSent',
          params: { title: titleFor(userId), time, code: row.code, ...hurtMark(type?.code ?? '') },
          actorId: null,
        })
      }
      return drafts
    },
  },
])
