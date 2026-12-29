'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { ApiClient } from '../../lib/api/client'
import type { Department } from '../../lib/department/model'
import { useDepartments } from '../../lib/department/use-departments'
import { baseLocaleOf, floorLocaleOf } from '../../lib/i18n/locales'
import { pickDepartment, type DepartmentLook } from '../basket/api'
import { deptEnglishOf, deptOf } from '../basket/model'
import type { DepartmentPickAction, DepartmentPickModel } from '../basket/home/view/DepartmentPick'
// owr-s5-42 (full list row 6): the ONE reading of the pick's answer, the Help window's too (taken · choose · none).
import { pickOutcome } from '../basket/help/model'
import { goToWarehouse } from '../warehouse/api'

/**
 * owb-fl-lm1 (look match; P/floor.js floorApp `fl-top`: "ONE bar in the department's colour") — what the phone's head knows on EVERY
 * floor page: this person's department (the session's, lead settle 2), their team (the badge beside their letters) and whether the
 * department window is open. One small store, so the basket home, the leader's home, the basket page, the Board, Chains, Scan and Me
 * draw the same head: the basket home's read and every department pick write it; the frame's host (PhoneHeadHost) reads it once when
 * a page opens cold, and opens the window from any page. Per person: another person on the phone starts empty.
 *
 * The department pick itself (one tap; several stations → their names once; none → the words of settle 3) lives here too, without the
 * floor app's context, so the frame's host and the homes share it (basket/home/home-kit.ts wraps it).
 * owr-s5-42 (full list row 6; P: one tap per department): the server takes the station of the team's line (or the department's only
 * one), so the window closes on that one tap; the station's names come only when the server answers `choose` (several, and the team's
 * line cannot tell which).
 */

export interface PhoneHeadState {
  /** Whose head this is (the signed-in worker's id); null: nobody yet. */
  readonly person: string | null
  /** The session's department as the server last named it; null: none picked (or not read yet: `known`). */
  readonly look: DepartmentLook | null
  /** The server named the department (a read or a pick) for this person. */
  readonly known: boolean
  /** Picks made on this phone for this person: a page reads its lists again when it grows. */
  readonly picks: number
  /** The person's team (the badge beside their letters); null: none, or not read yet. */
  readonly team: { readonly id: string; readonly name: string } | null
  /** The team was read, and they have none. */
  readonly noTeam: boolean
  /** The department window is open. */
  readonly open: boolean
  /** owr-s5-4 F1: the open problems of the floor's baskets (the team leader's Board tab, red); null: not read (or not a leader). */
  readonly problems: number | null
  /**
   * N27 (the Owner, 2026-12-17: "All departments" too): a team leader picked All departments — the Baskets tab shows every basket of
   * the team. A view only: the session keeps its department and station (help calls, Bring it here, the chain card use them). Kept on
   * this device until sign-out (frame/all-departments.ts); a real department pick clears it. Never set for a worker.
   */
  readonly allDepartments: boolean
  /** The person said "I am at the warehouse" (the session's own mark, no department): the home is the warehouse's list. */
  readonly warehouse: boolean
  /** They stood there last time and said nothing today: the list is open, the head names no place, and the first page asks once. */
  readonly warehouseAsks: boolean
}

const EMPTY: PhoneHeadState = Object.freeze({ person: null, look: null, known: false, picks: 0, team: null, noTeam: false, open: false, problems: null, allDepartments: false, warehouse: false, warehouseAsks: false })

let state: PhoneHeadState = EMPTY
const listeners = new Set<() => void>()
const set = (next: PhoneHeadState) => {
  state = next
  for (const listener of listeners) listener()
}
/** The head of this person; another one's is empty. The window stays as it is: opened before the first answer came, it is not closed under the finger. */
const forPerson = (person: string): PhoneHeadState => (state.person === person ? state : { ...EMPTY, person, open: state.open })

