/**
 * A repair is ONE record from "broken" to "works again": the report of a machine and the job made of it, or a job made without a
 * report, or a call for help about a machine that nobody has written down yet. This file says where a repair stands, what the next
 * press is, and why a press is refused. Pure.
 *
 *   CALLED     somebody at a bench called for help with a machine; no report names the machine yet
 *   REPORTED   the machine is reported and nobody goes there yet
 *   GOING      a technician is on the way or works on it
 *   WAITS      the repair waits for a part
 *   STOPPED    handed back, but the machine stays out of use
 *   WORKS      the machine works again (or the report was closed without a repair)
 *
 * Nothing here loosens the law (D.Lgs. 81/2008 art. 71): a machine that was marked unsafe works again only with a technician's signature.
 */

export const REPAIR_STATES = ['CALLED', 'REPORTED', 'GOING', 'WAITS', 'STOPPED', 'WORKS'] as const
export type RepairState = (typeof REPAIR_STATES)[number]

/** Repairs somebody still has to do something about. */
export const OPEN_REPAIR_STATES = ['CALLED', 'REPORTED', 'GOING', 'WAITS'] as const satisfies readonly RepairState[]
export const isOpenRepair = (state: RepairState): boolean => (OPEN_REPAIR_STATES as readonly string[]).includes(state)

export interface RepairFacts {
  readonly request: { readonly status: string; readonly onTheWayAt: Date | null } | null
  readonly job: { readonly status: string; readonly machineAfter: string | null } | null
}

/** Where a repair stands. The job says it once there is one; before that the report. */
export function repairStateOf(facts: RepairFacts): RepairState {
  const { job, request } = facts
  if (job) {
    if (job.status === 'WAITING_PARTS') return 'WAITS'
    if (job.status === 'IN_PROGRESS') return 'GOING'
    if (job.status === 'HANDED_BACK' || job.status === 'CLOSED') return job.machineAfter === 'RUNNING' ? 'WORKS' : 'STOPPED'
    return request?.onTheWayAt ? 'GOING' : 'REPORTED'
  }
  if (request && request.status === 'CLOSED') return 'WORKS'
  return request?.onTheWayAt ? 'GOING' : 'REPORTED'
}

export const REPAIR_ACTS = ['GO', 'NOT_GOING', 'WORKS', 'WAIT', 'PART_HERE', 'CLOSE', 'OPEN_AGAIN'] as const
export type RepairAct = (typeof REPAIR_ACTS)[number]

/** How long after the start one press takes "I go" back once the repair has begun, and how long a finished repair opens again. */
export const REPAIR_LIMITS = Object.freeze({ takeBackMinutes: 10, openAgainDays: 7, part: 200, done: 1500, checked: 1500, checkedMin: 3 })

export interface RepairRights {
  /** Works on machines (the technician). */
  readonly work: boolean
  /** Makes a repair job of a report. */
  readonly triage: boolean
  /** Signs a machine safe again. */
  readonly sign: boolean
  /** Answers calls for help. */
  readonly answer: boolean
  /** Closes a repair that a technician handed back. */
  readonly close: boolean
}

export interface RepairActFacts {
  readonly state: RepairState
  readonly hasJob: boolean
  readonly locked: boolean
  readonly mine: boolean
  /** When the technician said "I go" (or started), and when the repair was finished. */
  readonly goingSince: Date | null
  readonly begun: boolean
  readonly doneAt: Date | null
  /** Handed back by a technician and not closed yet. */
  readonly toClose: boolean
}

const DAY = 24 * 60 * 60_000

