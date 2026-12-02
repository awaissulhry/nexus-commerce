'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { getOrderTeams, getOrderSite, getTeamsBoard, putOrderTeams, type OrderTeams, type TeamsBoard } from './api'
import {
  addTeam,
  candidatesOf,
  giveDraftOf,
  giveHeldOf,
  mayTakeAllOut,
  openDraftOf,
  problemKeyOf,
  putBodyOf,
  putInCharge,
  removeTeam,
  rowFactsOf,
  setMode,
  setShare,
  shareEvenly,
  takeAllOutHeldOf,
  withNoTeam,
  withWhy,
  type GiveDraft,
} from './model'
import type { GiveWindowActions, GiveWindowModel } from './view/GiveTeamsWindow'

/**
 * owb-ss7 (7.2) — "Give to a team…" as one hook, for the two doors that open it (a card of the Teams page, the order's Team part): it
 * reads the order's teams (GET …/teams) and, when the page has none, the board of the site (the teams to add, their load and marks),
 * keeps the draft (model.ts), and saves it with ONE PUT at the version it read. A 409 reads the order again (the window says someone
 * changed it). Done → `onSaved(answer)` and the window closes.
 * owr-s3-15 (D12; prototype teams.js:144 tmClear): "Take every team out" is the SAME PUT with no row (the why when typed).
 */

interface GiveState {
  readonly open: boolean
  readonly orderId: string | null
  readonly orderNumber: string | null
  readonly phase: 'reading' | 'ready' | 'failed'
  readonly problem: string | null
  readonly read: OrderTeams | null
  readonly board: TeamsBoard | null
  readonly boardFailed: boolean
  /** owr-b-44: the order names no site yet and the top bar has "All sites" (the person has more than one): no board can be read. */
  readonly noSite: boolean
  readonly draft: GiveDraft | null
  readonly query: string
  readonly busy: boolean
  readonly saveProblem: string | null
  /** owb-ss-lm3c: the suggestion was put on the order once (a person who takes it off is not overruled). */
  readonly suggested: boolean
}

const CLOSED: GiveState = { open: false, orderId: null, orderNumber: null, phase: 'reading', problem: null, read: null, board: null, boardFailed: false, noSite: false, draft: null, query: '', busy: false, saveProblem: null, suggested: false }

/** owr-b-44: the site whose board the window reads — the top bar's or the order's, else the person's ONE site, else none. */
export const boardSiteOf = (siteId: string | null, sites: readonly string[] | undefined): string | null => siteId ?? (sites?.length === 1 ? sites[0]! : null)

/** owb-ss-lm3c: an order with no team opens with the suggested team in its first row, once, as soon as both reads are there. */
const suggestOnce = (state: GiveState, board: TeamsBoard | null): GiveState =>
  state.suggested || !state.draft || !board || state.read?.rows.length ? state : { ...state, draft: openDraftOf(state.draft, board), suggested: true }

export interface GiveOptions {
  /** The board the page already holds (the Teams page); absent: read here for the site (the order's part). */
  readonly board?: TeamsBoard | null
  /** The site the board is read for when the page holds none (the top bar's; null = "All sites": the order's site is read). */
  readonly siteId?: string | null
  /** owr-b-44: the person's sites — when the order names no site yet and the person has ONE site, its board is read. */
  readonly sites?: readonly string[]
  readonly onSaved?: (answer: OrderTeams) => void
}

