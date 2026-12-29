'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { formatDate } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { createLoan, endLoan, listLoans, listTeams, removeLoan, type Team } from '../../people/_shared/api'
import { todayIn, zonedInstant } from '../../people/_shared/model'
import { getTeamsBoard, type TeamsBoard } from './api'
import { lendBodyOf, lendDraftOf, lendHeldOf, lendMaxDayOf, lendProblemOf, lendTeamsOf, peopleByTeamOf, type LendDraft, type LendUntil, type Words } from './model'
import type { LendWindowActions, LendWindowModel } from './view/LendWindow'
import { pageTimeZone } from '../../../lib/i18n/clock'

/**
 * owb-ss-lm3e — "Lend {name}" as ONE hook for its two doors: a person chip of the Teams page and the person profile's band (People ›
 * Factory structure, prototype personBand "Lend…"). One press lends to a team until a choice (today's POST /people/loans; a team with no
 * line waits in words, L9). A page that holds the board and today's teams passes them; else they are read for the site when the window
 * opens. Done → `onDone(words)` (the page says it and reads again).
 * owr-s3-fin2 (finish audit row 18; prototype teams.js:103-109, :147-148): the window also reads the person's loan that runs (or is
 * planned): the top line says "on loan to X until D", the foot offers "Back to the home team now" (End early, or Remove a loan that has
 * not begun), and a new loan replaces it in the same command (`replaces`).
 */
export interface LendOptions {
  /** The board the page holds (the Teams page); absent: read here. */
  readonly board?: TeamsBoard | null
  /** Today's teams the page holds (their lines: a loan needs one); absent: read here. */
  readonly teams?: readonly Team[] | null
  /** The site the board and the teams are read for when the page holds none. */
  readonly siteId?: string | null
  readonly locale: Locale
  readonly onDone: (words: Words) => void
}

/** The person's loan that runs now (or is planned): what the window says of it and what "Back to the home team now" ends. */
interface Running {
  readonly id: string
  readonly version: number
  readonly state: 'RUNNING' | 'PLANNED'
  readonly to: string
  readonly endsAt: string
}

interface LendState {
  readonly draft: LendDraft | null
  readonly running: Running | null
  readonly busy: boolean
  readonly problem: string | null
  readonly held: Words | null
  readonly board: TeamsBoard | null
  readonly teams: readonly Team[] | null
  /** The site the board and the teams were read for. */
  readonly siteId: string | null
  /** The teams or the running loan could not be read: that is not "there is no other team". */
  readonly unread: boolean
}

const CLOSED: LendState = { draft: null, running: null, busy: false, problem: null, held: null, board: null, teams: null, siteId: null, unread: false }