/** What this person may press on the repair now, the next press first. An empty list: another person's work, said by `waitsFor`. */
export function actsOf(facts: RepairActFacts, rights: RepairRights, now: Date): RepairAct[] {
  if (!rights.work) return []
  const mayMake = facts.hasJob || rights.triage
  const mayFinish = mayMake && (!facts.locked || rights.sign)
  switch (facts.state) {
    case 'CALLED':
      return rights.answer ? ['GO'] : []
    case 'REPORTED':
      return ['GO', ...(mayFinish ? (['WORKS'] as const) : []), ...(mayMake ? (['WAIT'] as const) : [])]
    case 'GOING':
      return [...(mayFinish ? (['WORKS'] as const) : []), ...(mayMake ? (['WAIT'] as const) : []), ...(takeBackRefusal(facts, now) === null ? (['NOT_GOING'] as const) : [])]
    case 'WAITS':
      return ['PART_HERE', ...(mayFinish ? (['WORKS'] as const) : [])]
    case 'STOPPED':
    case 'WORKS':
      return [...(facts.toClose && rights.close ? (['CLOSE'] as const) : []), ...(openAgainRefusal(facts, now) === null ? (['OPEN_AGAIN'] as const) : [])]
  }
}

export const REPAIR_REFUSALS = ['REPAIR_NOT_NOW', 'REPAIR_NOT_YOURS', 'REPAIR_TOO_LATE', 'REPAIR_OTHER_LOCK', 'REPAIR_WHICH_MACHINE', 'REPAIR_NO_JOB', 'REPAIR_OPEN_ON_MACHINE'] as const
export type RepairRefusalCode = (typeof REPAIR_REFUSALS)[number]
export interface RepairRefusal {
  readonly code: RepairRefusalCode
  readonly message: string
  readonly fix: string
}
export const repairRefusal = (code: RepairRefusalCode, message: string, fix: string): RepairRefusal => ({ code, message, fix })

/** Why "I go" is not taken back now, or null. Before the repair has begun: any time by who goes. After: a few minutes. */
export function takeBackRefusal(facts: Pick<RepairActFacts, 'state' | 'mine' | 'goingSince' | 'begun'>, now: Date): RepairRefusal | null {
  if (facts.state !== 'GOING' || facts.goingSince === null) return repairRefusal('REPAIR_NOT_NOW', 'Nobody is on the way to this machine now.', 'Read it again.')
  if (!facts.mine) return repairRefusal('REPAIR_NOT_YOURS', 'Another person goes to this machine: only they take it back.', 'Ask them, or finish the repair.')
  if (facts.begun && now.getTime() - facts.goingSince.getTime() > REPAIR_LIMITS.takeBackMinutes * 60_000) {
    return repairRefusal('REPAIR_TOO_LATE', `The repair began more than ${REPAIR_LIMITS.takeBackMinutes} minutes ago: it is not taken back any more.`, 'Say that it waits for a part, or finish it.')
  }
  return null
}

/** Why a finished repair does not open again, or null. */
export function openAgainRefusal(facts: Pick<RepairActFacts, 'state' | 'hasJob' | 'doneAt'>, now: Date): RepairRefusal | null {
  if (facts.state !== 'WORKS' && facts.state !== 'STOPPED') return repairRefusal('REPAIR_NOT_NOW', 'This repair is still open.', 'Read it again.')
  if (!facts.hasJob) return repairRefusal('REPAIR_NO_JOB', 'This report was closed without a repair: there is no repair to open again.', 'Report the machine again.')
  if (facts.doneAt !== null && now.getTime() - facts.doneAt.getTime() > REPAIR_LIMITS.openAgainDays * DAY) {
    return repairRefusal('REPAIR_TOO_LATE', `This repair was finished more than ${REPAIR_LIMITS.openAgainDays} days ago: it stays in the history as it is.`, 'Report the machine again.')
  }
  return null
}

export const REPAIR_FOUND = ['REPAIRED', 'NOTHING_FOUND'] as const
export type RepairFound = (typeof REPAIR_FOUND)[number]
/** The hand-back's failure code of "Nothing found". */
export const NOTHING_FOUND_CODE = 'NOTHING_FOUND'

/** What the record keeps as "what was done": the technician's words, else what they picked. */
export const doneWords = (found: RepairFound, words: string | null | undefined): string => {
  const typed = words?.trim() || null
  if (found === 'NOTHING_FOUND') return typed ? `Nothing found: ${typed}` : 'Nothing found, we watch it.'
  return typed ?? 'Repaired.'
}

/** The report a call becomes: what the caller wrote, else what kind of call it was. */
export const callWords = (typeLabel: string, note: string | null): string => (note?.trim() ? note.trim() : `Called for help: ${typeLabel}`).slice(0, 2000)