export function useGiveWindow(api: ApiClient | null, options: GiveOptions = {}): { readonly open: (orderId: string, orderNumber?: string | null) => void; readonly model: GiveWindowModel; readonly actions: GiveWindowActions } {
  const [state, setState] = useState<GiveState>(CLOSED)
  const readId = useRef(0)
  const latest = useRef(options)
  latest.current = options

  const load = useCallback(
    (orderId: string, problem: string | null) => {
      if (!api) return
      const id = ++readId.current
      const given = latest.current.board ?? null
      setState((current) => ({ ...current, phase: current.read && problem ? current.phase : 'reading', problem: null, saveProblem: problem }))
      getOrderTeams(api, orderId)
        .then((read) => {
          if (id !== readId.current) return
          setState((current) => (current.orderId === orderId ? suggestOnce({ ...current, phase: 'ready', read, draft: giveDraftOf(read), busy: false }, latest.current.board ?? current.board) : current))
        })
        .catch((error: unknown) => {
          if (id === readId.current) setState((current) => (current.orderId === orderId ? { ...current, phase: 'failed', problem: problemKeyOf(error, false), busy: false } : current))
        })
      if (given) setState((current) => ({ ...current, board: given, boardFailed: false, noSite: false }))
      else
        // owr-s3-26: with "All sites" in the top bar the board is read for the ORDER's site (the API reads one site's board).
        // owr-b-44 (S5's look16 (3)): the board is NEVER asked without a site (teamsBoardContract requires one): an order that names no
        // site yet reads the person's one site, else the window says to choose a site in the top bar — never "could not be read".
        (latest.current.siteId ? Promise.resolve(latest.current.siteId) : getOrderSite(api, orderId))
          .then((siteId) => boardSiteOf(siteId, latest.current.sites))
          .then((siteId) => {
            if (siteId === null) return id === readId.current && setState((current) => ({ ...current, board: null, boardFailed: false, noSite: true }))
            return getTeamsBoard(api, siteId).then((board) => id === readId.current && setState((current) => suggestOnce({ ...current, board, boardFailed: false, noSite: false }, board)))
          })
          .catch(() => id === readId.current && setState((current) => ({ ...current, boardFailed: true })))
    },
    [api],
  )

  const open = useCallback(
    (orderId: string, orderNumber: string | null = null) => {
      setState({ ...CLOSED, open: true, orderId, orderNumber })
      load(orderId, null)
    },
    [load],
  )

  const change = useCallback((next: (draft: GiveDraft) => GiveDraft) => setState((current) => (current.draft && !current.busy ? { ...current, draft: next(current.draft), saveProblem: null } : current)), [])

  // ONE PUT at the version read: the draft as it stands (Save), or with no team at all ("Take every team out").
  const put = useCallback(
    (orderId: string, draft: GiveDraft) => {
      if (!api) return
      setState((now) => ({ ...now, busy: true, saveProblem: null }))
      putOrderTeams(api, orderId, putBodyOf(draft))
        .then((answer) => {
          setState(CLOSED)
          latest.current.onSaved?.(answer)
        })
        .catch((error: unknown) => {
          const problem = problemKeyOf(error, true)
          if (problem === 'error.conflict') load(orderId, problem)
          else setState((now) => ({ ...now, busy: false, saveProblem: problem }))
        })
    },
    [api, load],
  )

  const save = useCallback(() => {
    const current = state
    if (!current.draft || !current.orderId || current.busy || giveHeldOf(current.draft)) return
    put(current.orderId, current.draft)
  }, [state, put])

  const clear = useCallback(() => {
    const current = state
    if (!current.draft || !current.orderId || current.busy || !mayTakeAllOut(current.draft) || takeAllOutHeldOf(current.draft)) return
    put(current.orderId, withNoTeam(current.draft))
  }, [state, put])

  const board = options.board ?? state.board
  const model = useMemo<GiveWindowModel>(
    () => ({
      open: state.open,
      phase: state.phase,
      problem: state.problem,
      orderNumber: state.orderNumber,
      draft: state.draft,
      facts: state.draft && state.read ? rowFactsOf(state.draft, state.read, board) : new Map(),
      candidates: state.draft ? candidatesOf(state.draft, board, state.query) : [],
      boardFailed: !board && state.boardFailed,
      noSite: !board && state.noSite,
      query: state.query,
      busy: state.busy,
      saveProblem: state.saveProblem,
    }),
    [state, board],
  )

  const actions = useMemo<GiveWindowActions>(
    () => ({
      onClose: () => setState((current) => (current.busy ? current : CLOSED)),
      onRetry: () => state.orderId && load(state.orderId, null),
      onAdd: (teamId) => change((draft) => addTeam(draft, teamId)),
      onRemove: (teamId) => change((draft) => removeTeam(draft, teamId)),
      onInCharge: (teamId) => change((draft) => putInCharge(draft, teamId)),
      onMode: (mode) => change((draft) => setMode(draft, mode)),
      onShare: (teamId, value) => change((draft) => setShare(draft, teamId, value)),
      onEven: () => change(shareEvenly),
      onWhy: (text) => change((draft) => withWhy(draft, text)),
      onQuery: (text) => setState((current) => ({ ...current, query: text })),
      onSave: save,
      onTakeAllOut: clear,
    }),
    [change, clear, load, save, state.orderId],
  )

  return { open, model, actions }
}
