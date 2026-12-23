import type { Department } from '../../lib/department/model'
import { CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { askTo, isAskCode, isProblemCode, type AskCode, type ProblemCode } from '../basket/help/model'
import type { QueueItem } from '../queue/model'

/**
 * owr-s5-4 F6 (look row F6; P/floor.js floorMe `mine` + logRow, P/fplus.js tickOf; design plan.md:787 "'My record' shows one tick (on
 * this phone) or two ticks (at the office)") — Me's "My record": this person's last 12 actions on THIS phone, newest first, from the
 * phone's own queue (floor/queue: what was kept on the phone and what the office recorded since). Nothing new on the server; another
 * person's actions and a discarded one never show (the queue keeps who did it; Statuto dei Lavoratori art. 4). Pure, so the tests
 * hold it.
 *
 * A row: what it was (the prototype's words: Basket · Problem · Photo · Quality check · Undone · Do this first · Will be late · Team
 * asks …), the basket's code when the action names one, where it went when that is known (Working · Paused · Done · Told · Solved;
 * P: a line from nothing shows only where it went), the time, and ONE tick (saved on this phone: waiting, or refused and kept) or TWO
 * ticks (at the office). A refused one says the office's reason under it (P: the row's warning line).
 * owr-s5-19 step 5 (look rows W-84 (3), F6; P/core.js:573–574 start / pause log `from → to`, P/floor.js logRow): a row says where it
 * came FROM too when its kind says it — a start Waiting → Working, a resume Paused → Working, a pause "Paused" Working → Paused (P's
 * pause line is "Paused B-0405 · Working → Paused"). The phone's queue keeps no department of a Done (P: "Cutting → Stitching"), so a
 * Done says only where it went ("Done"); a start says "Basket" (P names the department there: not on the phone).
 * owr-s5-24 step 7 (look F6 (2); P/floor.js:88 logRow, P/core.js:588 `log({ what:'Problem', from:'—', to:<the kind> })`): a Problem that
 * went at once names its basket (the picture part and "Problem B-0001J2") and its KIND ("Damaged piece") — from what the phone noted
 * when it sent it (me/sent-log.ts SentNote: the basket's code, the call type's code); nothing is read from the server. A problem kept
 * in the queue names neither (its payload holds ids only): "Problem · Told", as before.
 * owr-s5-26 step 2 (look F6 (3); P/core.js:577 done() and :584 move() `log({ basket, what:'Basket', from:<department>, to:<department> })`,
 * P/floor.js:88 logRow) — a Done and a step MOVE that went at once say "Basket B-0001J2" with the basket's picture part and the two
 * departments, "Cutting → Stitching" (to the last: "Ready to ship"), not "Moved" / "Done" — from what the screen showed when it sent it
 * (me/sent-log.ts SentNote: each department's number and short name); nothing is read from the server. A move or a Done kept in the
 * queue keeps its old row (its payload holds ids and the code only).
 * owr-s5-26 step 12 (look F6 (3); P/core.js:572 start() `log({ what:STG(b.stage).en, from:'Waiting'|'Paused', to:'Working' })`, P/fsteps.js:104
 * fMoveOne: Change all logs ONE line per basket) — a Start (and a resume) that went at once is worded by the department the screen showed
 * ("Cutting B-0001J2 · Waiting → Working"); a Change all move of many baskets gives one row per basket ("Basket B-0001J2 · Cutting →
 * Stitching"), each from where the window showed it. Only when every basket moved (basket/api.ts moveBaskets: a basket that stays went
 * nowhere, and the answer does not say which): else the one "Moved" row, as before.
 */

/** The prototype's "the last 12" (P/floor.js floorMe `.slice(0, 12)`). */
export const RECORD_MAX = 12

// owr-s5-f2 (FLOOR finish audit row 4; P core.js:656, fplus.js:229, fsteps.js:101): + an ask (to the designer / the team leader), a give, a route change.
export const RECORD_WHATS = ['basket', 'paused', 'problem', 'photo', 'quality', 'moved', 'undone', 'first', 'late', 'teamAsk', 'teamMissing', 'tell', 'askDesigner', 'askLeader', 'given', 'route', 'other'] as const
export type RecordWhat = (typeof RECORD_WHATS)[number]

export type RecordTo = 'waiting' | 'working' | 'paused' | 'done' | 'told' | 'solved'

/**
 * owr-s5-26 step 2: a department of a sent Done or move, as the screen named it when the action went — its number and its ONE short name
 * (the chip's word); 'READY': Ready to ship (the step after the last).
 * owr-s5-39 step 8 (look S5-8; P/floor.js FW_stage names a record's departments in the READING language): it keeps the department's id
 * too, so My record names it in the floor's language of NOW (recordNamedNow); an older record (no id) keeps the words it stored.
 */
export type RecordDept = { readonly no: number; readonly name: string; readonly id?: string } | 'READY'

/** owr-s5-26 step 12: one basket of a Change all move, as the window showed it — its code and where it was. */
export interface SentBasket {
  readonly code: string
  readonly fromDept: RecordDept | null
}

/**
 * The note's department of a department the screen drew (`ready`: the step after the last, Ready to ship); null: none known. owr-s5-39
 * step 8: with its id when the screen's department has one (the fixed table's has none).
 */
export const recordDeptOf = (dept: Pick<Department, 'no' | 'shortName' | 'id'> | null | undefined, ready = false): RecordDept | null =>
  ready ? 'READY' : dept && Number.isInteger(dept.no) && dept.shortName.trim() !== '' ? { no: dept.no, name: dept.shortName.trim(), ...(typeof dept.id === 'string' && dept.id.trim() !== '' ? { id: dept.id } : {}) } : null

/** A kept department read back from the device (its storage may hold anything): the shape, or null. owr-s5-39 step 8: its id when kept. */
export const keptDeptOf = (value: unknown): RecordDept | null => {
  if (value === 'READY') return 'READY'
  if (!value || typeof value !== 'object') return null
  const { no, name, id } = value as { readonly no?: unknown; readonly name?: unknown; readonly id?: unknown }
  if (!(typeof no === 'number' && Number.isInteger(no) && typeof name === 'string' && name.trim() !== '')) return null
  return typeof id === 'string' && id.trim() !== '' ? { no, name, id } : { no, name }
}

/**
 * owr-s5-39 step 8 (look S5-8: My record's from → to stayed in the words the screen spoke when the action went, "Cutting" on an Urdu phone;
 * P names them in the reading language): a kept department named NOW — by its id, the short name today's list gives (the floor reads the
 * departments in its own language: Urdu `nameI18n.ur`). Ready to ship, a record with no id (kept before), or an id the list does not name
 * (closed, not read yet): the words it stored.
 */
export function deptNamedNow(dept: RecordDept | null, departments: readonly Pick<Department, 'id' | 'shortName'>[]): RecordDept | null {
  if (!dept || dept === 'READY' || !dept.id) return dept
  const id = dept.id
  const now = departments.find((one) => one.id === id)?.shortName.trim()
  return now ? { ...dept, name: now } : dept
}

/** owr-s5-39 step 8: My record's rows with every kept department named now (deptNamedNow); nothing else of a row changes. */
export function recordNamedNow(rows: readonly RecordRow[], departments: readonly Pick<Department, 'id' | 'shortName'>[]): RecordRow[] {
  // owr-s5-f2: a route change's steps are named in the floor's language of now too.
  const named = (steps: readonly RecordDept[] | null | undefined) => (steps ? steps.map((dept) => deptNamedNow(dept, departments) ?? dept) : steps)
  return rows.map((row) =>
    row.fromDept || row.toDept || row.atDept || row.routeFrom || row.routeTo
      ? { ...row, fromDept: deptNamedNow(row.fromDept, departments), toDept: deptNamedNow(row.toDept, departments), atDept: deptNamedNow(row.atDept, departments), routeFrom: named(row.routeFrom), routeTo: named(row.routeTo) }
      : row,
  )
}

export interface RecordRow {
  /** The action's own id on this phone (the queue's client id). */
  readonly id: string
  readonly what: RecordWhat
  /** owr-s5-f2 (P core.js:656 "Ask to the designer · — → Logo missing"): a sent ask's code (its words stand where "Told" would); null: none. */
  readonly askKind?: AskCode | null
  /** owr-s5-f2 (P fplus.js:229 "Given to · — → Petra Printer"): whom the basket was given to, as the Give window named the person; null: none. */
  readonly givenTo?: string | null
  /** owr-s5-f2 (P fsteps.js:101 "Route changed · ‹steps› → ‹steps›"): the steps still to come before and after; null: none. */
  readonly routeFrom?: readonly RecordDept[] | null
  readonly routeTo?: readonly RecordDept[] | null
  /** owr-s5-19: where it came from, when its kind says it (a start, a resume, a pause); null: none shown. */
  readonly from: RecordTo | null
  /** Where it went, when the action says it; null: only what it was. */
  readonly to: RecordTo | null
  /** The basket's code when the action names one (a bundle code); null: none. */
  readonly code: string | null
  /** When it was done, by this phone's clock (ISO). */
  readonly at: string
  /** One tick: saved on this phone (waiting, or refused and kept); two ticks: the office has it. */
  readonly ticks: 'phone' | 'office'
  /** The office's refusal, by its code (owr-s5-24 step 9 (b): Me says it in the floor's own words, basket/refusal.ts); null: none. */
  readonly refusal: string | null
  /** owr-s5-24 step 7: a sent Problem's kind (the call type's code: its words "Damaged piece" stand where "Told" would); null: none known. */
  readonly problemKind: ProblemCode | typeof SAFETY_CODE | null
  /** owr-s5-26 step 2: a sent Done's / move's departments, from → to (they stand where `from` / `to` would); null: none known. */
  readonly fromDept: RecordDept | null
  readonly toDept: RecordDept | null
  /** owr-s5-26 step 12: a sent Start's department (its name stands where "Basket" would, P's start line); null: none known. */
  readonly atDept: RecordDept | null
}

/** What a queued kind was, where it came from and where it went (the floor-sync kinds the phone's screens queue; anything else: "other"). */
export function recordWhatOf(kind: string, payload: Readonly<Record<string, unknown>>): { readonly what: RecordWhat; readonly from: RecordTo | null; readonly to: RecordTo | null } {
  switch (kind) {
    case 'production.scan.start':
      return { what: 'basket', from: 'waiting', to: 'working' }
    case 'production.scan.resume':
      return { what: 'basket', from: 'paused', to: 'working' }
    case 'production.scan.pause':
      return { what: 'paused', from: 'working', to: 'paused' }
    case 'production.scan.report':
      return { what: 'basket', from: null, to: 'done' }
    case 'production.scan.undo':
    case 'production.baskets.moveUndo':
      return { what: 'undone', from: null, to: null }
    case 'production.baskets.move':
      return { what: 'moved', from: null, to: null }
    case 'production.baskets.flag':
      return { what: 'first', from: null, to: null }
    case 'production.baskets.late':
      return { what: 'late', from: null, to: null }
    case 'production.checklist.tick':
      return { what: 'quality', from: null, to: null }
    case 'production.floorNote.post':
      return { what: 'photo', from: null, to: null }
    case 'andon.call.send':
      return { what: 'problem', from: null, to: 'told' }
    case 'andon.call.answer':
      return { what: 'problem', from: null, to: payload.step === 'SOLVED' ? 'solved' : null }
    case 'production.team.ask':
      return { what: 'teamAsk', from: null, to: null }
    case 'production.team.missing':
      return { what: 'teamMissing', from: null, to: null }
    case 'floor.suggestion':
      return { what: 'tell', from: null, to: null }
    // owr-s5-f2: the two acts that go to the server at once (never queued), kept on the device for this record only
    case FLOOR_GIVE_KIND:
      return { what: 'given', from: null, to: null }
    case FLOOR_ROUTE_KIND:
      return { what: 'route', from: null, to: null }
    default:
      return { what: 'other', from: null, to: null }
  }
}

/** The basket's code an action names (today's scans, ticks and timing carry `code`; the code of a call for help is its kind, no basket); null: none. */
const codeOf = (kind: string, payload: Readonly<Record<string, unknown>>): string | null => (kind !== CALL_SEND_KIND && typeof payload.code === 'string' && payload.code.trim() !== '' ? payload.code : null)
/** The call for a person hurt goes by its code. */
const isHurtCall = (kind: string, code: unknown): boolean => kind === CALL_SEND_KIND && code === SAFETY_CODE

/** owr-s5-20 step 14: an action this phone sent at once, as the device keeps it (me/sent-log.ts SentEntry). */
export interface SentAction {
  readonly id: string
  readonly kind: string
  readonly code: string | null
  readonly step: string | null
  /** owr-s5-24 step 7: a help call's type code the phone noted when it sent it (absent: none). */
  readonly typeCode?: string
  /** owr-s5-26 step 2: a Done's / move's departments the phone noted when it sent it (absent: none; read back through keptDeptOf). */
  readonly fromDept?: unknown
  readonly toDept?: unknown
  /** owr-s5-26 step 12: a Start's department and a Change all move's baskets, as noted (absent: none; read back by their shape). */
  readonly atDept?: unknown
  readonly baskets?: unknown
  /** owr-s5-f2: an ask's answerer the worker picked; a give's person; a route's steps before → after (absent: none; read back by shape). */
  readonly askTo?: unknown
  readonly givenTo?: unknown
  readonly routeFrom?: unknown
  readonly routeTo?: unknown
  readonly occurredAt: string
  readonly workerId: string
}

/** owr-s5-f2: the kinds the sent-log keeps for a give and a route change (they go to the server at once, never through the queue). */
export const FLOOR_GIVE_KIND = 'floor.give'
export const FLOOR_ROUTE_KIND = 'floor.route'

/**
 * owr-s5-f2 (FLOOR finish audit row 4; P core.js:656 `log({ what:'Ask to the ' + to, from:'—', to:k.en })`): a sent ask — "Ask to the
 * designer" or "Ask to the team leader" (the person the worker picked, else by its code) and its code's words; anything else: null.
 */
export function sentAskOf(entry: Pick<SentAction, 'kind' | 'typeCode' | 'askTo'>): { readonly what: RecordWhat; readonly to: null; readonly askKind: AskCode } | null {
  if (entry.kind !== 'andon.call.send' || entry.typeCode === undefined || !isAskCode(entry.typeCode)) return null
  const chosen = entry.askTo === 'DESIGNER' || entry.askTo === 'TEAM_LEADER' ? entry.askTo : null
  return { what: askTo(entry.typeCode, chosen) === 'DESIGNER' ? 'askDesigner' : 'askLeader', to: null, askKind: entry.typeCode }
}

/** owr-s5-f2: a kept list of steps read back from the device (its storage may hold anything); null: none. */
const keptStepsOf = (value: unknown): RecordDept[] | null => {
  if (!Array.isArray(value)) return null
  const steps = value.map(keptDeptOf).filter((dept): dept is RecordDept => dept !== null)
  return steps.length === value.length ? steps : null
}

/** owr-s5-24 step 7: the Problem's kind of a sent help call (a problem's type code only; an ask, or a code of no known kind: none). */
const problemKindOf = (entry: SentAction): RecordRow['problemKind'] => (isHurtCall(entry.kind, entry.typeCode) ? SAFETY_CODE : entry.kind === 'andon.call.send' && entry.typeCode !== undefined && isProblemCode(entry.typeCode) ? entry.typeCode : null)

/** owr-s5-26 step 2: the kinds whose sent row says its departments (P's 'Basket' line: a Done and a move). */
const STEP_KINDS: ReadonlySet<string> = new Set(['production.scan.report', 'production.baskets.move'])

/**
 * owr-s5-26 step 2 (P/core.js:577, :584): a sent Done or move whose departments the phone noted — "Basket" with its from → to (where it
 * went known; where it came from when known); anything else: null (the row stays as recordWhatOf says).
 */
export function sentStepsOf(entry: Pick<SentAction, 'kind' | 'fromDept' | 'toDept'>): { readonly what: RecordWhat; readonly from: null; readonly to: null; readonly fromDept: RecordDept | null; readonly toDept: RecordDept } | null {
  const toDept = STEP_KINDS.has(entry.kind) ? keptDeptOf(entry.toDept) : null
  return toDept ? { what: 'basket', from: null, to: null, fromDept: keptDeptOf(entry.fromDept), toDept } : null
}

/** owr-s5-26 step 12: the kinds whose sent row is worded by the department (P's start line: a start and a resume). */
const START_KINDS: ReadonlySet<string> = new Set(['production.scan.start', 'production.scan.resume'])

/** owr-s5-26 step 12: a sent Start's department, as noted; anything else: null. */
export const sentAtOf = (entry: Pick<SentAction, 'kind' | 'atDept'>): RecordDept | null => (START_KINDS.has(entry.kind) ? keptDeptOf(entry.atDept) : null)

/**
 * owr-s5-26 step 12 (P/fsteps.js:104 fMoveOne, one line per basket): a sent move's baskets as noted, each with its code and where it was
 * (read back by their shape); none, or not a move: null.
 */
export function sentBasketsOf(entry: Pick<SentAction, 'kind' | 'baskets'>): SentBasket[] | null {
  if (entry.kind !== 'production.baskets.move' || !Array.isArray(entry.baskets)) return null
  const list = entry.baskets.flatMap((basket: unknown): SentBasket[] => {
    if (!basket || typeof basket !== 'object') return []
    const { code, fromDept } = basket as { readonly code?: unknown; readonly fromDept?: unknown }
    return typeof code === 'string' && code.trim() !== '' ? [{ code, fromDept: keptDeptOf(fromDept) }] : []
  })
  return list.length > 0 ? list : null
}

/**
 * This person's last 12 actions on this phone, newest first; never another person's, never a discarded one. owr-s5-20 step 14 (look F6;
 * P/floor.js:88,106 logRow): the actions that went at once (online first) count too — kept on this device after they were sent
 * (me/sent-log.ts), each "✓✓ At the office"; an action the queue holds is the queue's line (its own ticks), never twice.
 */
export function myRecordOf(items: readonly Pick<QueueItem, 'clientEventId' | 'kind' | 'payload' | 'occurredAt' | 'workerId' | 'state' | 'refusal'>[], workerId: string | null, sent: readonly SentAction[] = []): RecordRow[] {
  if (!workerId) return []
  const queued = items.filter((item) => item.workerId === workerId && item.state !== 'discarded')
  const held = new Set(items.map((item) => item.clientEventId))
  const rows: RecordRow[] = [
    ...queued.map((item) => ({
      id: item.clientEventId,
      ...recordWhatOf(item.kind, item.payload),
      code: codeOf(item.kind, item.payload),
      at: item.occurredAt,
      ticks: item.state === 'recorded' ? ('office' as const) : ('phone' as const),
      refusal: item.state === 'refused' ? (item.refusal?.code ?? null) : null,
      problemKind: isHurtCall(item.kind, item.payload.code) ? SAFETY_CODE : null,
      fromDept: null,
      toDept: null,
      atDept: null,
    })),
    ...sent
      .filter((entry) => entry.workerId === workerId && !held.has(entry.id))
      .flatMap((entry): RecordRow[] => {
        const row: RecordRow = {
          id: entry.id,
          ...recordWhatOf(entry.kind, entry.step ? { step: entry.step } : {}),
          fromDept: null,
          toDept: null,
          // owr-s5-26 step 2: a Done / move the phone noted the departments of: "Basket" · from → to
          ...sentStepsOf(entry),
          // owr-s5-26 step 12: a Start worded by its department
          atDept: sentAtOf(entry),
          code: entry.code,
          at: entry.occurredAt,
          ticks: 'office' as const,
          refusal: null,
          problemKind: problemKindOf(entry),
          // owr-s5-f2: an ask worded as P's ("Ask to the designer · Logo missing"); a give's person; a route's steps before → after
          ...sentAskOf(entry),
          givenTo: entry.kind === FLOOR_GIVE_KIND && typeof entry.givenTo === 'string' && entry.givenTo.trim() !== '' ? entry.givenTo : null,
          routeFrom: entry.kind === FLOOR_ROUTE_KIND ? keptStepsOf(entry.routeFrom) : null,
          routeTo: entry.kind === FLOOR_ROUTE_KIND ? keptStepsOf(entry.routeTo) : null,
        }
        // owr-s5-26 step 12: a Change all move — one row per basket (its own id on this phone: the action's, numbered), as P's log
        const baskets = row.toDept ? sentBasketsOf(entry) : null
        return baskets ? baskets.map((basket, n) => ({ ...row, id: `${entry.id}#${n + 1}`, code: basket.code, fromDept: basket.fromDept })) : [row]
      }),
  ]
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RECORD_MAX)
}
