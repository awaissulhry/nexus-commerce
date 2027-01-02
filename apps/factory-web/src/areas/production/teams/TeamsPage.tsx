'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useDepartments } from '../../../lib/department/use-departments'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { basketNameOf } from '../../../lib/production/basket-name'
import { useUndo } from '../../../lib/undo/use-undo'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { termOfAddress } from '../../../list-frame/filters/model' // N33
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { listTeams, type Team } from '../../people/_shared/api'
import { getStructure, getUnit, type Structure } from '../../people/structure/api'
import { STRUCTURE_NS, structureHref, treeOf } from '../../people/structure/model'
import { useUnitWindow } from '../../people/structure/use-unit-window'
import { useTeamPeople } from '../../people/team-people/use-team-people'
import { UnitWindow } from '../../people/structure/view/StructureWindows'
import { pictureReader } from '../../../lib/record-picture/api'
import { getTeamsBoard, type TeamsBoard } from './api'
import {
  BOARD_NS,
  boardModelOf,
  ORDER_TEAMS_NS,
  peopleByTeamOf,
  problemKeyOf,
  teamsRightsOf,
  type MemberModel,
  type Words,
} from './model'
import { TeamAsksPart } from '../baskets/parts/TeamAsksPart'
import { HandPerson } from '../hand/HandPerson'
import { HISTORY_RIGHT } from '../history/model'
import { useCoalesced, useLive } from '../_shared/hooks'
import { HAND_NS } from '../hand/model'
import { takeBackTask } from '../now/api'
import { askForTeam, readTeamsNow, type PersonNow, type TeamsNow, type Waiting } from './now-api'
import { givesOf, shareRowsOf, TEAMS_NOW_NS, withBasket, withStopped, type ShareRow } from './now-model'
import { useGiveWindow } from './use-give'
import { usePickTeam } from './use-pick-team'
import { useShareOut } from './use-share-out'
import { GivePersonWindow, ShareOutWindow } from './view/NowWindows'
import { useLendWindow } from './use-lend'
import { GiveTeamsWindow } from './view/GiveTeamsWindow'
import { LendWindow } from './view/LendWindow'
import { TeamsBoardView } from './view/TeamsBoardView'
import { newPersonHref } from '../../people/everybody/model'

/**
 * `/w/<company>/production/teams` (owb-ss7 7.1 + 7.2; design § 5za, § 5zd; prototype teams.js teamsPage, teamModal, lendModal) — the
 * Teams page's container. Reads the board of the site (GET /production/teams/board, owb-ss5) and, with people.view, today's teams
 * (GET /people/teams: each team's people and its line, for the person chips and a loan). A card's "Give to a team… / Change…" opens the
 * window (use-give.ts, PUT …/teams); a person opens "Lend {name}" (today's POST /people/loans; a team with no line waits in words).
 * "All sites" with several sites: the page asks for the site first (a team works on one site). Nothing is counted here: every figure
 * is the API's, a team's, never a person's.
 * S5 N25 (owner round 2026-12-17; picture office-person): a person opens "What ‹name› has now" — the leader's person window in the office
 * (../hand/HandPerson.tsx); "Lend…" stands in it. A reader without production.dispatch.view keeps the lend press.
 * owr-s3-fin3 (finish audit row 19; prototype teams.js:154 teamNew → `unew||team`, :64 the pencil → org.js:285 unitEditOpen →
 * `uedit|<id>`, org.js:294-295 unitSave): "New team…" and a column's pencil open the structure's unit window OVER this page (the same
 * hook, people/structure/use-unit-window.ts), with the structure read for it (only for a reader who may make units). A new team → its
 * People tab on People › Factory structure; an edit → "The profile is saved." here and the board read again; Cancel stays here.
 */
/** A burst of scans is one read. */
const LIVE_WAIT_MS = 1500

