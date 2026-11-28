'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { formatDate } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { createLoan, listTeams, type Team } from '../../people/_shared/api'
import { TIME_ZONE, todayIn, zonedInstant } from '../../people/_shared/model'
import { getTeamsBoard, type TeamsBoard } from './api'
import { lendBodyOf, lendDraftOf, lendHeldOf, lendMaxDayOf, lendProblemOf, lendTeamsOf, peopleByTeamOf, type LendDraft, type LendUntil, type Words } from './model'
import type { LendWindowActions, LendWindowModel } from './view/LendWindow'

/**
 * owb-ss-lm3e — "Lend {name}" as ONE hook for its two doors: a person chip of the Teams page and the person profile's band (People ›
 * Factory structure, prototype personBand "Lend…"). One press lends to a team until a choice (today's POST /people/loans; a team with no
 * line waits in words, L9). A page that holds the board and today's teams passes them; else they are read for the site when the window
 * opens. Done → `onDone(words)` (the page says it and reads again).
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

interface LendState {
  readonly draft: LendDraft | null
  readonly busy: boolean
  readonly problem: string | null
  readonly held: Words | null
  readonly board: TeamsBoard | null
  readonly teams: readonly Team[] | null
}

const CLOSED: LendState = { draft: null, busy: false, problem: null, held: null, board: null, teams: null }

export function useLendWindow(api: ApiClient | null, options: LendOptions): { readonly open: (person: { employeeId: string; name: string }, homeTeamId: string | null) => void; readonly model: LendWindowModel; readonly actions: LendWindowActions } {
  const [state, setState] = useState<LendState>(CLOSED)
  const latest = useRef(options)
  latest.current = options
  const today = todayIn(TIME_ZONE)
  const board = options.board ?? state.board
  const teams = options.teams ?? state.teams
  const people = useMemo(() => peopleByTeamOf(teams ? [...teams] : null), [teams])
  const lineOf = (teamId: string | null) => (teamId ? (people?.get(teamId)?.lineId ?? null) : null)

  const open = useCallback(
    (person: { employeeId: string; name: string }, homeTeamId: string | null) => {
      setState((current) => ({ ...CLOSED, board: current.board, teams: current.teams, draft: lendDraftOf(person, homeTeamId) }))
      if (!api) return
      const siteId = latest.current.siteId ?? null
      if (!latest.current.board) getTeamsBoard(api, siteId).then((read) => setState((current) => ({ ...current, board: read }))).catch(() => undefined)
      if (!latest.current.teams)
        listTeams(api, siteId)
          .then((answer) => setState((current) => ({ ...current, teams: answer.teams.filter((team) => team.status === 'ACTIVE') })))
          .catch(() => undefined)
    },
    [api],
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
    const body = lendBodyOf(draft, lineId, today, startsAt, (day) => zonedInstant(day, '23:59', TIME_ZONE))
    if (!body) return
    setState((current) => ({ ...current, draft, busy: true, problem: null, held: null }))
    createLoan(api, body)
      .then((loan) => {
        const team = board?.teams.find((each) => each.id === draft.toTeamId)
        setState((current) => ({ ...CLOSED, board: current.board, teams: current.teams }))
        latest.current.onDone({ key: 'lend.done', params: { name: draft.name, team: team?.name ?? '', date: formatDate(loan.endsAt, { locale: latest.current.locale, timeZone: TIME_ZONE }) } })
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
      teams: draft ? lendTeamsOf(draft, board).map((team) => ({ ...team, inWork: inWorkOf.get(team.id) ?? null })) : [],
      today,
      maxDay: lendMaxDayOf(today),
      held: state.held,
      busy: state.busy,
      problem: state.problem,
    },
    actions: {
      onClose: () => setState((current) => (current.busy ? current : { ...CLOSED, board: current.board, teams: current.teams })),
      onPick: (day) => setDraft({ picked: day }),
      onReason: (reason) => setDraft({ reason }),
      onPress: press,
    },
  }
}
