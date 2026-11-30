'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { listTeams, type Team } from '../../people/_shared/api'
import { pictureReader } from '../../../lib/record-picture/api'
import { getTeamsBoard, type TeamsBoard } from './api'
import {
  BOARD_NS,
  boardModelOf,
  ORDER_TEAMS_NS,
  peopleByTeamOf,
  problemKeyOf,
  teamsRightsOf,
  type Words,
} from './model'
import { TeamAsksPart } from '../baskets/parts/TeamAsksPart'
import { useGiveWindow } from './use-give'
import { useLendWindow } from './use-lend'
import { GiveTeamsWindow } from './view/GiveTeamsWindow'
import { LendWindow } from './view/LendWindow'
import { TeamsBoardView } from './view/TeamsBoardView'

/**
 * `/w/<company>/production/teams` (owb-ss7 7.1 + 7.2; design § 5za, § 5zd; prototype teams.js teamsPage, teamModal, lendModal) — the
 * Teams page's container. Reads the board of the site (GET /production/teams/board, owb-ss5) and, with people.view, today's teams
 * (GET /people/teams: each team's people and its line, for the person chips and a loan). A card's "Give to a team… / Change…" opens the
 * window (use-give.ts, PUT …/teams); a person opens "Lend {name}" (today's POST /people/loans; a team with no line waits in words).
 * "All sites" with several sites: the page asks for the site first (a team works on one site). Nothing is counted here: every figure
 * is the API's, a team's, never a person's.
 */
export function TeamsPage() {
  return (
    <WithMessages namespaces={[BOARD_NS, ORDER_TEAMS_NS]}>
      <TeamsContainer />
    </WithMessages>
  )
}

function TeamsContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const locale = useLocale()
  const pathname = usePathname()
  const prefix = pathname.replace(/\/production\/teams\/?$/, '')
  const rights = useMemo(() => teamsRightsOf(session.permissions), [session.permissions])
  const readPictures = useMemo(() => pictureReader(api), [api])
  const siteId = scope.siteId ?? (scope.sites.length === 1 ? scope.sites[0]!.id : null)
  const mustChoose = siteId === null && scope.sites.length > 1

  const [board, setBoard] = useState<{ value: TeamsBoard | null; problem: string | null }>({ value: null, problem: null })
  const [teams, setTeams] = useState<readonly Team[] | null>(null)
  const [notice, setNotice] = useState<Words | null>(null)
  const readId = useRef(0)

  const load = useCallback(() => {
    if (mustChoose) return
    const id = ++readId.current
    setBoard((current) => ({ value: current.value, problem: null }))
    getTeamsBoard(api, siteId)
      .then((value) => id === readId.current && setBoard({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setBoard({ value: null, problem: problemKeyOf(error, false) }))
    if (rights.people)
      listTeams(api, siteId)
        .then((answer) => id === readId.current && setTeams(answer.teams.filter((team) => team.status === 'ACTIVE')))
        .catch(() => id === readId.current && setTeams(null))
  }, [api, siteId, mustChoose, rights.people])

  useEffect(() => {
    setBoard({ value: null, problem: null })
    setTeams(null)
    load()
  }, [load])

  const give = useGiveWindow(api, {
    board: board.value,
    // owr-s3-15 (D12; teams.js:144 tmClear's toast): after "Take every team out" the page says the order has no team now
    onSaved: (answer) => {
      setNotice({ key: answer.rows.length === 0 ? 'notice.noTeam' : 'notice.saved' })
      load()
    },
  })

  // ---- Lend a person (today's loans API; owb-ss-lm3e: one hook with the person profile's "Lend…") ----
  const people = useMemo(() => peopleByTeamOf(teams), [teams])
  const lend = useLendWindow(api, {
    board: board.value,
    teams,
    locale,
    onDone: (words) => {
      setNotice(words)
      load()
    },
  })

  const model = {
    prefix,
    rights,
    state: mustChoose ? ('site' as const) : board.value ? ('ready' as const) : board.problem ? ('failed' as const) : ('reading' as const),
    problem: board.problem,
    board: board.value ? boardModelOf(board.value, people) : null,
    sites: scope.sites.map((site) => ({ id: site.id, name: site.name })),
    notice,
    newTeamHref: `${prefix}/people/structure?new=team`,
    readPictures,
  }


  return (
    <>
      <TeamsBoardView
        asks={<TeamAsksPart siteId={siteId} />}
        model={model}
        actions={{
          onRetry: load,
          onSite: (id) => scope.setSite(id),
          onGive: (card) => give.open(card.orderId, `${card.number} · ${card.customerCode}`),
          onLend: (member, teamId) => lend.open(member, teamId),
          onDismissNotice: () => setNotice(null),
        }}
      />
      <GiveTeamsWindow model={give.model} actions={give.actions} />
      <LendWindow model={lend.model} actions={lend.actions} />
    </>
  )
}