export const phoneHead = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  get: (): PhoneHeadState => state,
  /** The server named this person's department (`picked`: a pick on this phone, so the lists are read again). */
  noteDepartment(person: string, look: DepartmentLook | null, picked = false): void {
    const now = forPerson(person)
    // N27: a department picked here ends All departments; a read (not a pick) leaves the choice as it is.
    set({ ...now, look, known: true, picks: now.picks + (picked ? 1 : 0), allDepartments: picked ? false : now.allDepartments, warehouse: picked ? false : now.warehouse, warehouseAsks: picked ? false : now.warehouseAsks })
  },
  /** The office (or a pick here) said whether this person stands at the warehouse; there they stand at no department. */
  noteWarehouse(person: string, on: boolean, asks = false): void {
    const now = forPerson(person)
    if (now.warehouse !== on || now.warehouseAsks !== (on && asks)) set({ ...now, warehouse: on, warehouseAsks: on && asks, ...(on ? { look: null, known: true, picks: now.picks + 1, allDepartments: false } : {}) })
  },
  /** The office's answer to "are they at the warehouse?", asked when the head stood at `asked`: a pick made meanwhile is newer than it. */
  answerWarehouse(person: string, on: boolean, asked: number, asks = false): void {
    if (state.person !== null && state.person !== person) return
    if (state.picks === asked) phoneHead.noteWarehouse(person, on, asks)
  },
  /** N27: a team leader's All departments (on) or back to the session's department (off). */
  noteAll(person: string, on: boolean): void {
    const now = forPerson(person)
    if (now.allDepartments !== on) set({ ...now, allDepartments: on })
  },
  noteTeam(person: string, team: PhoneHeadState['team']): void {
    set({ ...forPerson(person), team, noTeam: team === null, ...(team === null ? { allDepartments: false } : {}) })
  },
  /** The leader's home was read: whether they lead a team (somebody's team they are in is not one they lead). */
  noteLeads(person: string, leads: boolean): void {
    const now = forPerson(person)
    if (now.noTeam === leads || (!leads && now.allDepartments)) set({ ...now, noTeam: !leads, ...(leads ? {} : { allDepartments: false }) })
  },
  /** owr-s5-4 F1: the Whole floor's board was read (the frame's host once, the Board on each read of the Whole floor). */
  noteProblems(person: string, problems: number): void {
    set({ ...forPerson(person), problems })
  },
  openPick(): void {
    set({ ...state, open: true })
  },
  closePick(): void {
    set({ ...state, open: false })
  },
  /** Tests; a new person on the phone. */
  reset(): void {
    set(EMPTY)
  },
}

/** The head of this person (another person's state reads as empty). */
export function usePhoneHead(person: string | null): PhoneHeadState {
  // The server's snapshot is the same store: only the browser writes it (reads and picks), so a server render draws it empty.
  const now = useSyncExternalStore(phoneHead.subscribe, phoneHead.get, phoneHead.get)
  return person && now.person === person ? now : { ...EMPTY, person, open: now.open }
}

/**
 * The person said where they are, on a call for help: the phone stands there from now on, as after a pick (their next call names it, and nobody
 * asks again today). Nothing waits for it: a pick that fails is asked again with the next call.
 */
export async function standHere(api: ApiClient, person: string | null, departmentId: string): Promise<void> {
  const answer = await pickDepartment(api, departmentId).catch(() => null)
  if (answer?.ok && person) phoneHead.noteDepartment(person, answer.value.department, true)
}

/** This person's department in a language, or null. */
export const headDepartmentOf = (head: PhoneHeadState, locale: string): Department | null => deptOf(head.look, locale)

// ---- the department pick ---------------------------------------------------------------------------------------------------------

export interface PickDeps {
  readonly api: ApiClient
  readonly online: boolean
  readonly sessionEnded: () => Promise<void> | void
  /** The floor's own language (department names). */
  readonly locale: string
  /** The signed-in worker (the head of this person learns the pick). */
  readonly person: string | null
  /** owr-s5-16 (look W-4): a team leader (the window's note is the leader's words); absent: a worker. */
  readonly leader?: boolean
  /** May this person work at the warehouse (give, receive or move material)? Then the window offers it. */
  readonly warehouse?: boolean
}

/**
 * owr-s5-f3 (look18 N1; a gap in owr-s5-44): the person the floor's reads work for — the signed-in worker once their session has its
 * grants. A first sign-in with a temporary PIN has NONE until the PIN is changed (A/platform/auth/floor/store.ts floorGrantsOf: every
 * read answers 403), and the worker id does not change with the PIN; so null until then, and the change of PIN changes this value: the
 * departments are read again (useDepartments' `key`) and the head asks its department and team once more.
 */
export const workingPersonOf = (me: { readonly worker: { readonly id: string }; readonly pinMustChange: boolean } | null | undefined): string | null =>
  me && !me.pinMustChange ? me.worker.id : null

type Pick = { readonly open: boolean; readonly stations: DepartmentPickModel['stations']; readonly problem: DepartmentPickModel['problem']; readonly busy: boolean; readonly departmentId: string | null }
const CLOSED: Pick = { open: false, stations: null, problem: null, busy: false, departmentId: null }

/**
 * The department pick: one tap; the server took no station of several → their names once (owr-s5-42: only where the team's line cannot
 * tell); none → the words of settle 3. `after`: read the home again. `window`: who opens and closes the window (the frame's host: the
 * head's store; a home: its own state).
 */
