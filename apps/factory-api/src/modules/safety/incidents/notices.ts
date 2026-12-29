import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { events as floorSyncEvents } from '@nexus/factory-domain/floor-sync/events'
import { ACCIDENT_REPORT_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { incidentEvents } from '@nexus/factory-domain/safety/events'
import { SAFETY_INCIDENTS_MANAGE, SAFETY_INCIDENTS_PEOPLE } from '@nexus/factory-domain/safety/incidents/permissions'
import { HURT_TIMER_KIND, isHurtTimer } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { isRefusedTimer, REFUSED_TIMER_KIND } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { FATAL_OPEN_TIMER_KIND, fatalDueAtOf, KIND_WORDS, reminderHoursOf, type IncidentKind } from '@nexus/factory-domain/safety/incidents/rules'
import { events as timerEvents } from '@nexus/factory-domain/timers/events'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { readerWords } from '../../../platform/notifications/reader-words'
import { placeForUsers } from '../../production/calls/place-words'
import { placeLocalesOf } from '../../production/calls/store'
import { isSaidMistake } from './hurt-calls'
import { questionOf, runsUnwritten } from './owed'
import { firstOfItsPress, stillWaits } from './refused-reports'
import { siteZone } from '../../../core/zones'

/**
 * Who is told about incidents (B-W2b-125; the plan: "an INAIL deadline under 24 hours is never missed"), quiet, each one a
 * role's matter, never a chosen person:
 *
 *   incident.reported   ALERT to the safety roles who keep incidents at the site (safety.incidents.manage) and reach Home:
 *                       "New report INC-…: Hazard". Never the reporter themselves; never who sent one without a name.
 *   timer.fired         an INAIL filing's reminder (platform/timers, key INAIL_FILING_DUE:-24h, :-4h, and at the deadline:
 *                       ./filings.ts sets them when the certificate is recorded): ALERT to the people who keep the filings
 *                       (safety.incidents.people) at the site — "INAIL report for INC-… due by 04/11/2026 09:00", or late —
 *                       while the filing is still DUE with that deadline (filed, not needed or moved: nobody). The words name
 *                       the incident and the time only: never the person, the type or the absence.
 *
 *   floor.action_refused  a report that did not arrive from a tablet or a phone: ALERT to the people who read who was hurt
 *                       (safety.incidents.people) at the site, with the site and the time only; again four hours before
 *                       a day is over and when it is, while it still waits.
 *
 * The bell carries them at once; the person's digest e-mail, when they switched it on, carries ALERTs too.
 */

const reportedSchema = incidentEvents.find((event) => event.type === 'incident.reported')!.payload
const refusedSchema = floorSyncEvents.find((event) => event.type === 'floor.action_refused')!.payload
const timerSchema = timerEvents.find((event) => event.type === 'timer.fired')!.payload

/** A deadline on the clock of the place, as people read it: 04/11/2026 09:00. */
export const deadlineWords = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('it-IT', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(at).replace(',', '')

async function holdersAt(context: RuleContext, permission: Permission, place: { readonly companyId: string; readonly siteId: string }, except: string | null): Promise<string[]> {
  const people: string[] = []
  for (const userId of await context.people()) {
    if (userId === except) continue
    const reader = await context.reader(userId)
    if (reader && holds(reader.actor, HOME_VIEW) && can(reader.actor, permission, place)) people.push(userId)
  }
  return people
}

/** A refused report to who reads who was hurt. The site and a time (when it was sent, or by when it is read): never who, and no device (a phone is called as its person). */
async function refusedDrafts(context: RuleContext, refusedId: string, messageKey: Draft['messageKey'], dueAt: Date | null): Promise<Draft[]> {
  const row = await context.tx.floorRefusedAction.findUnique({ where: { id: refusedId }, select: { companyId: true, siteId: true, deviceTime: true, serverTime: true, site: { select: { name: true, timezone: true } } } })
  if (!row) return []
  const users = await holdersAt(context, SAFETY_INCIDENTS_PEOPLE, row, null)
  return users.map((userId) => ({
    userId,
    category: 'ALERT' as const,
    record: { type: 'FloorRefusedAction', id: refusedId, label: row.site.name },
    companyId: row.companyId,
    anchor: `refused-report:${refusedId}`,
    messageKey,
    params: { title: deadlineWords(dueAt ?? row.deviceTime ?? row.serverTime, row.site.timezone), ...(dueAt ? { dueAt: dueAt.toISOString() } : {}) },
    actorId: null,
  }))
}

export const INCIDENT_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'safety.incidentReported',
    events: ['incident.reported'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = reportedSchema.parse(raw) as { incidentId: string; number: string; kind: IncidentKind }
      const incident = await context.tx.incident.findUnique({ where: { id: payload.incidentId }, select: { companyId: true, siteId: true, status: true, reportedById: true } })
      if (!incident || incident.status !== 'OPEN') return []
      const users = await holdersAt(context, SAFETY_INCIDENTS_MANAGE, incident, incident.reportedById)
      const inWords = await readerWords(context.tx, incident.companyId, users)
      return users.map((userId) => ({
        userId,
        category: 'ALERT' as const,
        record: { type: 'Incident', id: payload.incidentId, label: payload.number },
        companyId: incident.companyId,
        anchor: `incident:${payload.incidentId}`,
        messageKey: 'notifications.safety.incidentReported' as const,
        params: { title: inWords(userId, KIND_WORDS[payload.kind]), kind: payload.kind },
        actorId: incident.reportedById,
      }))
    },
  },
  {
    name: 'safety.inailDue',
    events: ['timer.fired'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = timerSchema.parse(raw) as { timerId: string; timerKey: string; ruleId: string | null; recordType: string; recordId: string }
      const hours = payload.ruleId === null && payload.recordType === 'InailFiling' ? reminderHoursOf(payload.timerKey) : null
      if (hours === null) return []
      const timer = await context.tx.dueTimer.findUnique({ where: { id: payload.timerId }, select: { status: true, dueAt: true } })
      if (!timer || timer.status !== 'FIRED') return []
      const filing = await context.tx.inailFiling.findUnique({ where: { id: payload.recordId }, select: { status: true, dueAt: true, incident: { select: { id: true, number: true, companyId: true, siteId: true } } } })
      if (!filing || filing.status !== 'DUE' || filing.dueAt?.getTime() !== timer.dueAt.getTime()) return []
      const users = await holdersAt(context, SAFETY_INCIDENTS_PEOPLE, filing.incident, null)
      const title = deadlineWords(filing.dueAt!, await siteZone(context.tx, filing.incident.siteId))
      return users.map((userId) => ({
        userId,
        category: 'ALERT' as const,
        record: { type: 'Incident', id: filing.incident.id, label: filing.incident.number },
        companyId: filing.incident.companyId,
        anchor: `inail:${payload.recordId}`,
        messageKey: hours === 0 ? ('notifications.safety.inailLate' as const) : ('notifications.safety.inailDue' as const),
        params: { title, dueAt: filing.dueAt!.toISOString(), hoursBefore: hours },
        actorId: null,
      }))
    },
  },
  {
    // Fatal, or a life in danger, and nobody wrote whose report it is: the 24 hours ring without a filing (./owed.ts keepFatalBell).
    name: 'safety.fatalOpen',
    events: ['timer.fired'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = timerSchema.parse(raw) as { timerId: string; timerKey: string; ruleId: string | null; recordType: string; recordId: string }
      const hours = payload.ruleId === null && payload.recordType === 'Incident' ? reminderHoursOf(payload.timerKey, FATAL_OPEN_TIMER_KIND) : null
      if (hours === null) return []
      const timer = await context.tx.dueTimer.findUnique({ where: { id: payload.timerId }, select: { status: true, dueAt: true } })
      const incident = await context.tx.incident.findUnique({ where: { id: payload.recordId }, select: { id: true, number: true, companyId: true, siteId: true, occurredAt: true } })
      if (!timer || timer.status !== 'FIRED' || !incident || fatalDueAtOf(incident.occurredAt).getTime() !== timer.dueAt.getTime() || !runsUnwritten(await questionOf(context.tx, incident.id))) return []
      const users = await holdersAt(context, SAFETY_INCIDENTS_PEOPLE, incident, null)
      const title = deadlineWords(timer.dueAt, await siteZone(context.tx, incident.siteId))
      return users.map((userId) => ({
        userId,
        category: 'ALERT' as const,
        record: { type: 'Incident', id: incident.id, label: incident.number },
        companyId: incident.companyId,
        anchor: `inail-open:${incident.id}`,
        messageKey: hours === 0 ? ('notifications.safety.fatalOpenLate' as const) : ('notifications.safety.fatalOpen' as const),
        params: { title, dueAt: timer.dueAt.toISOString(), hoursBefore: hours },
        actorId: null,
      }))
    },
  },
  {
    // A call for a hurt person is closed and has no report yet: when it was closed, four hours before the time and at the time (./hurt-calls.ts).
    name: 'safety.hurtCallReport',
    events: ['timer.fired'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = timerSchema.parse(raw) as { timerId: string; timerKey: string; ruleId: string | null; recordType: string; recordId: string }
      if (payload.ruleId !== null || payload.recordType !== 'HelpCall' || !isHurtTimer(payload.timerKey)) return []
      const timer = await context.tx.dueTimer.findUnique({ where: { id: payload.timerId }, select: { status: true, dueAt: true } })
      // The three presses take the call's timers away: a bell that still fires is about a call that waits.
      if (!timer || timer.status !== 'FIRED') return []
      const call = await context.tx.helpCall.findUnique({ where: { id: payload.recordId }, select: { siteId: true, place: true, standsElsewhere: true, station: { select: { companyId: true, name: true, site: { select: { name: true } } } } } })
      if (!call) return []
      const place = { companyId: call.station.companyId, siteId: call.siteId }
      const users = await holdersAt(context, SAFETY_INCIDENTS_MANAGE, place, null)
      const title = deadlineWords(timer.dueAt, await siteZone(context.tx, call.siteId))
      // The place in the language of each one who is told (production/calls/place-words); a call said to be a mistake asks that first.
      const placeOf = await placeForUsers(context.tx, call.standsElsewhere ? call.place : null, place.companyId, (await placeLocalesOf(context.tx, [place.companyId]))(place.companyId), users)
      const mistake = await isSaidMistake(context.tx, payload.recordId)
      return users.map((userId) => ({
        userId,
        category: 'ALERT' as const,
        // Where it was: never who called.
        record: { type: 'HelpCall', id: payload.recordId, label: (call.standsElsewhere ? placeOf(userId).place : call.station.name) ?? call.station.site.name },
        companyId: place.companyId,
        anchor: `hurt-call:${payload.recordId}`,
        messageKey: mistake ? (payload.timerKey === HURT_TIMER_KIND ? ('notifications.safety.hurtCallMistakeLate' as const) : ('notifications.safety.hurtCallMistake' as const)) : payload.timerKey === HURT_TIMER_KIND ? ('notifications.safety.hurtCallLate' as const) : ('notifications.safety.hurtCallReport' as const),
        params: { title, dueAt: timer.dueAt.toISOString() },
        actorId: null,
      }))
    },
  },
  {
    // A report was refused on its way from a tablet or a phone: nobody of the floor can repair it, and a person may be hurt (./refused-reports.ts).
    // Once per press, however often the device sends it again.
    name: 'safety.reportRefused',
    events: ['floor.action_refused'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = refusedSchema.parse(raw) as { refusedId: string; kind: string }
      if (payload.kind !== ACCIDENT_REPORT_KIND || !(await firstOfItsPress(context.tx, payload.refusedId)) || !(await stillWaits(context.tx, payload.refusedId))) return []
      return refusedDrafts(context, payload.refusedId, 'notifications.safety.reportRefused', null)
    },
  },
  {
    // It still waits: four hours before its time, and at its time.
    name: 'safety.refusedReportWaits',
    events: ['timer.fired'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = timerSchema.parse(raw) as { timerId: string; timerKey: string; ruleId: string | null; recordType: string; recordId: string }
      if (payload.ruleId !== null || payload.recordType !== 'FloorRefusedAction' || !isRefusedTimer(payload.timerKey)) return []
      const timer = await context.tx.dueTimer.findUnique({ where: { id: payload.timerId }, select: { status: true, dueAt: true } })
      if (!timer || timer.status !== 'FIRED' || !(await stillWaits(context.tx, payload.recordId))) return []
      return refusedDrafts(context, payload.recordId, payload.timerKey === REFUSED_TIMER_KIND ? 'notifications.safety.reportRefusedLate' : 'notifications.safety.reportRefusedDue', timer.dueAt)
    },
  },
])
