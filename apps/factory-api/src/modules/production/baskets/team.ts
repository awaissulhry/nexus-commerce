import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { NO_TEAM, NO_TEAM_ORDERS, teamTiles } from '@nexus/factory-domain/production/baskets/board'
// owr-s5-15: the asks the team leader answers are the Ask window's five AND the locked basket's one-tap ask (FLOOR_ALL_ASK_CODES).
import { FLOOR_ALL_ASK_CODES, FLOOR_PROBLEM_CODES, minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
// owr-s5-15 (W-19 (2)): the asks the team leader answers — sent to the Team leader (HelpCall.askTo), or naming nobody and theirs by the code.
import { asksRoutedTo } from '../calls/routing'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { codeWordsOf } from '../calls/store'
import { floorOf, systemView } from '../scans/access'
import { workerNames, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { FLOOR_LEAD, rowOf } from './board'
import { notLeft, stillHere } from './left'
import { shownPictures } from './pictures'
import { basketFacts, ofTeamOrders, onlyTeamBaskets } from './board-store'
import { NO_TEAM_ON_THE_FLOOR } from '../order-teams/no-team'
// owr-s5-19 step 8: the phone's department and the "design changed" notes, as the worker's home reads them (./home.ts).
import { departmentLooks, designNotesOf, designWordsOf, hereOfDevice } from './store'
import { openWorkOfWorkers } from '../terminal/timing'
// S5 N25 + N27: today's gives on the rows, the people and the tiles.
import { givenRowsOf, personDay } from '@nexus/factory-domain/production/dispatch/hand'
import { giveDaysOf, givenSince, givesToday, type GivenSince } from '../dispatch/gives'
// owb-fl-lm4 (S5 LM round): the leader's own "People missing today" and the team's open ask to the office.
import { missingShown } from '@nexus/factory-domain/production/baskets/team-day'
import { missingTodayOf, openTeamAskOf } from './team-day-read'
import { leaderDay } from './leader-day'
import { atTheCheck, namedChecks, RESTRICTED_WITHOUT_TEAM, uncutOf } from './named-checks'
import { namedPackers } from './named-packers'
import { workDayOf } from './work-day'
// owr-s5-6 (F3): the handover note's topics and voice.
import { handoversOf } from './handovers'

/**
 * The team leader's home on a phone (owb- order workflow, S5 fl4 step 1; `_owb-fl-common.md` § 3 "fl2 (built in fl4)"; design
 * P/fsteps.js leaderHome: two parts Baskets · Team, the team's 4 numbers, "For you", the baskets BY ORDER; P/fplus.js whoHas,
 * handCard):
 *
 *   GET /production/baskets/team   floor.lead at the device's site
 *
 *   team        the leader's team: the signed-in worker → their employee → their live TeamMember row as the team's lead at the
 *               site (as floornotes/asks.ts reads a worker's team)
 *   baskets     the bundles of the orders the team has an open OrderTeam row of (a row naming baskets: those only), then those of the
 *               site's orders NO team has (`noTeam`; ../order-teams/no-team.ts NO_TEAM_ON_THE_FLOOR): nobody else hands them out, so
 *               the leader sees and gives them; neither: an honest-empty answer with a sentence, and still the team's people
 *   numbers     Working · Given · Waiting · Late · Problem of the baskets listed (factory-domain production/baskets/board teamTiles;
 *               never one person's count)
 *   forYou      the open problems and asks on the team's baskets and the line's newest handover note; owr-s5-14: only the asks the
 *               team leader answers (askTo TEAM_LEADER), each call's line with its call (code, state, minutes, who asked where the site
 *               names workers), so the leader answers it on the line; owr-s5-19 step 8 (look row W-92; P/fplus.js fnewsList `chg`):
 *               "The design changed" for each of the team's baskets at a step of this phone's department whose work order has the
 *               note (the worker's home's rule, ./home.ts) — the leader's home reads only this read, so she never saw it
 *   people      "Who has what": the team's people and the basket they hold now (the open stretch at its step) — a name only
 *               where the site names workers (scanSubject WORKER); a site that records stations names nobody and holds none
 *               S5 N25 (G7): + the codes they work on and were given today, whether and when they signed in today (never a count)
 *   givenTo     S5 N25 (G1): each row says who it was given to today (a DispatchAssignment of today naming it, or of the whole step it
 *               stands at: dispatch/gives.ts) until they or someone works it to the next step
 *   missing     how many of the team are not signed in on any device now (a number, never who); owb-fl-lm4: the leader's own
 *               number for today once set (TeamDayMissing, − / + on the Team card), with `missingSet`
 *   ask         owb-fl-lm4: the team's open "Ask the office for help" (its kind and when), or null — the card then says
 *               "The office is told" until the office says Done
 *   doneToday   the team's baskets reported at their route's last step today
 *   handovers   what the leader before left for this one, and this leader's own note with when it was read (./handovers.ts): also of a team
 *               that has no line. `handover` is the first of them, as the Team part shows it
 *   handover    the line's newest handover note (today's GET /production/dispatch/handover reads the same rows); owr-s5-6 (F3): with
 *               its topics and its newest voice (an AUDIO file of the note: ./handover-voice-read.ts), never who wrote it; owr-s5-25: of a
 *               shift that has begun (never a row dated ahead of today)
 *
 *   day         the leader's day: the moment of the shift, who is here, what is for today, who could take what waits, what may be late
 *               and what the office answered (./leader-day.ts)
 *
 * Read in the tenant's system view after the floor's checks (the floor role reads no People, OrderTeam or Party).
 *
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, row 17): each row says what the basket is, a changed design and who holds it now
 * (a name only where the site names workers; `mine` for the leader's own); each For-you line carries its basket's picture; each
 * order its group head — the subject (the order request's, as the office's order page says it), the office number and the
 * promised day. No money, no customer name.
 */

/** The team the signed-in worker leads at the device's site now, or null. */
export async function leaderTeam(db: Reader, context: FloorContext, now: Date) {
  const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { employeeId: true } })
  if (!worker?.employeeId) return null
  const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
  const day = new Date(`${businessDate(now, site?.timezone)}T00:00:00.000Z`)
  const lead = await db.teamMember.findFirst({
    where: { employeeId: worker.employeeId, siteId: context.siteId, isLead: true, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE' } },
    orderBy: [{ since: 'desc' }, { id: 'asc' }],
    select: { team: { select: { id: true, name: true, siteId: true, companyId: true, lineId: true, pictureKind: true, pictureIcon: true, pictureColour: true } } },
  })
  return lead?.team ?? null
}

/**
 * owb-fl-lm8 (look row 17): each order's group head — its subject (its first order request's, as the office's order page and the
 * Design desk read it), its office number and its promised day (YYYY-MM-DD). Read in the system view: the floor role reads no order.
 */
export async function orderHeadsOf(db: Reader, salesOrderIds: readonly string[]): Promise<Map<string, { readonly subject: string | null; readonly number: string; readonly due: string | null }>> {
  const ids = [...new Set(salesOrderIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, promiseDate: true, portalOrderRequests: { select: { subject: true }, orderBy: { createdAt: 'asc' }, take: 1 } } })
  return new Map(rows.map((row) => [row.id, { subject: row.portalOrderRequests[0]?.subject?.trim() || null, number: row.number, due: row.promiseDate ? row.promiseDate.toISOString().slice(0, 10) : null }]))
}

