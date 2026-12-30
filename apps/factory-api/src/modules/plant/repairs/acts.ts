import type { Prisma } from '@nexus/factory-db'
import { said, ConflictError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { PLANT_JOBS_MANAGE, PLANT_REPORT, PLANT_REQUESTS_TRIAGE, PLANT_SIGN_SAFE } from '@nexus/factory-domain/plant/permissions'
import { callWords, doneWords, NOTHING_FOUND_CODE, openAgainRefusal, REPAIR_LIMITS, repairRefusal, repairStateOf, takeBackRefusal, type RepairFound } from '@nexus/factory-domain/plant/repairs/rules'
import { defaultJobType, defaultPriority, jobMoveRefusal, OPEN_JOB_STATUSES, OPEN_REQUEST_STATUSES, problemOf, triageRefusal, type JobStatus, type MachineStatus, type RequestStatus } from '@nexus/factory-domain/plant/rules'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { mayCall } from '../../production/calls/access'
import { stepInCommand as callStepInCommand } from '../../production/calls/station'
import { lockCall, scopeOfCall, type CallRow } from '../../production/calls/store'
import { bodyIssue, may, officeOf, refused } from '../access'
import { moveJobInCommand } from '../jobs/jobs'
import { assignedEvent, makeJobInCommand, type Assignee } from '../making'
import { stepInCommand as requestStepInCommand } from '../requests/depth'
import { acknowledged, reportInCommand, signSafeInCommand, triagedInCommand } from '../requests/requests'
import { lockJob, lockMachine, lockRequest, locksOf, moveMachine, readRequest, type JobRow, type MachineRow, type RequestRow } from '../store'
import { findRepair, repairToWork, type KnownRepair } from './access'

/**
 * The presses of a repair, each ONE command (office; plant.jobs.work, and the right of every step it takes: nobody gets a new one):
 *
 *   go           "I go": the report is seen and somebody is on the way; a job that was made already starts, given to who goes. A call for
 *                help about a machine becomes the machine's report first (the one who called reported it) and is answered in the same press
 *   notGoing     the way back (rules.ts takeBackRefusal): nobody is on the way; the "seen" of the same press goes too, so the report
 *                escalates again; a start goes back with the machine's state before it
 *   wait         it waits for a part: which one, and the request to buy it when one was made (also later, while it waits). A report
 *                without a job gets its job here
 *   partHere     the part came: back to work
 *   works        "It works again": the job is made when there was none, started, signed safe when the machine was marked unsafe (the
 *                technician's fresh code, with what they checked: H1, never skipped), handed back running and closed; the call for help
 *                it began with is solved. The minutes are the server's
 *   openAgain    the same repair again, also after it was closed (seven days)
 *
 * One lock order: the machine, its job, its reports by id, then the call. The state is read again under the locks: a repair that went on
 * since the page was read answers in words.
 */

interface Held {
  readonly machine: MachineRow
  readonly job: JobRow | null
  readonly requests: readonly RequestRow[]
}

/** The repair with its rows locked, read again (its job may have been made since the page was read). */
async function hold(tools: CommandTools, context: OfficeContext, known: KnownRepair): Promise<Held> {
  const { tx } = tools
  const machine = (await lockMachine(tx, context, known.machineId!))!
  const now = (await findRepair(tx, known.job?.id ?? known.requests[0]!.id))!
  const job = now.job ? await lockJob(tx, now.job.id) : null
  const requests: RequestRow[] = []
  for (const id of now.requests.map((row) => row.id).sort()) requests.push((await lockRequest(tx, id))!)
  requests.sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime() || (a.id < b.id ? -1 : 1))
  return { machine, job, requests }
}

const goingOf = (requests: readonly RequestRow[]): RequestRow | null => requests.find((row) => row.onTheWayAt !== null) ?? requests[0] ?? null
export const stateOf = (held: Pick<Held, 'job' | 'requests'>) => repairStateOf({ request: goingOf(held.requests), job: held.job })
const answer = (held: Pick<Held, 'job' | 'requests' | 'machine'>) => ({ repairId: held.job?.id ?? held.requests[0]!.id, machineId: held.machine.id, jobNumber: held.job?.number ?? null })

const NOT_NOW = (what: string) => repairRefusal('REPAIR_NOT_NOW', what, said('Read it again.', 'Leggi di nuovo.'))

/** What a repair's own audit rows are called; the job's earlier state is kept there for the way back. */
const GO = 'plant.goToRepair' as const

