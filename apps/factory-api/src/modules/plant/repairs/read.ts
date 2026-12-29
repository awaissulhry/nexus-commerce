import type { Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PLANT_REPORT, PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import { actsOf, isOpenRepair, NOTHING_FOUND_CODE, repairStateOf, type RepairState } from '@nexus/factory-domain/plant/repairs/rules'
import { OPEN_JOB_STATUSES, OPEN_REQUEST_STATUSES } from '@nexus/factory-domain/plant/rules'
import { PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { PURCHASING_REQUESTS_ASK } from '@nexus/factory-domain/purchasing/ask-to-buy/permissions'
import { addDays } from '@nexus/factory-domain/planning/buy'
import type { CommandCaller } from '../../../core/command'
import { onItsDay, sitesToday } from '../../../core/today'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { callWall, siteScopeOf } from '../../production/calls/access'
import { CALL_COLUMNS, type CallRow } from '../../production/calls/store'
import { may, officeOf, scopeOf } from '../access'
import { machineWordsFor } from '../said'
import { JOB_COLUMNS, locksOf, namesOf, REQUEST_COLUMNS, workerNamesOf } from '../store'
import { MACHINE_CALLS, rightsOn } from './access'
import { machinesAtBench } from './acts'

/**
 * GET /plant/repairs: every machine that is broken, one row each from "broken" to "works again", and the ones that work again since a few
 * days. A row is a job with the reports it answers, or a report without a job, or a call for help about a machine that nobody made a
 * report of yet (behind the calls' own wall). Read with plant.view over each site.
 *
 * Names: an office person by name; a worker (who reported it, a technician of the floor) only where the site's gate is open, as in every
 * list of the office; else the bench, and `workerHidden`. No money: what the part costs is the buyers' page.
 */

/** The most rows read per kind: the open repairs of a plant are few. */
const MOST = 300
const CHECKS_AHEAD_DAYS = 7

const ROW_REQUEST = {
  ...REQUEST_COLUMNS,
  machine: { select: { id: true, assetNumber: true, make: true, status: true, statusSince: true, classId: true, machineClass: { select: { code: true, labelIt: true, labelEn: true } }, station: { select: { code: true, name: true, line: { select: { code: true, name: true } } } }, workCentre: { select: { code: true, name: true } } } },
} as const satisfies Prisma.MaintenanceRequestSelect
const ROW_JOB = { ...JOB_COLUMNS, machine: ROW_REQUEST.machine } as const satisfies Prisma.MaintenanceJobSelect
type RowRequest = Prisma.MaintenanceRequestGetPayload<{ select: typeof ROW_REQUEST }>
type RowJob = Prisma.MaintenanceJobGetPayload<{ select: typeof ROW_JOB }>

const RANK: Readonly<Record<RepairState, number>> = { CALLED: 1, REPORTED: 1, GOING: 2, WAITS: 3, STOPPED: 4, WORKS: 5 }
const iso = (at: Date | null | undefined) => (at ? toUtcIso(at) : null)
const day = (at: Date | null | undefined) => (at ? at.toISOString().slice(0, 10) : null)

export async function listRepairs(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly doneDays: number }) {
  const context = officeOf(caller)
  const now = new Date()
  const since = new Date(now.getTime() - query.doneDays * 24 * 60 * 60_000)
  return caller.withClient(async (client) => {
    const wall = { AND: [scopeOf(context, PLANT_VIEW), query.siteId ? { siteId: query.siteId } : {}] }
    const jobs: RowJob[] = await client.maintenanceJob.findMany({
      where: { AND: [wall as Prisma.MaintenanceJobWhereInput, { OR: [{ status: { in: [...OPEN_JOB_STATUSES] } }, { status: 'CLOSED', closedAt: { gte: since } }] }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MOST + 1,
      select: ROW_JOB,
    })
    const alone: RowRequest[] = await client.maintenanceRequest.findMany({
      where: { AND: [wall as Prisma.MaintenanceRequestWhereInput, { jobId: null, OR: [{ status: { in: [...OPEN_REQUEST_STATUSES] } }, { status: 'CLOSED', closedAt: { gte: since } }] }] },
      orderBy: [{ reportedAt: 'desc' }, { id: 'desc' }],
      take: MOST + 1,
      select: ROW_REQUEST,
    })
    const answered: RowRequest[] = jobs.length === 0 ? [] : await client.maintenanceRequest.findMany({ where: { jobId: { in: jobs.map((job) => job.id) } }, orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }], select: ROW_REQUEST })
    const callSites = (await client.site.findMany({ where: { AND: [siteScopeOf(context, PRODUCTION_CALLS_VIEW) as Prisma.SiteWhereInput, query.siteId ? { id: query.siteId } : {}] }, select: { id: true, companyId: true } })).filter((site) =>
      may(context, PLANT_VIEW, { companyId: site.companyId, siteId: site.id }),
    )
    const calls: CallRow[] =
      callSites.length === 0
        ? []
        : await client.helpCall.findMany({
            where: { AND: [{ siteId: { in: callSites.map((site) => site.id) }, solvedAt: null, cancelledAt: null, outcomeRecordType: null, type: { is: { kind: { in: [...MACHINE_CALLS] } } } }, callWall(context, PRODUCTION_CALLS_VIEW)] },
            orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
            take: MOST,
            select: CALL_COLUMNS,
          })

    const merged = [...alone, ...answered]
    const siteIds = [...new Set([...jobs, ...merged, ...calls].map((row) => row.siteId))]
    const gates = await workerGatesFor(client, siteIds)
    const siteCodes = new Map((await client.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, code: true } })).map((site) => [site.id, site.code]))
    const users = await namesOf(client, [...merged.flatMap((row) => [row.reportedById, row.onTheWayById]), ...jobs.flatMap((job) => [job.assigneeId, job.handedBackById]), ...calls.map((call) => call.onTheWayById)])
    const workers = await workerNamesOf(client, [
      ...merged.flatMap((row) => gates.at(row.siteId).lookup([row.reportedByWorkerId, row.onTheWayByWorkerId])),
      ...jobs.flatMap((job) => gates.at(job.siteId).lookup([job.assigneeWorkerId, job.handedBackByWorkerId])),
      ...calls.flatMap((call) => gates.at(call.siteId).lookup([call.workerId])),
    ])
    const locks = await locksOf(client, [...new Set([...jobs, ...merged].map((row) => row.machineId))])
    const photos = new Map<string, { fileId: string }[]>()
    if (merged.length > 0) {
      for (const file of await client.storedFile.findMany({ where: { recordType: 'MaintenanceRequest', recordId: { in: merged.map((row) => row.id) }, status: 'AVAILABLE', kind: 'PHOTO' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, recordId: true } })) {
        photos.set(file.recordId, [...(photos.get(file.recordId) ?? []), { fileId: file.id }])
      }
    }
    const asked = jobs.map((job) => job.partRequestId).filter((one): one is string => one !== null)
    const requested = new Map(
      asked.length === 0
        ? []
        : (await client.purchaseRequest.findMany({ where: { id: { in: asked } }, select: { id: true, status: true, needDate: true, purchaseOrderLine: { select: { confirmedDate: true, needDate: true } } } })).map((row) => [row.id, row] as const),
    )
    const inWords = await machineWordsFor(client, context)
    const wordsSaid = (words: string | null) => (words === null ? null : inWords(words))
    const benches = await machinesAtBench(client, calls.filter((call) => !call.standsElsewhere).map((call) => call.stationId))

    const rightsAt = new Map<string, ReturnType<typeof rightsOn>>()
    const rights = (place: { companyId: string; siteId: string }) => {
      const key = `${place.companyId}|${place.siteId}`
      if (!rightsAt.has(key)) rightsAt.set(key, rightsOn(context, place))
      return rightsAt.get(key)!
    }
    /** An office person's name, else a worker's behind the site's gate. */
    const nameAt = (siteId: string, userId: string | null, workerId: string | null) => (userId ? (users.get(userId) ?? null) : gates.at(siteId).name(workerId, workers))

    const ofMachine = (job: RowJob | null, requests: readonly RowRequest[]) => {
      const first = requests[0] ?? null
      const row = (job ?? first)!
      const machine = row.machine
      const going = requests.find((one) => one.onTheWayAt !== null) ?? null
      const state = repairStateOf({ request: going ?? first, job })
      const notSafe = locks.has(row.machineId)
      const begun = job?.startedAt != null
      const doneAt = job?.handedBackAt ?? (job ? null : (first?.closedAt ?? null))
      const mine = (begun ? job.assigneeId : (going?.onTheWayById ?? null)) === context.actorId
      const goingSince = job?.status === 'IN_PROGRESS' ? job.startedAt : (going?.onTheWayAt ?? null)
      const reporter = first ? nameAt(row.siteId, first.reportedById, first.reportedByWorkerId) : null
      const waits = job?.partRequestId ? requested.get(job.partRequestId) : undefined
      const stands = machine.status === 'DOWN' || machine.status === 'DO_NOT_USE'
      return {
        id: row.id,
        companyId: row.companyId,
        siteId: row.siteId,
        siteCode: siteCodes.get(row.siteId) ?? '',
        machine: { id: machine.id, assetNumber: machine.assetNumber, kind: machine.machineClass, make: machine.make, status: machine.status },
        station: machine.station ? { code: machine.station.code, name: machine.station.name } : null,
        line: machine.station?.line ?? null,
        workCentre: machine.workCentre,
        state,
        notSafe,
        standsSince: stands ? iso(machine.statusSince) : null,
        symptom: first?.symptom ? { code: first.symptom.code, labelIt: first.symptom.labelIt, labelEn: first.symptom.labelEn } : null,
        words: wordsSaid(first ? first.description : (job?.problem ?? null)),
        reportedAt: toUtcIso(first?.reportedAt ?? job!.createdAt),
        reportedBy: reporter ?? (first?.station ? `${first.station.code} ${first.station.name}` : null),
        workerHidden: first ? gates.at(row.siteId).hidden(first.reportedByWorkerId) : false,
        otherReports: Math.max(0, requests.length - 1),
        photos: requests.flatMap((one) => photos.get(one.id) ?? []).slice(0, 6),
        who:
          state === 'WORKS' || state === 'STOPPED'
            ? job
              ? nameAt(row.siteId, job.handedBackById, job.handedBackByWorkerId)
              : null
            : begun
              ? nameAt(row.siteId, job.assigneeId, job.assigneeWorkerId)
              : going
                ? nameAt(row.siteId, going.onTheWayById, going.onTheWayByWorkerId)
                : null,
        mine,
        since: iso(state === 'WAITS' ? job!.updatedAt : goingSince),
        waitsFor: state === 'WAITS' ? { part: job!.waitsFor, asked: waits ? { status: waits.status, comesOn: day(waits.purchaseOrderLine?.confirmedDate ?? waits.purchaseOrderLine?.needDate) } : null } : null,
        done: doneAt ? { at: toUtcIso(doneAt), words: job ? job.workDone : (first?.closeNote ?? null), minutes: job?.minutesSpent ?? null, nothingFound: job?.failureCode === NOTHING_FOUND_CODE } : null,
        job: job ? { id: job.id, number: job.number, version: job.version, dueAt: iso(job.dueAt) } : null,
        requestId: first?.id ?? null,
        callId: null,
        machinesThere: [],
        acts: actsOf({ state, hasJob: job !== null, locked: notSafe, mine, goingSince, begun: job?.status === 'IN_PROGRESS', doneAt, toClose: job?.status === 'HANDED_BACK' }, rights(row), now),
      }
    }

    const repairs = [
      ...jobs.slice(0, MOST).map((job) => ofMachine(job, answered.filter((row) => row.jobId === job.id))),
      ...alone.slice(0, MOST).map((request) => ofMachine(null, [request])),
      ...calls.map((call) => {
        const there = benches.filter((machine) => !call.standsElsewhere && machine.stationId === call.stationId)
        const one = there.length === 1 ? there[0]! : null
        const caller_ = gates.at(call.siteId).name(call.workerId, workers)
        return {
          id: call.id,
          companyId: call.station.companyId,
          siteId: call.siteId,
          siteCode: siteCodes.get(call.siteId) ?? '',
          machine: null,
          station: call.standsElsewhere ? null : { code: call.station.code, name: call.station.name },
          line: call.standsElsewhere || !call.line ? null : { code: call.line.code, name: call.line.name },
          workCentre: null,
          state: 'CALLED' as const,
          notSafe: false,
          standsSince: null,
          symptom: null,
          words: call.note,
          reportedAt: toUtcIso(call.sentAt),
          reportedBy: caller_ ?? (call.standsElsewhere ? call.place : `${call.station.code} ${call.station.name}`),
          workerHidden: gates.at(call.siteId).hidden(call.workerId),
          otherReports: 0,
          photos: [],
          who: call.onTheWayById ? (users.get(call.onTheWayById) ?? null) : null,
          mine: call.onTheWayById === context.actorId,
          since: iso(call.onTheWayAt),
          waitsFor: null,
          done: null,
          job: null,
          requestId: null,
          callId: call.id,
          machinesThere: (one ? [one] : there).map((machine) => ({ id: machine.id, assetNumber: machine.assetNumber })),
          acts: actsOf({ state: 'CALLED', hasJob: false, locked: false, mine: false, goingSince: null, begun: false, doneAt: null, toClose: false }, rights({ companyId: call.station.companyId, siteId: call.siteId }), now),
        }
      }),
    ].sort((a, b) => {
      const open = (row: { readonly state: RepairState; readonly notSafe: boolean }) => (isOpenRepair(row.state) && row.notSafe ? 0 : RANK[row.state])
      return open(a) - open(b) || (isOpenRepair(a.state) ? a.reportedAt.localeCompare(b.reportedAt) : (b.done?.at ?? '').localeCompare(a.done?.at ?? '')) || a.id.localeCompare(b.id)
    })

    const machineWall = wall as Prisma.MachineWhereInput
    // The checks of the next days, each on the day it is at its plant.
    const checksAhead = onItsDay<Prisma.MachineCheckPlanWhereInput>(await sitesToday(client, now), (today) => ({ nextDueOn: { lte: new Date(`${addDays(today, CHECKS_AHEAD_DAYS)}T00:00:00.000Z`) } }))
    return {
      asOf: toUtcIso(now),
      repairs,
      more: jobs.length > MOST || alone.length > MOST,
      tiles: {
        locked: await client.machine.count({ where: { AND: [machineWall, { status: { not: 'RETIRED' }, requests: { some: { unsafe: true, signedSafeAt: null } } }] } }),
        inWork: repairs.filter((row) => row.state === 'GOING' || row.state === 'WAITS').length,
        nobodyGoes: repairs.filter((row) => row.state === 'REPORTED' || row.state === 'CALLED').length,
        checksDue: await client.machineCheckPlan.count({ where: { AND: [wall as Prisma.MachineCheckPlanWhereInput, { status: 'ACTIVE' }, checksAhead] } }),
        machinesWork: await client.machine.count({ where: { AND: [machineWall, { status: 'RUNNING' }] } }),
        machines: await client.machine.count({ where: { AND: [machineWall, { status: { not: 'RETIRED' } }] } }),
      },
      may: {
        askToBuy: await mayAnywhere(client, context, PURCHASING_REQUESTS_ASK, query.siteId),
        report: await mayAnywhere(client, context, PLANT_REPORT, query.siteId),
      },
    }
  })
}

/** Does this person hold the right at the site asked, or at one of their sites. */
async function mayAnywhere(client: Parameters<Parameters<CommandCaller['withClient']>[0]>[0], context: ReturnType<typeof officeOf>, permission: typeof PLANT_REPORT | typeof PURCHASING_REQUESTS_ASK, siteId: string | undefined): Promise<boolean> {
  const sites = await client.site.findMany({ where: siteId ? { id: siteId } : {}, select: { id: true, companyId: true } })
  return sites.some((site) => may(context, permission, { companyId: site.companyId, siteId: site.id }))
}