/** GET /production/baskets/team. */
export async function teamHome(caller: CommandCaller) {
  const context = floorOf(caller)
  if (!holds(actorOf(context), FLOOR_LEAD)) throw new ForbiddenError("The team's home is the team leader's.", 'La pagina della squadra è del capo squadra.')
  const now = serverClock.now()
  // owr-s5-19 step 8: the department this phone stands in (its pick; a tablet: its station's), read in the floor's own scope as the
  // worker's home reads it.
  const here = await caller.withClient(async (db: Reader) => hereOfDevice(db, context.deviceId, await departmentLooks(db)))
  return systemView(caller).withClient(async (db) => {
    const zero = { working: 0, given: 0, waiting: 0, late: 0, problem: 0 }
    const nothing = { forYou: [], orders: [], people: [], missing: 0, missingSet: false, ask: null, doneToday: 0, handover: null, handovers: { notes: [], mine: null, readAt: null }, more: false, day: null }
    const team = await leaderTeam(db, context, now)
    if (!team) return { team: null, empty: NO_TEAM, numbers: zero, ...nothing }
    const teamLook = { id: team.id, name: team.name, pictureKind: team.pictureKind as string, pictureIcon: team.pictureIcon, pictureColour: team.pictureColour, lineId: team.lineId }
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
    const today = businessDate(now, site?.timezone)
    const work = await workDayOf(db, { siteId: context.siteId, lineId: team.lineId, timezone: site?.timezone ?? null, leaderId: context.actorId, now })
    const dayStart = work.start
    const day = new Date(`${today}T00:00:00.000Z`)

    // owr-s5-25 step 8: the newest note of a shift that has begun, for this leader (./handovers.ts): its line's, or a team's without one; with
    // its topics (each its chip) and its newest voice shared with this site's floor (played on the phone).
    const handovers = await handoversOf(db, { team, siteId: context.siteId, work, leaderId: context.actorId })
    const [left] = handovers.notes
    // The Team part of a line shows its newest note, also the leader's own.
    const note = team.lineId && handovers.mine && (!left || handovers.mine.writtenAt >= left.writtenAt) ? handovers.mine : (left ?? handovers.mine)
    const handover = note ? { id: note.id, shiftDate: note.shiftDate, shiftLabel: note.shiftLabel, topics: note.topics, text: note.text, writtenAt: note.writtenAt, voice: note.voice } : null

    // The team's people and who of them is signed in now.
    const subject = await scanSubjectFor(db, context.siteId)
    const members = await db.teamMember.findMany({ where: { teamId: team.id, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }] }, orderBy: [{ isLead: 'desc' }, { since: 'asc' }, { id: 'asc' }], select: { employeeId: true } })
    const workers = await db.worker.findMany({ where: { siteId: context.siteId, status: 'ACTIVE', employeeId: { in: [...new Set(members.map((member) => member.employeeId))] } }, select: { id: true, employeeId: true } })
    const signedIn = new Set(
      (await db.floorSession.findMany({ where: { siteId: context.siteId, workerId: { in: workers.map((worker) => worker.id) }, endedAt: null, endsAt: { gt: now }, idleExpiresAt: { gt: now } }, select: { workerId: true } })).map((row) => row.workerId),
    )
    // S5 N25 (G7): signed in on a device today (still or not), only where the site names workers.
    const sessionsToday = subject === 'WORKER' ? await db.floorSession.findMany({ where: { siteId: context.siteId, workerId: { in: workers.map((worker) => worker.id) }, OR: [{ startedAt: { gte: dayStart } }, { endedAt: null, endsAt: { gt: now } }] }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], select: { workerId: true, startedAt: true } }) : null
    const cameToday = sessionsToday ? new Set(sessionsToday.map((row) => row.workerId)) : null
    // The first sign-in of today ("signed in 07:58"); a session of before today names no time.
    const firstIn = new Map<string, Date>()
    for (const row of sessionsToday ?? []) if (row.startedAt.getTime() >= dayStart.getTime() && !firstIn.has(row.workerId)) firstIn.set(row.workerId, row.startedAt)
    // One meaning everywhere on the leader's phone: who did not come today. A site that names nobody knows only who is signed in now.
    const counted = workers.filter((worker) => !(cameToday ?? signedIn).has(worker.id)).length
    // owb-fl-lm4: the leader's number for today, once set, in place of the counted one; the team's open ask.
    const missingSetTo = (await missingTodayOf(db, [team.id], today)).get(team.id) ?? (work.day < today ? (await missingTodayOf(db, [team.id], work.day)).get(team.id) : null) ?? null
    const shown = missingShown(missingSetTo, counted)
    const openAsk = await openTeamAskOf(db, team.id)
    const ask = openAsk ? { kind: openAsk.kind, at: toUtcIso(openAsk.at) } : null

    const rows = await db.orderTeam.findMany({ where: { teamId: team.id, endedAt: null }, select: { salesOrderId: true, bundleIds: true } })

    // owr-s5-2 step 5b: read in the system view, so a molded part's profile mark counts.
    const { facts: found, departments, more: moreOwn } = await basketFacts(db, await stillHere(db, { AND: [{ siteId: context.siteId }, ofTeamOrders(rows)] }), now, { profiles: true })
    const reached = await notLeft(db, found, now) // what left the house is nobody's work any more
    // owr-s5-43 step 2 (look F2 (1); NEED TO KNOW; P/floor.js:30 myScope): "My team" holds the team's OWN baskets only — a basket another
    // team's row names (a split) leaves it, though this team's row of the whole order reached it. The numbers, For you, Who has what and
    // Done today are counted from these.
    const own = await onlyTeamBaskets(db, team.id, rows, reached)
    // The baskets of the site's orders no team has: nobody else hands them out.
    const noTeam = await basketFacts(db, await stillHere(db, { siteId: context.siteId, workOrderSize: { salesOrderLine: { is: { order: { is: NO_TEAM_ON_THE_FLOOR } } } } }), now, { profiles: true })
    const nobodys = { ...noTeam, facts: await notLeft(db, noTeam.facts, now) }
    const noTeamOrders = new Set(nobodys.facts.map((fact) => fact.salesOrderId))
    const facts = [...own, ...nobodys.facts]
    const more = moreOwn || nobodys.more
    const pictures = await shownPictures(systemView(caller), db, facts.map((fact) => fact.workOrderSizeId), 'floor')
    // S5 N25 (G1): who each basket was given to today.
    const placed = facts.map((fact) => ({ bundleId: fact.bundleId, workOrderId: fact.workOrderId, operationId: fact.ready ? null : fact.operationId }))
    // After midnight what the night shift was given before it still stands, under what was given since (dispatch/gives.ts giveDays).
    const gives = await givesToday(db, context.siteId, await giveDaysOf(db, context.siteId, now))
    const givenTo = givenRowsOf(gives, placed)
    // The restricted baskets in work: nobody of Quality opens them but who is named (./named-checks.ts). The team's own; and those of an order no team has,
    // which no leader's list shows (the office names its team): here too only the code is said, so that its checks can be named meanwhile.
    const teamless = await basketFacts(db, await stillHere(db, { siteId: context.siteId, workOrderSize: { salesOrderLine: { is: { order: { is: RESTRICTED_WITHOUT_TEAM } } } } }), now)
    const restricted = [...own, ...teamless.facts].filter((fact) => fact.restricted && (!fact.ready || fact.waitsRelease || fact.orderCheck !== null) && !fact.onHold)
    // Of them, those at the final check: at the step, or past it with its order's inspection or its release waiting, or taken past it by hand.
    const checkHere = new Set([...(await atTheCheck(db, restricted)), ...restricted.filter((fact) => fact.waitsRelease || fact.orderCheck !== null || fact.qualitySkipped !== null).map((fact) => fact.bundleId)])
    const toName = await namedChecks(db, { tenantId: context.tenantId, siteId: context.siteId, baskets: [...restricted, ...(await uncutOf(db, { siteId: context.siteId, teamId: team.id }))], checkHere, gives, namesWorkers: subject === 'WORKER', now })
    // The open boxes of restricted orders that nobody is named to pack (./named-packers.ts).
    const toPack = await namedPackers(db, { tenantId: context.tenantId, siteId: context.siteId, teamId: team.id, gives, namesWorkers: subject === 'WORKER', now })
    // S5 N25: since when, and who gave it (the history; a name only where the site names workers).
    const since = subject === 'WORKER' ? await givenSince(db, { siteId: context.siteId, dayStart, given: givenTo }) : new Map<string, GivenSince>()
    // owb-fl-lm8: who holds each basket (a name only where the site names workers) and each order's group head.
    const names = subject === 'WORKER' ? await workerNames(db, [...workers.map((worker) => worker.id), ...facts.map((fact) => fact.workerId), ...[...givenTo.values()].map((row) => row.workerId), ...[...since.values()].map((row) => row.byWorkerId)]) : new Map<string, string>()
    const workerOf = (fact: (typeof facts)[number]) => {
      const name = fact.workerId && fact.state !== 'WAITING' ? (names.get(fact.workerId) ?? null) : null
      return name ? { name, mine: fact.workerId === context.actorId } : null
    }
    const givenNameOf = (bundleId: string) => {
      const row = givenTo.get(bundleId)
      const name = row?.workerId ? (names.get(row.workerId) ?? null) : null
      const when = since.get(bundleId)
      return row && name ? { name, mine: row.workerId === context.actorId, assignmentId: row.id, version: row.version, wholeStep: row.bundleIds.length === 0, at: when ? toUtcIso(when.at) : null, by: when?.byWorkerId ? (names.get(when.byWorkerId) ?? null) : null } : null
    }
    const heads = await orderHeadsOf(db, facts.flatMap((fact) => (fact.salesOrderId ? [fact.salesOrderId] : [])))
    const byOrder = new Map<string | null, typeof facts>()
    for (const fact of facts) byOrder.set(fact.salesOrderId, [...(byOrder.get(fact.salesOrderId) ?? []), fact])
    const orders = [...byOrder.entries()].map(([salesOrderId, baskets]) => ({
      salesOrderId,
      customerCode: baskets[0]?.customerCode ?? null,
      picture: pictures.get(baskets[0]!.workOrderSizeId) ?? null,
      baskets: baskets.filter((fact) => !fact.ready).map((fact) => ({ ...rowOf(fact, pictures, workerOf(fact)), givenTo: givenNameOf(fact.bundleId), due: fact.promised, since: fact.since ? toUtcIso(fact.since) : null })),
      subject: salesOrderId ? (heads.get(salesOrderId)?.subject ?? null) : null,
      number: salesOrderId ? (heads.get(salesOrderId)?.number ?? null) : null,
      due: salesOrderId ? (heads.get(salesOrderId)?.due ?? null) : null,
      noTeam: noTeamOrders.has(salesOrderId),
    }))

    // For you: the open problems and asks on the team's baskets (the leader's), and the line's newest handover note.
    const codeOf = new Map(facts.map((fact) => [fact.bundleId, fact.code]))
    const cellOfBasket = new Map(facts.map((fact) => [fact.bundleId, fact.workOrderSizeId]))
    const pictureOfBasket = (bundleId: string | null) => pictures.get((bundleId && cellOfBasket.get(bundleId)) || '') ?? null
    // owr-s5-14 (look/S5.md W-19; P/fsteps.js fAskCards = fasksFor('leader')): the asks the TEAM LEADER answers; a designer's ask waits on
    // the Design desk, not here. owr-s5-15 (lead 14's yes, W-19 (2)): the asks the worker sent to the Team leader (any of the window's
    // five: HelpCall.askTo) and those that name nobody whose code is the team leader's (every older call; the locked basket's ask).
    const calls = facts.length === 0
      ? []
      : await db.helpCall.findMany({
          where: { bundleId: { in: facts.map((fact) => fact.bundleId) }, status: { in: [...OPEN_CALL_STATUSES] }, OR: [{ type: { code: { in: [...FLOOR_PROBLEM_CODES] } } }, asksRoutedTo('TEAM_LEADER')] },
          orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
          take: 50,
          select: { id: true, bundleId: true, sentAt: true, status: true, escalatedAt: true, workerId: true, type: { select: { code: true } } },
        })
    const words = await codeWordsOf(db, calls.map((call) => call.type.code))
    // owr-s5-14 (P/fsteps.js fAskCards `UI.floorWho === 'name'`): who asked, only where the site names workers (the call carries the
    // worker only then: calls/station.ts namedWorker).
    const askers = subject === 'WORKER' ? await workerNames(db, calls.flatMap((call) => (call.workerId ? [call.workerId] : []))) : new Map<string, string>()
    // owr-s5-19 step 8 (look row W-92; P/fplus.js:109 fnewsList `chg`: `b.stage === UI.dept && chgOpen(b) && maySeeBasket(b)`): "The design
    // changed" for each of the team's baskets at a step of this phone's department whose work order has the floor's note, its words
    // without the prefix (as ./home.ts). No department picked: none (as the worker's home).
    const inDepartment = here.departmentId ? facts.filter((fact) => !fact.ready && fact.department?.id === here.departmentId) : []
    const notes = inDepartment.length > 0 ? await designNotesOf(db, inDepartment.map((fact) => fact.workOrderId), now) : new Map<string, { readonly id: string; readonly text: string; readonly at: Date }>()
    // owr-s5-19 step 12: with the note's id, so the phone hides the line once "Got it" was tapped there (W-82 (1)).
    const changed = inDepartment.flatMap((fact) => {
      const note = notes.get(fact.workOrderId)
      return note ? [{ kind: 'CHANGED_DESIGN' as const, bundleId: fact.bundleId, code: fact.code, words: designWordsOf(note.text), at: toUtcIso(note.at), picture: pictureOfBasket(fact.bundleId), call: null, noteId: note.id }] : []
    })
    // owr-s5-20 step 12 (look W-118 (2); P/fplus.js fCallCards: one problem per basket, as the basket page shows only its newest): ONE red
    // card per basket — its newest open problem (the calls come oldest first); the asks stay one card each.
    const isAsk = (code: string): boolean => (FLOOR_ALL_ASK_CODES as readonly string[]).includes(code)
    const newestProblem = new Map<string, string>()
    for (const call of calls) if (call.bundleId && !isAsk(call.type.code)) newestProblem.set(call.bundleId, call.id)
    const shownCalls = calls.filter((call) => isAsk(call.type.code) || !call.bundleId || newestProblem.get(call.bundleId) === call.id)
    const forYou = [
      ...changed,
      ...shownCalls.map((call) => ({
        kind: ((FLOOR_ALL_ASK_CODES as readonly string[]).includes(call.type.code) ? 'ASK' : 'PROBLEM') as 'ASK' | 'PROBLEM',
        bundleId: call.bundleId,
        code: call.bundleId ? (codeOf.get(call.bundleId) ?? null) : null,
        words: words.get(call.type.code)?.labelEn ?? call.type.code,
        at: toUtcIso(call.sentAt),
        picture: pictureOfBasket(call.bundleId),
        // owr-s5-14 (W-83, W-19; P/fplus.js fCallCards, P/fsteps.js fAskCards): the line's call — the leader answers it on the line
        // (On my way · Solved, I take it · Answered: today's call steps), and the phone says the reason in its language.
        call: {
          callId: call.id,
          typeCode: call.type.code,
          state: call.status,
          minutes: minutesOpen(call.sentAt, now),
          escalated: call.escalatedAt !== null,
          named: call.workerId !== null,
          by: call.workerId ? (askers.get(call.workerId) ?? null) : null,
        },
      })),
      // The leader's own note is no news to them, and one the next leader has read is done.
      ...handovers.notes.filter((one) => !one.mine && one.seenAt === null).map((one) => ({ kind: 'HANDOVER' as const, bundleId: null, code: null, words: one.text ?? one.shiftLabel, at: one.writtenAt, picture: null, call: null, noteId: one.id, noteVersion: one.version })),
    ]

    // Who has what: a name and a basket only where the site names workers (the names read above).
    const heldOf = (workerId: string) => (subject === 'WORKER' ? (facts.find((fact) => fact.workerId === workerId && fact.state !== 'WAITING') ?? null) : null)
    // owr-s5-f3 (look18 N2; P fsteps.js:145 whoHas): a person who holds none of this team's baskets but works ANOTHER team's basket now
    // is not "Free" — `elsewhere`, and that basket is never named (the lead 12-03: no code, no fact; 0103 may be restricted). The worker's
    // own open work at the site (terminal/timing openWorkOf, the rule that refuses a second Start), read in the system view as this read.
    const elsewhere = new Set<string>()
    if (subject === 'WORKER') {
      const ours = new Set(facts.map((fact) => fact.bundleId))
      // gh-s4 (speed sweep S5): every free worker's open work read at once (openWorkOfWorkers), not one worker after another.
      const free = workers.filter((one) => !heldOf(one.id))
      const openOf = await openWorkOfWorkers(db, context.siteId, free.map((worker) => worker.id), now)
      for (const worker of free) {
        const open = openOf.get(worker.id) ?? []
        if (open.some((entry) => !ours.has(entry.bundleId))) elsewhere.add(worker.id)
      }
    }
    // S5 N25 (G7): the codes of each person's day (factory-domain dispatch/hand personDay), never a count.
    const dayBaskets = facts.map((fact) => ({ bundleId: fact.bundleId, code: fact.code, holderId: fact.state === 'WAITING' ? null : fact.workerId, givenTo: givenTo.get(fact.bundleId)?.workerId ?? null }))
    const people = workers.map((worker, index) => {
      const held = heldOf(worker.id)
      const own = subject === 'WORKER' ? personDay(worker.id, dayBaskets, cameToday?.has(worker.id) ?? false) : null
      return {
        key: subject === 'WORKER' ? worker.id : `member-${index + 1}`,
        name: subject === 'WORKER' ? (names.get(worker.id) ?? null) : null,
        holds: held ? { bundleId: held.bundleId, code: held.code } : null,
        elsewhere: elsewhere.has(worker.id),
        working: own ? [...own.working] : [],
        given: own ? [...own.given] : [],
        signedIn: own ? own.signedIn : null,
        signedInAt: firstIn.has(worker.id) ? toUtcIso(firstIn.get(worker.id)!) : null,
      }
    })

    const theDay = await leaderDay(db, {
      team,
      siteId: context.siteId,
      timezone: site?.timezone ?? null,
      today,
      workDay: work.day,
      dayStart,
      shift: work.shift,
      now,
      leaderId: context.actorId,
      deviceId: context.deviceId,
      own,
      namedOnly: checkHere,
      nobodys: nobodys.facts,
      departments,
      ofTeam: { AND: [{ siteId: context.siteId }, ofTeamOrders(rows)] },
      givenTo,
      workers,
      cameToday,
      signedInNow: signedIn,
      missingSet: missingSetTo,
    })

    return {
      team: teamLook,
      empty: facts.length === 0 ? NO_TEAM_ORDERS : null,
      numbers: teamTiles(facts.map((fact) => ({ state: fact.state, late: fact.lateBy !== null, problem: fact.problem !== null, ready: fact.ready, given: givenTo.has(fact.bundleId) }))),
      forYou,
      orders,
      people,
      ...shown,
      ask,
      doneToday: facts.filter((fact) => fact.finishedAt !== null && fact.finishedAt.getTime() >= dayStart.getTime()).length,
      handover,
      handovers,
      more,
      day: { ...theDay, toName: [...toName, ...toPack] },
    }
  })
}