/** Who goes does the repair (their right to work on machines there is asked before every press). */
const meOf = (context: OfficeContext): Assignee => ({ assigneeId: context.actorId, assigneeWorkerId: null })

async function goInCommand(tools: CommandTools, context: OfficeContext, held: Held): Promise<void> {
  const { tx, now } = tools
  const { machine, job } = held
  for (const request of held.requests) if (request.onTheWayAt === null) await requestStepInCommand(tools, context, machine, request, 'ON_THE_WAY')
  if (!job) return
  const scope = { companyId: job.companyId, siteId: job.siteId }
  tools.audit({ action: GO, recordType: 'MaintenanceJob', recordId: job.id, ...scope, before: { status: job.status, assigneeId: job.assigneeId, assigneeWorkerId: job.assigneeWorkerId }, after: { startedAt: now.toISOString() } })
  if (job.assigneeId !== context.actorId) {
    const me = meOf(context)
    await tx.maintenanceJob.update({ where: { id: job.id }, data: { ...me, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    assignedEvent(tools, { id: job.id, number: job.number, machineId: job.machineId, ...scope }, me, context.actorId)
  }
  await moveJobInCommand(tools, context, machine, job, 'start', {})
}

/** POST /plant/repairs/:repairId/go. */
export async function go(caller: CommandCaller, repairId: string, body: { readonly machineId?: string | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  if (known.call) return goToCall(caller, context, known.call, body, idempotencyKey)
  const { result, replayed } = await command(caller, { name: GO, idempotencyKey, input: { repairId } }, async (tools) => {
    const held = await hold(tools, context, known)
    if (stateOf(held) !== 'REPORTED') refused(NOT_NOW(said(`Somebody answers machine ${held.machine.assetNumber} already.`, `Alla macchina ${held.machine.assetNumber} risponde già qualcuno.`)))
    await goInCommand(tools, context, held)
    return answer(held)
  })
  return { ...result, replayed }
}

/** The machines a call may be about: those that stand at its bench now. */
export async function machinesAtBench(client: Pick<CommandTools['tx'], 'machine'>, stationIds: readonly string[]) {
  if (stationIds.length === 0) return []
  return client.machine.findMany({ where: { stationId: { in: [...stationIds] }, status: { not: 'RETIRED' } }, orderBy: [{ assetNumber: 'asc' }], select: { id: true, assetNumber: true, stationId: true, siteId: true } })
}

/** "I go" on a call for help: the machine's report (or the repair it has already), the call answered and somebody on the way, together. */
async function goToCall(caller: CommandCaller, context: OfficeContext, call: CallRow, body: { readonly machineId?: string | undefined }, idempotencyKey?: string) {
  if (!mayCall(context, PRODUCTION_CALLS_ANSWER, call)) throw new ForbiddenError('Calls for help are answered by who may answer them.', 'Alle chiamate risponde chi può rispondere.')
  const place = scopeOfCall(call)
  if (!may(context, PLANT_REPORT, place)) throw new ForbiddenError('A machine is reported by who may report it.', 'Una macchina la segnala chi può segnalarla.')
  const standing = await caller.withClient((client) => machinesAtBench(client, call.standsElsewhere ? [] : [call.stationId]))
  const picked = body.machineId ? await caller.withClient((client) => client.machine.findUnique({ where: { id: body.machineId! }, select: { id: true, siteId: true, status: true } })) : null
  if (body.machineId && (!picked || picked.siteId !== call.siteId || picked.status === 'RETIRED')) throw bodyIssue('machineId', said('Not a machine in use at the place of the call.', 'Non è una macchina in uso nel posto della chiamata.'))
  const machineId = picked?.id ?? (standing.length === 1 ? standing[0]!.id : null)
  if (!machineId) return refused(repairRefusal('REPAIR_WHICH_MACHINE', standing.length === 0 ? 'No machine is registered at this bench.' : 'More than one machine stands at this bench.', said('Pick the machine the call is about.', 'Scegli la macchina di cui parla la chiamata.')))
  const { result, replayed } = await command(caller, { name: 'plant.goToMachineCall', idempotencyKey, input: { callId: call.id, ...body } }, async (tools) => {
    const { tx, now } = tools
    const machine = (await lockMachine(tx, context, machineId))!
    // The repair the machine has already takes the call; else the call becomes its report.
    const openJob = await tx.maintenanceJob.findFirst({ where: { machineId, status: { in: OPEN_JOB_STATUSES.filter((status) => status !== 'HANDED_BACK') } }, orderBy: [{ createdAt: 'desc' }], select: { id: true } })
    const openRequest = openJob ? null : await tx.maintenanceRequest.findFirst({ where: { machineId, status: { in: [...OPEN_REQUEST_STATUSES] } }, orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }], select: { id: true } })
    const existing = openJob ?? openRequest
    const reported = existing
      ? existing.id
      : (
          await reportInCommand(tools, context, machine, {
            description: callWords(call.type.kind === 'MAINTENANCE' ? 'maintenance' : 'a machine', call.note),
            unsafe: false,
            down: false,
            deviceStationId: null,
            calledBy: { workerId: call.workerId, stationId: call.stationId },
          })
        ).id
    const held = await hold(tools, context, (await findRepair(tx, reported))!)
    if (stateOf(held) === 'REPORTED') await goInCommand(tools, context, held)
    const locked = (await lockCall(tx, call.id))!
    if (locked.outcomeRecordType) throw new ConflictError('This call was answered meanwhile: read it again.', 'A questa chiamata ha già risposto qualcuno: leggila di nuovo.')
    const [recordType, recordId] = openJob ? (['MaintenanceJob', openJob.id] as const) : (['MaintenanceRequest', reported] as const)
    await tx.helpCall.update({ where: { id: call.id }, data: { outcomeRecordType: recordType, outcomeRecordId: recordId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'production.nameCallOutcome', recordType: 'HelpCall', recordId: call.id, ...place, before: { outcomeRecordType: null, outcomeRecordId: null }, after: { outcomeRecordType: recordType, outcomeRecordId: recordId } })
    tools.emit({ type: 'help_call.changed', subject: call.id, ...place, payload: { callId: call.id, stationId: call.stationId, lineId: call.lineId, change: 'OUTCOME', outcomeRecordType: recordType } })
    if (locked.onTheWayAt === null) await callStepInCommand(tools, call.id, 'ON_THE_WAY', { at: now, takerId: context.actorId, actor: 'RESPONDER' })
    return answer(held)
  })
  return { ...result, replayed }
}

/** POST /plant/repairs/:repairId/not-going. */
export async function notGoing(caller: CommandCaller, repairId: string, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  if (known.call) refused(NOT_NOW(said('Nobody is on the way to this machine now.', 'Ora nessuno sta andando a questa macchina.')))
  const { result, replayed } = await command(caller, { name: 'plant.notGoing', idempotencyKey, input: { repairId } }, async (tools) => {
    const { tx, now } = tools
    const held = await hold(tools, context, known)
    const { machine, job, requests } = held
    const mineToGo = requests.filter((row) => row.onTheWayAt !== null && row.onTheWayById === context.actorId)
    const begun = job?.status === 'IN_PROGRESS'
    const refusal = takeBackRefusal({ state: stateOf(held), mine: mineToGo.length > 0 || job?.assigneeId === context.actorId, begun, goingSince: begun ? job.startedAt : (goingOf(requests)?.onTheWayAt ?? null) }, now)
    if (refusal) refused(refusal)
    for (const request of mineToGo) {
      const scope = { companyId: request.companyId, siteId: request.siteId }
      // One press said "seen" and "I go": both go back, and the report escalates again when nobody answers.
      const seenToo = request.status === 'ACKNOWLEDGED' && request.acknowledgedAt?.getTime() === request.onTheWayAt!.getTime() && request.acknowledgedById === context.actorId
      const data: Prisma.MaintenanceRequestUncheckedUpdateInput = { onTheWayAt: null, onTheWayById: null, onTheWayByWorkerId: null, ...(seenToo ? { status: 'NEW', acknowledgedAt: null, acknowledgedById: null } : {}) }
      await tx.maintenanceRequest.update({ where: { id: request.id }, data: { ...data, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'plant.notGoing', recordType: 'MaintenanceRequest', recordId: request.id, ...scope, before: { status: request.status, onTheWayAt: request.onTheWayAt!.toISOString() }, after: { status: seenToo ? 'NEW' : request.status, onTheWayAt: null } })
      tools.emit({ type: 'maintenance_request.progressed', subject: request.id, ...scope, payload: { requestId: request.id, machineId: machine.id, assetNumber: machine.assetNumber, step: 'NOT_ON_THE_WAY', by: 'OFFICE' } })
    }
    if (begun) await startTakenBack(tools, machine, job)
    return answer(held)
  })
  return { ...result, replayed }
}

/** A start taken back: the job to do again as it was, and the machine in the state it had before the start. */
async function startTakenBack(tools: CommandTools, machine: MachineRow, job: JobRow): Promise<void> {
  const { tx, now } = tools
  const scope = { companyId: job.companyId, siteId: job.siteId }
  const went = await tx.auditLog.findFirst({ where: { recordType: 'MaintenanceJob', recordId: job.id, action: GO }, orderBy: [{ at: 'desc' }], select: { before: true } })
  const before = (went?.before ?? {}) as { status?: string; assigneeId?: string | null; assigneeWorkerId?: string | null }
  const to = before.status === 'PLANNED' ? 'PLANNED' : 'NEW'
  await tx.maintenanceJob.update({
    where: { id: job.id },
    data: { status: to, startedAt: null, ...(went ? { assigneeId: before.assigneeId ?? null, assigneeWorkerId: before.assigneeWorkerId ?? null } : {}), version: { increment: 1 }, updatedAt: now },
    select: { id: true },
  })
  tools.audit({ action: 'plant.notGoing', recordType: 'MaintenanceJob', recordId: job.id, ...scope, before: { status: job.status, startedAt: job.startedAt!.toISOString() }, after: { status: to, startedAt: null } })
  tools.emit({ type: 'maintenance_job.moved', subject: job.id, ...scope, payload: { jobId: job.id, number: job.number, machineId: job.machineId, move: 'takeBack', from: job.status as JobStatus, to, machineAfter: null, by: 'OFFICE' } })
  if (machine.status !== 'UNDER_MAINTENANCE' || machine.statusSince.getTime() !== job.startedAt!.getTime()) return
  // The history's newest rows: the start itself, and how the machine stood before it (with its reason).
  const events = await tx.machineStatusEvent.findMany({ where: { machineId: machine.id }, orderBy: [{ at: 'desc' }], take: 2, select: { fromStatus: true, toStatus: true, reason: true } })
  const was = (events[0]?.fromStatus ?? 'DOWN') as MachineStatus
  await moveMachine(tools, machine, was, { reason: events[1]?.reason ?? null, cause: 'JOB', recordType: 'MaintenanceJob', recordId: job.id, by: 'OFFICE' })
}

/** The repair's job: the one it has, else made of its reports in the same command (the right to triage asked by the caller). */
async function jobOf(tools: CommandTools, context: OfficeContext, held: Held): Promise<JobRow> {
  const { tx, now } = tools
  const { machine, requests } = held
  if (held.job) return held.job
  const first = requests[0]!
  const unsafe = requests.some((row) => row.unsafe && row.signedSafeAt === null)
  for (const request of requests) {
    const refusal = triageRefusal({ request: { status: request.status as RequestStatus, unsafe: request.unsafe, signedSafe: request.signedSafeAt !== null }, assetNumber: machine.assetNumber }, 'job')
    if (refusal) refused(refusal)
  }
  const made = await makeJobInCommand(tools, {
    machine,
    type: defaultJobType(first.unsafe),
    source: 'REQUEST',
    problem: problemOf(first.symptom?.labelEn ?? null, first.description),
    symptomId: first.symptomId,
    priority: defaultPriority({ unsafe, down: machine.status === 'DOWN' }),
    assignee: meOf(context),
    dueAt: null,
    plan: false,
    requestIds: requests.map((row) => row.id),
    createdById: context.actorId,
  })
  for (const request of requests) await triagedInCommand(tools, request, machine, 'job', { status: 'JOB_MADE', jobId: made.id, ...acknowledged(request, context, now) })
  return (await lockJob(tx, made.id))!
}

/** The job in work: started when it was not, from when the technician said "I go". */
async function inWork(tools: CommandTools, context: OfficeContext, machine: MachineRow, job: JobRow, requests: readonly RequestRow[]): Promise<JobRow> {
  if (job.status === 'IN_PROGRESS') return job
  const since = requests.map((row) => row.onTheWayAt).filter((at): at is Date => at !== null).sort((a, b) => a.getTime() - b.getTime())[0]
  await moveJobInCommand(tools, context, machine, job, 'start', {}, { startedAt: since })
  return (await lockJob(tools.tx, job.id))!
}

function assertMayMake(context: OfficeContext, known: KnownRepair): void {
  if (!known.job && !may(context, PLANT_REQUESTS_TRIAGE, known)) throw new ForbiddenError('A repair is made of a report by who may answer the reports.', 'Da una segnalazione fa una riparazione chi può rispondere alle segnalazioni.')
}

/** POST /plant/repairs/:repairId/wait. */
export async function wait(caller: CommandCaller, repairId: string, body: { readonly part: string; readonly partRequestId?: string | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  if (known.call) refused(NOT_NOW(said('Say first that you go: the call becomes the repair of its machine.', 'Prima di’ che vai tu: la chiamata diventa la riparazione della sua macchina.')))
  assertMayMake(context, known)
  if (body.partRequestId) {
    const asked = await caller.withClient((client) => client.purchaseRequest.findUnique({ where: { id: body.partRequestId! }, select: { companyId: true, siteId: true } }))
    if (!asked || asked.companyId !== known.companyId || asked.siteId !== known.siteId) throw bodyIssue('partRequestId', said('Not a request to buy for this place.', 'Non è una richiesta di acquisto per questo posto.'))
  }
  const { result, replayed } = await command(caller, { name: 'plant.repairWaits', idempotencyKey, input: { repairId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const held = await hold(tools, context, known)
    const state = stateOf(held)
    if (state === 'WORKS' || state === 'STOPPED') refused(NOT_NOW(said('This repair is finished.', 'Questa riparazione è finita.')))
    let job = await jobOf(tools, context, held)
    // One that waits already keeps waiting: only the part, and the request to buy it, are written.
    if (state !== 'WAITS') {
      job = await inWork(tools, context, held.machine, job, held.requests)
      await moveJobInCommand(tools, context, (await lockMachine(tx, context, held.machine.id))!, job, 'wait', {})
    }
    await tx.maintenanceJob.update({ where: { id: job.id }, data: { waitsFor: body.part.trim(), partRequestId: body.partRequestId ?? null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'plant.repairWaits', recordType: 'MaintenanceJob', recordId: job.id, companyId: job.companyId, siteId: job.siteId, before: { waitsFor: job.waitsFor, partRequestId: job.partRequestId }, after: { waitsFor: body.part.trim(), partRequestId: body.partRequestId ?? null } })
    return answer({ ...held, job })
  })
  return { ...result, replayed }
}

/** POST /plant/repairs/:repairId/part-here. */
export async function partHere(caller: CommandCaller, repairId: string, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  const { result, replayed } = await command(caller, { name: 'plant.partHere', idempotencyKey, input: { repairId } }, async (tools) => {
    if (!known.job) return refused(NOT_NOW(said('This repair waits for no part.', 'Questa riparazione non aspetta nessun pezzo.')))
    const held = await hold(tools, context, known)
    if (stateOf(held) !== 'WAITS') refused(NOT_NOW(said('This repair waits for no part.', 'Questa riparazione non aspetta nessun pezzo.')))
    await moveJobInCommand(tools, context, held.machine, held.job!, 'start', {})
    return answer(held)
  })
  return { ...result, replayed }
}

export interface WorksBody {
  readonly found: RepairFound
  readonly done?: string | undefined
  /** What was checked before the signature: only for a machine that was marked unsafe, and then never left out. */
  readonly checked?: string | undefined
}

/** POST /plant/repairs/:repairId/works-again. `sign`: the technician's fresh code, asked only when the machine was marked unsafe. */
export async function worksAgain(caller: CommandCaller, repairId: string, body: WorksBody, sign: () => void | Promise<void>, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  if (known.call) refused(NOT_NOW(said('Say first that you go: the call becomes the repair of its machine.', 'Prima di’ che vai tu: la chiamata diventa la riparazione della sua macchina.')))
  assertMayMake(context, known)
  const toSign = known.requests.filter((row) => row.unsafe && row.signedSafeAt === null)
  const signs = toSign.length > 0
  if (signs) {
    if (!may(context, PLANT_SIGN_SAFE, known)) throw new ForbiddenError('Only a technician signs a machine safe again.', 'Solo un tecnico firma che una macchina è di nuovo sicura.')
    if ((body.checked?.trim().length ?? 0) < REPAIR_LIMITS.checkedMin) throw bodyIssue('checked', said('This machine was marked unsafe: write what you checked before you sign.', 'Questa macchina è segnata come non sicura: scrivi che cosa hai controllato prima di firmare.'))
    await sign()
  }
  const { result, replayed } = await command(caller, { name: 'plant.repairWorks', idempotencyKey, input: { repairId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const held = await hold(tools, context, known)
    const state = stateOf(held)
    if (state === 'WORKS' || state === 'STOPPED') refused(NOT_NOW(said('This repair is finished already.', 'Questa riparazione è già finita.')))
    const unsafeNow = held.requests.filter((row) => row.unsafe && row.signedSafeAt === null)
    if (unsafeNow.some((row) => !toSign.some((one) => one.id === row.id))) refused(NOT_NOW(said(`Machine ${held.machine.assetNumber} was marked unsafe a moment ago.`, `La macchina ${held.machine.assetNumber} è stata segnata come non sicura un momento fa.`)))
    let job = await jobOf(tools, context, held)
    job = await inWork(tools, context, held.machine, job, held.requests)
    for (const request of unsafeNow) await signSafeInCommand(tools, context, (await lockMachine(tx, context, held.machine.id))!, (await readRequest(tx, request.id))!, { note: body.checked!.trim() })
    const machine = (await lockMachine(tx, context, held.machine.id))!
    if ((await locksOf(tx, [machine.id])).has(machine.id)) {
      refused(repairRefusal('REPAIR_OTHER_LOCK', `Another report says that machine ${machine.assetNumber} is not safe: it does not run again before that one is answered.`, 'Answer the other report of this machine too.'))
    }
    const early = jobMoveRefusal({ job: { number: job.number, status: job.status as JobStatus }, machine: { assetNumber: machine.assetNumber, status: machine.status as MachineStatus, locked: false }, floor: false, ownership: 'MINE', machineAfter: 'RUNNING' }, 'handBack')
    if (early) refused(early)
    await moveJobInCommand(tools, context, machine, job, 'handBack', { workDone: doneWords(body.found, body.done), machineAfter: 'RUNNING', failureCode: body.found === 'NOTHING_FOUND' ? NOTHING_FOUND_CODE : null })
    if (may(context, PLANT_JOBS_MANAGE, known)) await moveJobInCommand(tools, context, (await lockMachine(tx, context, machine.id))!, (await lockJob(tx, job.id))!, 'close', {})
    await callsSolved(tools, context, [job.id, ...held.requests.map((row) => row.id)], doneWords(body.found, body.done), now)
    return answer({ ...held, job })
  })
  return { ...result, replayed }
}

/** The calls for help this repair answered are solved with it, where the caller may answer calls. */
async function callsSolved(tools: CommandTools, context: OfficeContext, recordIds: readonly string[], words: string, now: Date): Promise<void> {
  const open = await tools.tx.helpCall.findMany({ where: { outcomeRecordId: { in: [...recordIds] }, solvedAt: null, cancelledAt: null }, orderBy: [{ id: 'asc' }], select: { id: true } })
  for (const { id } of open) {
    const call = (await lockCall(tools.tx, id))!
    if (call.solvedAt || call.cancelledAt || !mayCall(context, PRODUCTION_CALLS_ANSWER, call)) continue
    await callStepInCommand(tools, id, 'SOLVED', { at: now, takerId: context.actorId, actor: 'RESPONDER', resolutionCode: 'FIXED', resolutionNote: words.slice(0, 500) })
  }
}

/** POST /plant/repairs/:repairId/open-again. */
export async function openAgain(caller: CommandCaller, repairId: string, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = await repairToWork(caller, context, repairId)
  const { result, replayed } = await command(caller, { name: 'plant.openRepairAgain', idempotencyKey, input: { repairId } }, async (tools) => {
    if (known.call) return refused(NOT_NOW(said('This call is still open.', 'Questa chiamata è ancora aperta.')))
    const held = await hold(tools, context, known)
    const { machine, job } = held
    const refusal = openAgainRefusal({ state: stateOf(held), hasJob: job !== null, doneAt: job?.closedAt ?? job?.handedBackAt ?? held.requests[0]?.closedAt ?? null }, tools.now)
    if (refusal) refused(refusal)
    if (machine.status === 'RETIRED') refused(NOT_NOW(said(`Machine ${machine.assetNumber} is out of use: take it back in use first.`, `La macchina ${machine.assetNumber} è fuori uso: prima rimettila in uso.`)))
    await moveJobInCommand(tools, context, machine, job!, 'reopen', {}, { closedToo: true })
    return answer(held)
  })
  return { ...result, replayed }
}