export function useDepartmentPickWith(
  deps: PickDeps,
  current: Department | null,
  after: () => void,
  window?: { readonly open: boolean; readonly setOpen: (open: boolean) => void },
): { readonly model: DepartmentPickModel; readonly act: (action: DepartmentPickAction) => void } {
  const { api, online, sessionEnded, locale, person, leader = false, warehouse = false } = deps
  const feedback = useConfirmFeedback()
  // owr-s5-39 step 3 (look S5-8): the window names the departments in the floor's own language (Urdu: their nameI18n.ur), as the head
  // owr-s5-44 (look17): `key: person` — a sign-in on the floor page reads the departments again (the read before it answered 401).
  // gh-b-12 (glitch hunt B34): and nothing is read before it — no person, no client (the fixed table): the sign-in and enrol pages sent
  // GET /production/departments with nobody signed in and logged its 401 in the console.
  const { departments } = useDepartments(person ? api : null, { locale, key: person })
  // owr-s5-n1 (look17b L17b-2 (1); P/floor.js:127): on an Urdu floor each tile's small English line (the same departments in English)
  const floor = floorLocaleOf(locale)
  const { departments: inBase } = useDepartments(person ? api : null, { locale: floor ? baseLocaleOf(floor) : locale, key: person })
  const english = useMemo(() => deptEnglishOf(locale, departments, inBase), [locale, departments, inBase])
  // N27: a leader's window has All departments first (on: ringed); a worker's never has it.
  const head = usePhoneHead(person)
  // All departments is the view of a team's baskets: who leads none has no such view.
  const views = leader && !head.noTeam
  const allOn = head.allDepartments && views
  const [pick, setPick] = useState<Pick>(CLOSED)
  // The department picked here (a read that names none — the leader's — shows it until the next read names one).
  const [picked, setPicked] = useState<Department | null>(null)
  const open = window ? window.open : pick.open
  const setOpen = (next: boolean) => (window ? window.setOpen(next) : undefined)

  const choose = async (departmentId: string, stationId?: string) => {
    if (!online) return setPick((now) => ({ ...now, problem: 'offline' }))
    setPick((now) => ({ ...now, busy: true, problem: null }))
    const answer = await pickDepartment(api, departmentId, stationId)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setPick((now) => ({ ...now, busy: false, problem: answer.problem.kind === 'offline' ? 'offline' : 'failed' }))
    }
    // owr-s5-42: the second step only when the server answers "choose" — never when it took the station (the team's line, the only one).
    const outcome = pickOutcome(answer.value)
    if (outcome.kind === 'choose') return setPick({ open: true, stations: outcome.stations, problem: null, busy: false, departmentId })
    feedback('success')
    setPicked(deptOf(answer.value.department, locale))
    if (person) phoneHead.noteDepartment(person, answer.value.department, true)
    // A department with no station at this site is picked all the same; the window says so in words (lead settle 3).
    if (outcome.kind === 'taken') {
      setPick(CLOSED)
      setOpen(false)
    } else setPick({ open: true, stations: null, problem: 'noStation', busy: false, departmentId })
    after()
  }

  const toWarehouse = async () => {
    if (!online) return setPick((now) => ({ ...now, problem: 'offline' }))
    setPick((now) => ({ ...now, busy: true, problem: null }))
    const answer = await goToWarehouse(api)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setPick((now) => ({ ...now, busy: false, problem: answer.problem.kind === 'offline' ? 'offline' : 'failed' }))
    }
    feedback('success')
    setPicked(null)
    if (person) phoneHead.noteWarehouse(person, true)
    setPick(CLOSED)
    setOpen(false)
    after()
  }

  const act = (action: DepartmentPickAction) => {
    switch (action.type) {
      case 'pickWarehouse':
        return void toWarehouse()
      case 'pickOpen':
        setOpen(true)
        return setPick({ ...CLOSED, open: true })
      case 'pickClose':
        setOpen(false)
        return setPick(CLOSED)
      case 'pick':
        return void choose(action.departmentId)
      case 'station':
        return pick.departmentId ? void choose(pick.departmentId, action.stationId) : undefined
      case 'pickAll':
        // N27: a view only — nothing is sent (works with no network); the session keeps its department and station.
        if (!views || !person) return
        feedback('success')
        phoneHead.noteAll(person, true)
        setOpen(false)
        return setPick(CLOSED)
    }
  }

  return {
    model: {
      current: allOn || head.warehouse ? null : (current ?? picked),
      open: window ? open : pick.open,
      departments: departments.filter((dept) => Boolean(dept.id) && !dept.closed),
      stations: pick.stations,
      problem: pick.problem,
      busy: pick.busy,
      leader,
      english,
      ...(views ? { all: allOn } : {}),
      ...(warehouse ? { warehouse: head.warehouse && !head.warehouseAsks } : {}),
    },
    act,
  }
}