export function useLendWindow(api: ApiClient | null, options: LendOptions): { readonly open: (person: { employeeId: string; name: string }, homeTeamId: string | null, /** The person's own site, where the page's is "All sites". */ ownSiteId?: string | null) => void; readonly model: LendWindowModel; readonly actions: LendWindowActions } {
  const [state, setState] = useState<LendState>(CLOSED)
  const latest = useRef(options)
  latest.current = options
  const today = todayIn(pageTimeZone())
  const board = options.board ?? state.board
  const teams = options.teams ?? state.teams
  const people = useMemo(() => peopleByTeamOf(teams ? [...teams] : null), [teams])
  const lineOf = (teamId: string | null) => (teamId ? (people?.get(teamId)?.lineId ?? null) : null)

  /** What the window is made of, for the person who is open: said as unread when one of them gives no answer. */
  const read = useCallback(
    (employeeId: string, siteId: string | null) => {
      if (!api) return
      const mine = (next: Partial<LendState>) => setState((current) => (current.draft?.employeeId === employeeId && current.siteId === siteId ? { ...current, ...next } : current))
      const unread = () => mine({ unread: true })
      mine({ unread: false })
      // owr-s3-fin2 (row 18; teams.js:35 loanOf): the loan that runs now, else the next one planned. It needs the person, not a site: asked always.
      listLoans(api, { employeeId }).then((answer) => {
        const loan = answer.loans.find((row) => row.state === 'RUNNING') ?? [...answer.loans].filter((row) => row.state === 'PLANNED').sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0]
        mine({ running: loan ? { id: loan.id, version: loan.version, state: loan.state === 'RUNNING' ? 'RUNNING' : 'PLANNED', to: loan.toTeam?.name ?? loan.toLine.name, endsAt: loan.endsAt } : null })
      }, unread)
      // One site's board and teams, when the page holds none: never asked without a site (the API refuses it, and an empty window would say that
      // there is no other team).
      if (latest.current.board && latest.current.teams) return
      if (siteId === null) return unread()
      if (!latest.current.board) getTeamsBoard(api, siteId).then((board) => mine({ board }), unread)
      if (!latest.current.teams) listTeams(api, siteId).then((answer) => mine({ teams: answer.teams.filter((team) => team.status === 'ACTIVE') }), unread)
    },
    [api],
  )
  const open = useCallback(
    (person: { employeeId: string; name: string }, homeTeamId: string | null, ownSiteId?: string | null) => {
      const siteId = ownSiteId ?? latest.current.siteId ?? null
      // The board of another site is not this person's.
      setState((current) => ({ ...CLOSED, ...(current.siteId === siteId ? { board: current.board, teams: current.teams } : {}), siteId, draft: lendDraftOf(person, homeTeamId) }))
      read(person.employeeId, siteId)
    },
    [read],
  )

  const setDraft = (patch: Partial<LendDraft>) => setState((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, ...patch }, problem: null, held: null } : current))

  // ONE press lends to that team until that choice; what waits is said in the window.
  const press = (teamId: string, until: LendUntil) => {
    if (!api || !state.draft || state.busy) return
    const draft: LendDraft = { ...state.draft, toTeamId: teamId, until, picked: until === 'DAY' ? state.draft.picked || today : state.draft.picked }
    const lineId = lineOf(teamId)
    const held = lendHeldOf(draft, lineId, today)
    if (held || !lineId) {
      setState((current) => ({ ...current, draft, held: held ?? null, problem: null }))
      return
    }
    const startsAt = new Date(Math.ceil(Date.now() / 900_000) * 900_000).toISOString()
    const body = lendBodyOf(draft, lineId, today, startsAt, (day) => zonedInstant(day, '23:59', pageTimeZone()))
    if (!body) return
    setState((current) => ({ ...current, draft, busy: true, problem: null, held: null }))
    const running = state.running
    createLoan(api, running ? { ...body, replaces: { loanId: running.id, version: running.version } } : body)
      .then((loan) => {
        const team = board?.teams.find((each) => each.id === draft.toTeamId)
        setState((current) => ({ ...CLOSED, board: current.board, teams: current.teams, siteId: current.siteId }))
        latest.current.onDone({ key: 'lend.done', params: { name: draft.name, team: team?.name ?? '', date: formatDate(loan.endsAt, { locale: latest.current.locale, timeZone: pageTimeZone() }) } })
      })
      .catch((error: unknown) => setState((current) => ({ ...current, busy: false, problem: lendProblemOf(error) })))
  }

  // owr-s3-fin2 (row 18; teams.js:148 lendEnd): back to the home team now — a loan that runs ends now, one not begun is removed
  const back = () => {
    const running = state.running
    if (!api || !state.draft || !running || state.busy) return
    const name = state.draft.name
    setState((current) => ({ ...current, busy: true, problem: null, held: null }))
    ;(running.state === 'RUNNING' ? endLoan(api, running.id, { version: running.version }) : removeLoan(api, running.id, { version: running.version }))
      .then(() => {
        setState((current) => ({ ...CLOSED, board: current.board, teams: current.teams, siteId: current.siteId }))
        latest.current.onDone({ key: 'lend.backDone', params: { name } })
      })
      .catch((error: unknown) => setState((current) => ({ ...current, busy: false, problem: lendProblemOf(error) })))
  }

  const inWorkOf = new Map((board?.columns ?? []).flatMap((column) => (column.team ? [[column.team.id, column.load.inWork] as const] : [])))
  const draft = state.draft
  const homeName = draft?.homeTeamId ? (board?.teams.find((team) => team.id === draft.homeTeamId)?.name ?? null) : null
  return {
    open,
    model: {
      open: draft !== null,
      draft,
      homeName,
      unread: state.unread,
      reading: draft !== null && !state.unread && (board === null || teams === null),
      running: state.running ? { to: state.running.to, until: formatDate(state.running.endsAt, { locale: options.locale, timeZone: pageTimeZone() }) } : null,
      teams: draft ? lendTeamsOf(draft, board).map((team) => ({ ...team, inWork: inWorkOf.get(team.id) ?? null })) : [],
      today,
      maxDay: lendMaxDayOf(today),
      held: state.held,
      busy: state.busy,
      problem: state.problem,
    },
    actions: {
      onClose: () => setState((current) => (current.busy ? current : { ...CLOSED, board: current.board, teams: current.teams, siteId: current.siteId })),
      onPick: (day) => setDraft({ picked: day }),
      onReason: (reason) => setDraft({ reason }),
      onPress: press,
      onBack: back,
      onRetry: () => draft && read(draft.employeeId, state.siteId),
    },
  }
}