export function TeamsPage() {
  return (
    <WithMessages namespaces={[BOARD_NS, ORDER_TEAMS_NS, TEAMS_NOW_NS, HAND_NS, /* N33: the departments' names */ 'department', /* owr-s3-fin3: the unit window speaks the structure's words */ STRUCTURE_NS]}>
      {/* S5 N25: the hand acts' toasts and their Undo stand in the shell's one place, so they outlive the person's window */}
      <TeamsContainer />
    </WithMessages>
  )
}

function TeamsContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const locale = useLocale()
  const router = useRouter()
  const tStructure = useT(STRUCTURE_NS)
  const tNow = useT(TEAMS_NOW_NS)
  const pathname = usePathname()
  const prefix = pathname.replace(/\/production\/teams\/?$/, '')
  const f = termOfAddress(useSearchParams()) // N33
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
    // Nobody is asked without a site: the API reads one site's board.
    if (siteId === null) return setBoard({ value: null, problem: 'noSiteYours' })
    const id = ++readId.current
    setBoard((current) => ({ value: current.value, problem: null }))
    getTeamsBoard(api, siteId, undefined, f)
      .then((value) => id === readId.current && setBoard({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setBoard({ value: null, problem: problemKeyOf(error, false) }))
    if (rights.people)
      listTeams(api, siteId)
        .then((answer) => id === readId.current && setTeams(answer.teams.filter((team) => team.status === 'ACTIVE')))
        .catch(() => id === readId.current && setTeams(null))
  }, [api, siteId, mustChoose, rights.people, f])

  // Another site: its board is read from nothing. Another filter (N33) keeps the columns on screen until the answer is here.
  useEffect(() => {
    setBoard({ value: null, problem: null })
    setTeams(null)
  }, [api, siteId, mustChoose])
  useEffect(() => load(), [load])

  const give = useGiveWindow(api, {
    board: board.value,
    // owr-s3-15 (D12; teams.js:144 tmClear's toast): after "Take every team out" the page says the order has no team now
    onSaved: (answer) => {
      setNotice({ key: answer.rows.length > 0 ? 'notice.saved' : answer.restricted ? 'notice.noTeamNamed' : 'notice.noTeam' })
      load()
    },
  })

  // ---- Lend a person (today's loans API; owb-ss-lm3e: one hook with the person profile's "Lend…") ----
  const people = useMemo(() => peopleByTeamOf(teams), [teams])
  const lend = useLendWindow(api, {
    siteId,
    board: board.value,
    teams,
    locale,
    onDone: (words) => {
      setNotice(words)
      load()
    },
  })

  // ---- S5 N25 (picture office-person): a person pressed → what they have now and the hand acts; "Lend…" is a button of that window ----
  const hands = session.permissions.includes(HISTORY_RIGHT)
  const [handOf, setHandOf] = useState<{ readonly member: MemberModel; readonly team: { readonly id: string; readonly name: string } } | null>(null)
  const closeHand = () => setHandOf(null)

  // ---- New team… / a column's pencil: the unit window over this page (owr-s3-fin3; finish audit row 19; prototype teams.js:154, :64,
  // org.js:285, :294-295) ----
  // The structure is read only for a reader who may make or edit units (people.structure.manage): the window's parent, its site, the
  // names a new name may not repeat, its colour.
  const [structure, setStructure] = useState<{ value: Structure | null; problem: string | null }>({ value: null, problem: null })
  const structureId = useRef(0)
  const loadStructure = useCallback(() => {
    if (!rights.editTeam) return
    const id = ++structureId.current
    getStructure(api)
      .then((value) => id === structureId.current && setStructure({ value, problem: null }))
      .catch((error: unknown) => id === structureId.current && setStructure({ value: null, problem: problemKeyOf(error, false) }))
  }, [api, rights.editTeam])
  useEffect(() => loadStructure(), [loadStructure])
  const tree = useMemo(() => (structure.value ? treeOf(structure.value.units, structure.value.people) : null), [structure.value])
  const unitWindow = useUnitWindow(api, {
    tree,
    scope,
    groupWord: tStructure('kind.GROUP'),
    factsHref: session.permissions.includes('fields.manage') ? `${prefix}/admin/fields` : null,
    // org.js:295: a new team → its People tab ("Add its people now")
    onMade: (id) => router.push(structureHref(`${prefix}/people/structure`, { unit: id, tab: 'people', made: true })),
    // org.js:294: an edit closes in place — "The profile is saved." (the structure's words) and the board read again
    onSaved: () => {
      setNotice({ key: `${STRUCTURE_NS}:notice.saved` })
      load()
      loadStructure()
    },
  })
  const { openNew, openEdit } = unitWindow
  const teamPeople = useTeamPeople({
    sites: scope.sites,
    siteId,
    onDone: () => {
      load()
      loadStructure()
    },
    onNew: session.permissions.includes('people.employees.manage') || session.permissions.includes('workers.manage') ? (teamId) => router.push(newPersonHref(prefix, teamId)) : null,
  })
  // teams.js:154 teamNew (oeInit(null, rootUnits()[0], true)): under the top unit, as a team — as the structure page's `?new=team`. Pressed
  // before the structure is read: the window opens as soon as it is (or the read failed: at the top).
  const [newAsked, setNewAsked] = useState(false)
  useEffect(() => {
    if (!newAsked || (!tree && !structure.problem)) return
    setNewAsked(false)
    openNew(tree?.roots[0]?.unit.id ?? null, true)
  }, [newAsked, tree, structure.problem, openNew])
  // teams.js:64 the pencil (unitEditOpen): a team's id is its unit's; the unit is read for its people (the leader, the stand-in)
  const editTeam = (teamId: string) => {
    getUnit(api, teamId)
      .then(openEdit)
      .catch((error: unknown) => setNotice({ key: problemKeyOf(error, false) }))
  }

  // ---- who has what now, a basket for one person, share out, a team for one order: one press each, each with its Undo ----
  const [now, setNow] = useState<TeamsNow | null>(null)
  const loadNow = useCallback(() => {
    if (!hands || siteId === null) return setNow(null)
    readTeamsNow(api, siteId)
      .then(setNow)
      .catch(() => setNow(null)) // the page stands without it: the faces, as before
  }, [api, hands, siteId])
  useEffect(() => loadNow(), [loadNow])
  const changed = useCallback(() => {
    load()
    loadNow()
  }, [load, loadNow])
  const soon = useCoalesced(changed, LIVE_WAIT_MS)
  useLive((change) => (/^(production\.|workorder\.|sales_order\.)/.test(change.type) ? soon() : undefined), soon)

  const { departments } = useDepartments(api)
  const departmentsById = useMemo(() => new Map(departments.flatMap((department) => (department.id ? [[department.id, department] as const] : []))), [departments])
  const [givingTo, setGivingTo] = useState<PersonNow | null>(null)
  const [sharing, setSharing] = useState<readonly ShareRow[] | null>(null)
  const share = useShareOut({
    onDone: () => {
      setGivingTo(null)
      setSharing(null)
    },
    onChanged: changed,
    onStopped: (stopped) => setSharing((rows) => (rows ? withStopped(rows, stopped) : rows)),
  })
  const giveBasket = (person: PersonNow, basket: Waiting) => {
    const code = basketNameOf(basket.code)
    share.send([{ workerId: person.workerId, bundleIds: [basket.bundleId] }], { button: tNow('give.act', { code, name: person.name }), done: tNow('said.gave', { code, name: person.name }) })
  }
  const pick = usePickTeam(api, { board: board.value, onWhole: (card) => give.open(card.orderId, `${card.number} · ${card.customerCode}`), onChanged: changed })

  // "New team…" for who may not make one: a card for a person who may.
  const { doneWithUndo } = useUndo()
  const askNewTeam = () => {
    if (siteId === null) return
    askForTeam(api, { siteId, title: tNow('newTeam.title', { site: scope.sites.find((site) => site.id === siteId)?.name ?? '' }) }, newIdempotencyKey())
      .then((asked) =>
        doneWithUndo({
          message: asked.asked ? tNow('newTeam.asked', { name: asked.asked }) : tNow('newTeam.askedNobody'),
          undo: async (key) => void (await takeBackTask(api, asked.task, key)),
        }),
      )
      .catch((error: unknown) => setNotice({ key: problemKeyOf(error, false) }))
  }

  const model = {
    now,
    gives: session.permissions.includes('production.dispatch.manage'),
    asksTeam: !rights.newTeam && rights.give && session.permissions.includes('tasks.manage'),
    prefix,
    rights,
    state: mustChoose ? ('site' as const) : board.value ? ('ready' as const) : board.problem ? ('failed' as const) : ('reading' as const),
    problem: board.problem,
    board: board.value ? boardModelOf(board.value, people, f !== '') : null,
    f,
    sites: scope.sites.map((site) => ({ id: site.id, name: site.name })),
    notice,
    readPictures,
    hands,
  }

  return (
    <>
      <TeamsBoardView
        asks={<TeamAsksPart key={siteId ?? 'all'} siteId={siteId} /> /* another site: nothing of this one stays */}
        model={model}
        actions={{
          onRetry: load,
          onSite: (id) => scope.setSite(id),
          onGive: pick.open,
          onDropOrder: pick.give,
          onGiveBasket: (person) => {
            share.clear()
            setGivingTo(person)
          },
          onShareOut: () => {
            share.clear()
            setSharing(now ? shareRowsOf(now) : null)
          },
          onAskNewTeam: askNewTeam,
          onLend: (member, teamId) => lend.open(member, teamId),
          onPerson: (member, team) => setHandOf({ member, team }),
          // Who keeps the teams makes one with its people in one window; who only keeps the structure makes the unit, as before.
          onNewTeam: () => (session.permissions.includes('people.teams.manage') ? teamPeople.openNew() : setNewAsked(true)),
          onEditTeam: editTeam,
          onDismissNotice: () => setNotice(null),
          onFilter: (term) => router.replace(term ? `${pathname}?f=${encodeURIComponent(term)}` : pathname, { scroll: false }),
        }}
      />
      {pick.window}
      {givingTo && now ? <GivePersonWindow person={givingTo} now={now} departments={departmentsById} busy={share.busy} problem={share.problem} onGive={(basket) => giveBasket(givingTo, basket)} onClose={() => setGivingTo(null)} /> : null}
      {sharing && now ? (
        <ShareOutWindow
          rows={sharing}
          now={now}
          busy={share.busy}
          problem={share.problem}
          onRow={(workerId, bundleId) => setSharing(withBasket(sharing, workerId, bundleId))}
          onShare={() => {
            const gives = givesOf(sharing)
            share.send(gives, { button: tNow('share.act', { count: gives.length }), done: tNow('said.shared', { count: gives.length }) })
          }}
          onClose={() => setSharing(null)}
        />
      ) : null}
      {share.window}
      <GiveTeamsWindow model={give.model} actions={give.actions} />
      <LendWindow model={lend.model} actions={lend.actions} />
      {teamPeople.window}
      {handOf ? (
        <HandPerson
          key={handOf.member.employeeId}
          member={handOf.member}
          team={handOf.team}
          prefix={prefix}
          onLend={
            rights.lend && !handOf.member.isLead
              ? () => {
                  closeHand()
                  lend.open(handOf.member, handOf.team.id)
                }
              : null
          }
          onClose={closeHand}
          onChanged={changed}
        />
      ) : null}
      <UnitWindow model={unitWindow.model} actions={unitWindow.actions} />
    </>
  )
}
