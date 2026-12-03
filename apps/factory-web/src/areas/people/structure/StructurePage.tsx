'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { departmentOfAnswer, type DepartmentAnswer } from '../../../lib/department/model'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { getProductionCustomers } from '../../production/_shared/customer/use-customers'
import { listRoles } from '../../admin/shared/api'
import { applyMoves, createEmployee, listLoans, setTeamLead, startLeaving } from '../_shared/api'
// owr-s3-5 step 4 (R6 B8): a person's own facts through the generic fields read and write (record type EMPLOYEE).
import { readValues, writeValues, type RecordValues } from '../../../record-panels/custom-fields/api'
import { todayIn, TIME_ZONE } from '../_shared/model'
import { problemKeyOf } from '../../production/teams/model'
import {
  applyReadyMade,
  closeUnit,
  createUnit,
  getEmployeeFacts,
  getOwnFacts,
  getEmployeeCanWorkIn,
  getStructure,
  getUnit,
  mergeUnits,
  moveUnit,
  patchEmployee,
  patchUnit,
  personHistory,
  previewReadyMade,
  READY_MADE,
  unitHistory,
  type EmployeeFacts,
  type HistoryRow,
  type ReadyMade,
  type ReadyMadePreview,
  type Structure,
  type UnitRecord,
} from './api'
import {
  addDraftOf,
  addHeldOf,
  bossOf,
  chainOf,
  closeBlockersOf,
  isAsk,
  keepMerge,
  leaderChanged,
  leftRowOf,
  mergeBodyOf,
  mergeCandidatesOf,
  mergeDraftOf,
  mergeHeldOf,
  mergeLeadersOf,
  mergeMovesOf,
  moveAskOf,
  moveChoicesOf,
  moveTargetsOf,
  newUnitDraftOf,
  newUnitParentOf,
  openOrdersOf,
  personBodyOf,
  personDraftOf,
  personFlagsOf,
  personHeldOf,
  pickColour,
  pickIcon,
  pickLetters,
  HISTORY_RIGHT,
  LEAVERS_RIGHT,
  LOANS_RIGHT,
  ownFactChangesOf,
  ownFactsHeldOf,
  ownFactsOf,
  takeOutHeldOf,
  MEMBERS_READ_MAX,
  SKILLS_RIGHT,
  personTabsOf,
  STRUCTURE_NS,
  structureHref,
  structureRightsOf,
  tabOf,
  termsOf,
  tickMerge,
  toggleWorksFor,
  treeOf,
  unitBodyOf,
  unitDraftOf,
  unitHeldOf,
  unitTabsOf,
  withLeader,
  type AddDraft,
  type Drag,
  type MergeDraft,
  type MoveAsk,
  type PersonDraft,
  type UnitDraft,
  type Words,
} from './model'
import { PersonProfileView } from './view/PersonProfileView'
import { StructureView } from './view/StructureView'
import { AddPersonWindow, CloseWindow, MergeWindow, MoveWindow, PersonWindow, ReadyMadeWindow, TakeOutWindow, UnitWindow } from './view/StructureWindows'
import { BOARD_NS } from '../../production/teams/model'
import { useLendWindow } from '../../production/teams/use-lend'
import { LendWindow } from '../../production/teams/view/LendWindow'
import { UnitProfileView } from './view/UnitProfileView'

/**
 * `/w/<company>/people/structure` (owb-ss8 8.1 + 8.2; design § 5zb, § 5zd; prototype org.js) — People › Factory structure's container.
 * One page, three faces by its address (no new route): the chart / list (`?view=chart|list`), a unit's profile (`?unit=<id>&tab=…`) and
 * a person's profile (`?person=<id>&tab=…`). Reads GET /people/structure (owb-ss5), the open unit (GET /people/units/:id) and its
 * history, the open person (today's GET /people/employees/:id) and theirs. Every change is one command, then the structure (and the open
 * profile) is read again. `?new=team` (the Teams page's "New team…") opens "A new unit" as a team.
 */
export function StructurePage() {
  return (
    <WithMessages namespaces={[STRUCTURE_NS, BOARD_NS, /* owr-s3-15: the section kit's ⓘ is named in the `orders` words ("About …") */ 'orders']}>
      <StructureContainer />
    </WithMessages>
  )
}

type Read<T> = { readonly value: T | null; readonly problem: string | null }
const EMPTY = { value: null, problem: null }

function StructureContainer() {
  const t = useT(STRUCTURE_NS)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const path = pathname.replace(/\/$/, '')
  const prefix = path.replace(/\/people\/structure$/, '')
  const terms = useMemo(() => termsOf(params), [params?.toString()])
  const today = todayIn(TIME_ZONE)

  const [structure, setStructure] = useState<Read<Structure>>(EMPTY)
  const [unit, setUnit] = useState<Read<UnitRecord>>(EMPTY)
  const [facts, setFacts] = useState<Read<EmployeeFacts>>(EMPTY)
  // owr-s3-5 step 4 (R6 B8): the person's own facts — the Facts rows (GET /people/employees/:id/facts: never a figure) and the text
  // fields Edit the profile types (GET /fields/values/EMPLOYEE/:id); null: not read, or none to read.
  const [ownRows, setOwnRows] = useState<readonly { label: string; value: string }[] | null>(null)
  const [own, setOwn] = useState<RecordValues | null>(null)
  // owb-ss-lm3e: "Can work in" — owr-s3-fin1: the departments of the open person (today's skills read names them, people.skills.view);
  // null: not read / no right.
  const [skills, setSkills] = useState<readonly DepartmentAnswer[] | null>(null)
  const skillsRight = session.permissions.includes(SKILLS_RIGHT)
  // owb-ss-lm3h (prototype People tab): each member's departments (owr-s3-fin1) and today's loan, read for the open unit's People tab only.
  const [unitPeople, setUnitPeople] = useState<{ canWorkIn: ReadonlyMap<string, readonly DepartmentAnswer[]> | null; loans: ReadonlyMap<string, { to: string; until: string }> | null }>({ canWorkIn: null, loans: null })
  const [history, setHistory] = useState<{ rows: readonly HistoryRow[] | null; problem: string | null }>({ rows: null, problem: null })
  const [query, setQuery] = useState('')
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<Words | null>(null)
  const readId = useRef(0)

  const tree = useMemo(() => (structure.value ? treeOf(structure.value.units, structure.value.people) : null), [structure.value])
  const rights = structureRightsOf(session.permissions, structure.value?.may.manage ?? false)
  const peopleRight = rights.manage && session.permissions.includes('people.teams.manage')
  const addPerson = rights.editPerson && peopleRight

  const loadStructure = useCallback(() => {
    const id = ++readId.current
    getStructure(api)
      .then((value) => id === readId.current && setStructure({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setStructure({ value: null, problem: problemKeyOf(error, false) }))
  }, [api])

  const historyRight = session.permissions.includes(HISTORY_RIGHT)
  const loadProfile = useCallback(() => {
    if (terms.unit) {
      setUnit((current) => ({ value: current.value?.id === terms.unit ? current.value : null, problem: null }))
      getUnit(api, terms.unit)
        .then((value) => setUnit({ value, problem: null }))
        .catch((error: unknown) => setUnit({ value: null, problem: problemKeyOf(error, false) }))
      if (terms.tab === 'history' && historyRight)
        unitHistory(api, terms.unit)
          .then((rows) => setHistory({ rows, problem: null }))
          .catch((error: unknown) => setHistory({ rows: null, problem: problemKeyOf(error, false) }))
    } else if (terms.person) {
      getEmployeeFacts(api, terms.person)
        .then((value) => setFacts({ value, problem: null }))
        .catch((error: unknown) => setFacts({ value: null, problem: problemKeyOf(error, false) }))
      getOwnFacts(api, terms.person)
        .then((answer) => setOwnRows(answer.facts))
        .catch(() => setOwnRows(null)) // no own facts to show (no field, no right): Facts keeps its three rows
      readValues(api, 'EMPLOYEE', terms.person)
        .then(setOwn)
        .catch(() => setOwn(null))
      if (skillsRight)
        getEmployeeCanWorkIn(api, terms.person)
          .then(setSkills)
          .catch(() => setSkills(null))
      if (terms.tab === 'history' && historyRight)
        personHistory(api, terms.person)
          .then((rows) => setHistory({ rows, problem: null }))
          .catch((error: unknown) => setHistory({ rows: null, problem: problemKeyOf(error, false) }))
    }
  }, [api, terms.unit, terms.person, terms.tab, historyRight, skillsRight])

  // owr-s3-fin2 (audit row 10; org.js:132, :136): the Overview's At a glance names the departments its people can work in, so the
  // members' departments are read on the Overview too (the loans only for the People tab).
  const unitTab = tabOf(terms.tab, unitTabsOf(historyRight))
  const peopleOf = unit.value && (unitTab === 'people' || unitTab === 'overview') ? unit.value : null
  const loansToo = unitTab === 'people'
  useEffect(() => {
    setUnitPeople({ canWorkIn: null, loans: null })
    if (!peopleOf) return
    let alive = true
    const members = peopleOf.members.slice(0, MEMBERS_READ_MAX)
    if (skillsRight)
      Promise.all(members.map((row) => getEmployeeCanWorkIn(api, row.employeeId).then((departments) => [row.employeeId, departments] as const).catch(() => [row.employeeId, [] as readonly DepartmentAnswer[]] as const)))
        .then((pairs) => alive && setUnitPeople((current) => ({ ...current, canWorkIn: new Map(pairs) })))
    if (historyRight && loansToo)
      listLoans(api, { siteId: peopleOf.siteId })
        .then((answer) => alive && setUnitPeople((current) => ({ ...current, loans: new Map(answer.loans.filter((loan) => loan.state !== 'ENDED' && members.some((row) => row.employeeId === loan.employeeId)).map((loan) => [loan.employeeId, { to: loan.toTeam?.name ?? loan.toLine.name, until: loan.endsAt }])) })))
        .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [peopleOf, loansToo, api, skillsRight, historyRight])

  useEffect(() => loadStructure(), [loadStructure])
  useEffect(() => {
    setHistory({ rows: null, problem: null })
    setFacts(EMPTY)
    setOwnRows(null)
    setOwn(null)
    setSkills(null)
    loadProfile()
  }, [loadProfile])

  const reload = useCallback(() => {
    loadStructure()
    loadProfile()
  }, [loadStructure, loadProfile])

  const go = useCallback((next: Parameters<typeof structureHref>[1]) => router.push(structureHref(path, next), { scroll: false }), [router, path])

  // ---- Edit the profile / A new unit ----
  const [unitWin, setUnitWin] = useState<{ draft: UnitDraft | null; record: UnitRecord | null; busy: boolean; problem: string | null }>({ draft: null, record: null, busy: false, problem: null })
  // owr-b-44: ONE key per New unit window — every press of Save sends it, so the API makes the unit once (a second press replays it).
  const newUnitKey = useRef(newIdempotencyKey())
  const [customers, setCustomers] = useState<readonly { id: string; name: string }[] | null>(null)
  const readCustomers = useCallback(() => {
    if (customers) return
    getProductionCustomers(api, 'work-orders')
      .then((answer) => setCustomers(answer.customers.map((party) => ({ id: party.id, name: party.name }))))
      .catch(() => setCustomers([]))
  }, [api, customers])
  const openNewUnit = useCallback(
    (parentId: string | null, takesOrders = false) => {
      const parent = parentId ? tree?.byId.get(parentId)?.unit : null
      const siteId = parent?.siteId ?? scope.siteId ?? tree?.roots[0]?.unit.siteId ?? scope.sites[0]?.id ?? ''
      // owr-s3-15 (org.js:184 oeInit): under the unit asked for, else the first unit at the top that is no team; none: the top
      newUnitKey.current = newIdempotencyKey()
      setUnitWin({ draft: newUnitDraftOf({ siteId, parentId: newUnitParentOf(tree, parentId), takesOrders, count: tree?.order.length ?? 0, kindWord: t('kind.GROUP') }), record: null, busy: false, problem: null })
      readCustomers()
    },
    [tree, scope.siteId, scope.sites, readCustomers, t],
  )
  const openEditUnit = useCallback(() => {
    if (!unit.value) return
    setUnitWin({ draft: unitDraftOf(unit.value), record: unit.value, busy: false, problem: null })
    readCustomers()
  }, [unit.value, readCustomers])

  // ?new=team (the Teams page's "New team…"): once, when the structure is read and the person may change it.
  const newDone = useRef(false)
  useEffect(() => {
    if (!terms.newTeam || newDone.current || !tree || !rights.manage) return
    newDone.current = true
    openNewUnit(tree.roots[0]?.unit.id ?? null, true)
    router.replace(structureHref(path, { view: terms.view }), { scroll: false })
  }, [terms.newTeam, terms.view, tree, rights.manage, openNewUnit, router, path])

  // owb-ss-lm3c: ?unit=<id>&edit=1 (the Teams page's pencil): "Edit the profile" once, when the unit is read and the person may change it.
  const editDone = useRef(false)
  useEffect(() => {
    if (!terms.edit || editDone.current || !unit.value || unit.value.id !== terms.unit || !rights.manage) return
    editDone.current = true
    openEditUnit()
    router.replace(structureHref(path, { unit: terms.unit, tab: terms.tab }), { scroll: false })
  }, [terms.edit, terms.unit, terms.tab, unit.value, rights.manage, openEditUnit, router, path])

  const setUnitDraft = (next: (draft: UnitDraft) => UnitDraft) => setUnitWin((current) => (current.draft && !current.busy ? { ...current, draft: next(current.draft), problem: null } : current))
  const otherNames = (tree?.order ?? []).filter((node) => node.unit.id !== unitWin.draft?.id).map((node) => node.unit.name)
  const unitHeld = unitWin.draft ? unitHeldOf(unitWin.draft, otherNames) : null
  const saveUnit = async () => {
    const draft = unitWin.draft
    if (!draft || unitWin.busy || unitHeld) return
    setUnitWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      if (draft.id === null) {
        const made = await createUnit(api, { ...unitBodyOf(draft), siteId: draft.siteId, parentId: draft.parentId }, newUnitKey.current)
        setUnitWin({ draft: null, record: null, busy: false, problem: null })
        setNotice({ key: 'notice.made', params: { name: draft.name.trim() } })
        loadStructure()
        go({ unit: made.id, tab: 'people' })
      } else {
        let version = draft.version
        if (leaderChanged(draft, unitWin.record)) version = (await setTeamLead(api, draft.id, { version, employeeId: draft.leaderId })).version
        await patchUnit(api, draft.id, { ...unitBodyOf(draft), version })
        setUnitWin({ draft: null, record: null, busy: false, problem: null })
        setNotice({ key: 'notice.saved' })
        reload()
      }
    } catch (error) {
      setUnitWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  // ---- Move (drag or Move…) ----
  const [moveWin, setMoveWin] = useState<{ drag: Drag | null; ask: MoveAsk | null; refusal: Words | null; query: string; busy: boolean; problem: string | null }>({ drag: null, ask: null, refusal: null, query: '', busy: false, problem: null })
  const nameOf = (drag: Drag | null): string => {
    if (!drag || !tree) return ''
    if (drag.kind === 'unit') return tree.byId.get(drag.id)?.unit.name ?? ''
    return [...tree.order.flatMap((node) => node.here), ...tree.loose].find((row) => row.employeeId === drag.id)?.name ?? ''
  }
  const askMove = (drag: Drag, target: string | null) => {
    if (!tree) return
    const ask = moveAskOf(tree, drag, target)
    setMoveWin({ drag, ask: isAsk(ask) ? ask : null, refusal: isAsk(ask) ? null : ask, query: '', busy: false, problem: null })
  }
  const doMove = async () => {
    const ask = moveWin.ask
    if (!ask || moveWin.busy) return
    setMoveWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      if (ask.kind === 'unit') await moveUnit(api, ask.unitId, ask.parentId)
      else await applyMoves(api, [{ employeeId: ask.employeeId, teamId: ask.unitId }], newIdempotencyKey())
      setNotice({ key: ask.kind === 'person' ? 'notice.movedPerson' : ask.to === null ? 'notice.movedTop' : 'notice.movedUnit', params: { name: nameOf(moveWin.drag), to: ask.to ?? '' } })
      setMoveWin({ drag: null, ask: null, refusal: null, query: '', busy: false, problem: null })
      reload()
    } catch (error) {
      setMoveWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  // ---- Merge ----
  const [mergeWin, setMergeWin] = useState<{ draft: MergeDraft | null; query: string; busy: boolean; problem: string | null }>({ draft: null, query: '', busy: false, problem: null })
  const setMerge = (next: (draft: MergeDraft) => MergeDraft) => setMergeWin((current) => (current.draft && !current.busy ? { ...current, draft: next(current.draft), problem: null } : current))
  const doMerge = async () => {
    const draft = mergeWin.draft
    if (!draft || mergeWin.busy || mergeHeldOf(draft)) return
    setMergeWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      await mergeUnits(api, mergeBodyOf(draft))
      setMergeWin({ draft: null, query: '', busy: false, problem: null })
      setNotice({ key: 'notice.merged', params: { name: draft.name.trim() } })
      loadStructure()
      go({ unit: draft.keepId, tab: 'people' })
    } catch (error) {
      setMergeWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  // ---- Close ----
  const [closeWin, setCloseWin] = useState<{ unitId: string | null; busy: boolean; problem: string | null }>({ unitId: null, busy: false, problem: null })
  const closeNode = closeWin.unitId ? (tree?.byId.get(closeWin.unitId) ?? null) : null
  const closeRecord = unit.value && unit.value.id === closeWin.unitId ? unit.value : null
  const doClose = async () => {
    if (!closeNode || closeWin.busy) return
    setCloseWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      await closeUnit(api, closeNode.unit.id)
      setCloseWin({ unitId: null, busy: false, problem: null })
      setNotice({ key: 'notice.closed', params: { name: closeNode.unit.name } })
      loadStructure()
      go(closeNode.unit.parentId ? { unit: closeNode.unit.parentId } : {})
    } catch (error) {
      setCloseWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  // ---- Ready-made ----
  const [ready, setReady] = useState<{ open: boolean; pick: ReadyMade | null; preview: ReadyMadePreview | null; reading: boolean; busy: boolean; problem: string | null }>({ open: false, pick: null, preview: null, reading: false, busy: false, problem: null })
  // owb-ss-lm3h (prototype orgtpl "in use"): when the window opens, the three previews say which one the factory has (it changes nothing).
  const [readyInUse, setReadyInUse] = useState<ReadyMade | null>(null)
  useEffect(() => {
    if (!ready.open) return
    let alive = true
    setReadyInUse(null)
    Promise.all(READY_MADE.map((kind) => previewReadyMade(api, kind).then((answer) => ({ kind, same: answer.rows.length === 0 }))))
      .then((answers) => alive && setReadyInUse(answers.find((answer) => answer.same)?.kind ?? null))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [ready.open, api])
  const pickReady = (kind: ReadyMade) => {
    setReady((current) => ({ ...current, pick: kind, preview: null, reading: true, problem: null }))
    previewReadyMade(api, kind)
      .then((preview) => setReady((current) => (current.pick === kind ? { ...current, preview, reading: false } : current)))
      .catch((error: unknown) => setReady((current) => (current.pick === kind ? { ...current, reading: false, problem: problemKeyOf(error, false) } : current)))
  }
  const doReady = async () => {
    if (!ready.pick || ready.busy) return
    const kind = ready.pick
    setReady((current) => ({ ...current, busy: true, problem: null }))
    try {
      await applyReadyMade(api, kind)
      setReady({ open: false, pick: null, preview: null, reading: false, busy: false, problem: null })
      setNotice({ key: `notice.ready.${kind}` })
      loadStructure()
    } catch (error) {
      setReady((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  // ---- Edit the person / Add a person / Make leader ----
  // owb-ss-lm3e (prototype personBand): "Lend…" (today's loans, the Teams page's hook) and "Take the person out…" (today's team moves:
  // the membership ends, the person is in no unit then).
  const locale = useLocale()
  const lend = useLendWindow(api, {
    siteId: scope.siteId ?? (scope.sites.length === 1 ? scope.sites[0]!.id : null),
    locale,
    onDone: (words) => {
      setNotice({ key: 'notice.lent', params: words.params })
      reload()
    },
  })
  // owr-s3-5 step 4 (R6 B7; prototype org.js premove): Take out starts TODAY's leaver steps (the last working day: today by default).
  const [takeOut, setTakeOut] = useState<{ open: boolean; lastDay: string; busy: boolean; problem: string | null }>({ open: false, lastDay: today, busy: false, problem: null })
  const doTakeOut = async (employeeId: string, name: string) => {
    if (takeOut.busy || takeOutHeldOf(takeOut.lastDay)) return
    setTakeOut((current) => ({ ...current, busy: true, problem: null }))
    try {
      await startLeaving(api, employeeId, { lastWorkingDay: takeOut.lastDay })
      setTakeOut({ open: false, lastDay: today, busy: false, problem: null })
      setNotice({ key: 'notice.takenOut', params: { name } })
      reload()
    } catch (error) {
      setTakeOut((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  const [personWin, setPersonWin] = useState<{ draft: PersonDraft | null; busy: boolean; problem: string | null }>({ draft: null, busy: false, problem: null })
  // owr-s3-5 step 4: the own facts typed in Edit the profile (by field code); written through the generic fields after the person.
  const [ownTyped, setOwnTyped] = useState<Readonly<Record<string, string>>>({})
  const ownFacts = useMemo(() => ownFactsOf(own, locale), [own, locale])
  const ownEdit = rights.editPerson && own?.canEdit === true
  const setPerson = (patch: Partial<PersonDraft>) => setPersonWin((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, ...patch }, problem: null } : current))
  const savePerson = async () => {
    const draft = personWin.draft
    if (!draft || personWin.busy || personHeldOf(draft) || ownFactsHeldOf(ownTyped)) return
    setPersonWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      await patchEmployee(api, draft.employeeId, personBodyOf(draft, rights.phone))
      const changes = ownEdit ? ownFactChangesOf(ownFacts, ownTyped) : []
      if (changes.length > 0) setOwn(await writeValues(api, 'EMPLOYEE', draft.employeeId, changes, newIdempotencyKey()))
      setOwnTyped({})
      setPersonWin({ draft: null, busy: false, problem: null })
      setNotice({ key: 'notice.saved' })
      reload()
    } catch (error) {
      setPersonWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }
  const [addWin, setAddWin] = useState<{ draft: AddDraft | null; busy: boolean; problem: string | null }>({ draft: null, busy: false, problem: null })
  // owb-ss-lm3h: the office's roles for Edit the person's role select (roles.view), read when the window opens.
  const rolesRight = session.permissions.includes('roles.view')
  const [roleNames, setRoleNames] = useState<readonly string[] | null>(null)
  useEffect(() => {
    if ((!personWin.draft && !addWin.draft) || !rolesRight || roleNames) return
    listRoles(api)
      .then((roles) => setRoleNames(roles.map((role) => role.name).sort((x, y) => x.localeCompare(y))))
      .catch(() => setRoleNames([]))
  }, [personWin.draft, addWin.draft, rolesRight, roleNames, api])
  const setAdd = (patch: Partial<AddDraft>) => setAddWin((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, ...patch }, problem: null } : current))
  const doAdd = async () => {
    const draft = addWin.draft
    const home = draft?.unitId ? tree?.byId.get(draft.unitId)?.unit : null
    if (!draft || !home || addWin.busy || addHeldOf(draft)) return
    setAddWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      const made = await createEmployee(api, { siteId: home.siteId, firstName: draft.firstName.trim(), lastName: draft.lastName.trim(), startDate: draft.startDate, ...(draft.role.trim() ? { jobRole: draft.role.trim() } : {}) })
      await applyMoves(api, [{ employeeId: made.id, teamId: home.id }], newIdempotencyKey())
      setAddWin({ draft: null, busy: false, problem: null })
      setNotice({ key: 'notice.added', params: { name: made.name, unit: home.name } })
      reload()
    } catch (error) {
      setAddWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }
  const makeLeader = async (employeeId: string, unitId: string | null = terms.unit) => {
    if (!unitId) return
    try {
      const record = unit.value?.id === unitId ? unit.value : await getUnit(api, unitId)
      await setTeamLead(api, unitId, { version: record.version, employeeId })
      setNotice({ key: 'notice.leader', params: { name: record.members.find((row) => row.employeeId === employeeId)?.name ?? '', unit: record.name } })
      reload()
    } catch (error) {
      setNotice({ key: problemKeyOf(error, true) })
    }
  }

  // ---- the faces ----
  const windows = (
    <>
      <UnitWindow
        model={{ open: unitWin.draft !== null, draft: unitWin.draft, record: unitWin.record, parentName: unitWin.draft?.parentId ? (tree?.byId.get(unitWin.draft.parentId)?.unit.name ?? null) : null, customers, factsHref: session.permissions.includes('fields.manage') ? `${prefix}/admin/fields` : null, held: unitHeld, busy: unitWin.busy, problem: unitWin.problem }}
        actions={{
          onClose: () => setUnitWin((current) => (current.busy ? current : { draft: null, record: null, busy: false, problem: null })),
          onTeam: (team) => setUnitDraft((draft) => ({ ...draft, takesOrders: team, kindWord: team ? '' : draft.kindWord || t('kind.GROUP') })),
          onName: (name) => setUnitDraft((draft) => ({ ...draft, name })),
          onKind: (kindWord) => setUnitDraft((draft) => ({ ...draft, kindWord })),
          onAbout: (about) => setUnitDraft((draft) => ({ ...draft, about })),
          onLetters: () => setUnitDraft((draft) => ({ ...draft, picture: pickLetters(draft.picture) })),
          onIcon: (icon) => setUnitDraft((draft) => ({ ...draft, picture: pickIcon(draft.picture, icon) })),
          onColour: (colour) => setUnitDraft((draft) => ({ ...draft, picture: pickColour(draft.picture, colour) })),
          onLeader: (employeeId) => setUnitDraft((draft) => withLeader(draft, employeeId)),
          onStandIn: (employeeId) => setUnitDraft((draft) => ({ ...draft, standInId: employeeId, standInUntil: employeeId ? draft.standInUntil : '' })),
          onStandInUntil: (day) => setUnitDraft((draft) => ({ ...draft, standInUntil: day })),
          onWorksFor: (partyId) => setUnitDraft((draft) => toggleWorksFor(draft, partyId)),
          onMax: (maxBaskets) => setUnitDraft((draft) => ({ ...draft, maxBaskets })),
          onTakesNew: (takesNewOrders) => setUnitDraft((draft) => ({ ...draft, takesNewOrders })),
          onSave: () => void saveUnit(),
        }}
      />
      <MoveWindow
        model={{ open: moveWin.drag !== null, drag: moveWin.drag, name: nameOf(moveWin.drag), ask: moveWin.ask, refusal: moveWin.refusal, targets: tree && moveWin.drag ? moveTargetsOf(tree, moveWin.drag) : { top: false, units: [] }, choices: tree && moveWin.drag ? moveChoicesOf(tree, moveWin.drag) : [], query: moveWin.query, busy: moveWin.busy, problem: moveWin.problem }}
        actions={{
          onClose: () => setMoveWin((current) => (current.busy ? current : { drag: null, ask: null, refusal: null, query: '', busy: false, problem: null })),
          onQuery: (text) => setMoveWin((current) => ({ ...current, query: text })),
          onPick: (target) => moveWin.drag && askMove(moveWin.drag, target),
          onBack: () => setMoveWin((current) => (current.busy ? current : { ...current, ask: null, refusal: null })),
          onMove: () => void doMove(),
        }}
      />
      <MergeWindow
        model={{ open: mergeWin.draft !== null, draft: mergeWin.draft, tree, candidates: tree && mergeWin.draft ? mergeCandidatesOf(tree, mergeWin.draft.baseId) : [], leaders: tree && mergeWin.draft ? mergeLeadersOf(tree, mergeWin.draft) : [], moves: tree && mergeWin.draft ? mergeMovesOf(tree, mergeWin.draft) : { people: 0, units: 0 }, query: mergeWin.query, busy: mergeWin.busy, problem: mergeWin.problem }}
        actions={{
          onClose: () => setMergeWin((current) => (current.busy ? current : { draft: null, query: '', busy: false, problem: null })),
          onQuery: (text) => setMergeWin((current) => ({ ...current, query: text })),
          onTick: (unitId) => setMerge((draft) => tickMerge(draft, unitId)),
          onNext: () => setMerge((draft) => (draft.picked.length ? { ...draft, step: 'confirm' } : draft)),
          onBack: () => setMerge((draft) => ({ ...draft, step: 'pick' })),
          onKeep: (unitId) => tree && setMerge((draft) => keepMerge(tree, draft, unitId)),
          onName: (name) => setMerge((draft) => ({ ...draft, name })),
          onLeader: (leaderId) => setMerge((draft) => ({ ...draft, leaderId })),
          onMerge: () => void doMerge(),
        }}
      />
      <CloseWindow
        model={{ open: closeNode !== null, node: closeNode, reading: closeNode !== null && !closeRecord, blockers: closeNode ? closeBlockersOf(closeNode, openOrdersOf(closeRecord)) : [], busy: closeWin.busy, problem: closeWin.problem }}
        onClose={() => setCloseWin((current) => (current.busy ? current : { unitId: null, busy: false, problem: null }))}
        onMerge={() => {
          if (!tree || !closeNode) return
          setCloseWin({ unitId: null, busy: false, problem: null })
          setMergeWin({ draft: mergeDraftOf(tree, closeNode.unit.id), query: '', busy: false, problem: null })
        }}
        onConfirm={() => void doClose()}
      />
      <ReadyMadeWindow model={{ ...ready, inUse: readyInUse }} onClose={() => setReady((current) => (current.busy ? current : { open: false, pick: null, preview: null, reading: false, busy: false, problem: null }))} onPick={pickReady} onApply={() => void doReady()} />
      <PersonWindow
        model={{ open: personWin.draft !== null, name: facts.value?.name ?? '', roles: roleNames, newRoleHref: rolesRight ? `${prefix}/admin/roles` : null, draft: personWin.draft, phone: rights.phone, held: personWin.draft ? (personHeldOf(personWin.draft) ?? ownFactsHeldOf(ownTyped)) : null, busy: personWin.busy, problem: personWin.problem, ownFacts, ownTyped, ownEdit, factsHref: session.permissions.includes('fields.manage') ? `${prefix}/admin/fields` : null }}
        actions={{
          onClose: () => setPersonWin((current) => (current.busy ? current : { draft: null, busy: false, problem: null })),
          onRole: (role) => setPerson({ role }),
          onPhone: (phone) => setPerson({ phone }),
          onSpeaks: (locale) => setPerson({ locale }),
          onSince: (since) => setPerson({ since }),
          onOwnFact: (code, text) => setOwnTyped((current) => ({ ...current, [code]: text })),
          onSave: () => void savePerson(),
        }}
      />
      <AddPersonWindow
        model={{ roles: roleNames,  open: addWin.draft !== null, draft: addWin.draft, units: (tree?.order ?? []).map((node) => ({ id: node.unit.id, name: node.unit.name, depth: node.depth })), held: addWin.draft ? addHeldOf(addWin.draft) : null, busy: addWin.busy, problem: addWin.problem }}
        actions={{
          onClose: () => setAddWin((current) => (current.busy ? current : { draft: null, busy: false, problem: null })),
          onFirst: (firstName) => setAdd({ firstName }),
          onLast: (lastName) => setAdd({ lastName }),
          onRole: (role) => setAdd({ role }),
          onUnit: (unitId) => setAdd({ unitId: unitId || null }),
          onStart: (startDate) => setAdd({ startDate }),
          onAdd: () => void doAdd(),
        }}
      />
    </>
  )

  const openAdd = (unitId: string | null) => setAddWin({ draft: addDraftOf(unitId, today), busy: false, problem: null })
  const dismiss = () => setNotice(null)

  if (terms.unit) {
    const node = tree?.byId.get(terms.unit) ?? null
    return (
      <>
        <UnitProfileView
          model={{
            path,
            prefix,
            tab: tabOf(terms.tab, unitTabsOf(historyRight)),
            historyTab: historyRight,
            canWorkIn: unitPeople.canWorkIn ? new Map([...unitPeople.canWorkIn].map(([employeeId, rows]) => [employeeId, rows.map((row) => departmentOfAnswer(row, locale))] as const)) : null,
            loans: unitPeople.loans,
            state: unit.value ? 'ready' : unit.problem ? 'failed' : 'reading',
            problem: unit.problem,
            node,
            record: unit.value,
            chain: tree ? chainOf(tree, terms.unit, unit.value?.parentId ?? null) : [],
            history,
            manage: rights.manage,
            people: peopleRight,
            addPerson,
            notice,
          }}
          actions={{
            onRetry: reload,
            onEdit: openEditUnit,
            onMove: () => setMoveWin({ drag: { kind: 'unit', id: terms.unit! }, ask: null, refusal: null, query: '', busy: false, problem: null }),
            onMerge: () => tree && setMergeWin({ draft: mergeDraftOf(tree, terms.unit!), query: '', busy: false, problem: null }),
            onClose: () => setCloseWin({ unitId: terms.unit, busy: false, problem: null }),
            onNewUnit: () => openNewUnit(terms.unit),
            onAddPerson: () => openAdd(terms.unit),
            onMakeLeader: (employeeId) => void makeLeader(employeeId),
            onMovePerson: (employeeId) => setMoveWin({ drag: { kind: 'person', id: employeeId }, ask: null, refusal: null, query: '', busy: false, problem: null }),
            onDismissNotice: dismiss,
          }}
        />
        {windows}
      </>
    )
  }

  if (terms.person) {
    // owr-s3-14 (BASE look B-25; prototype office.js:117, personBand `left`): a person who left is not in the structure's read (ACTIVE
    // people only); the profile opens from the person's own read, with the "left" flag and no act (moves and edits are for the factory's people).
    const personFacts = facts.value?.id === terms.person ? facts.value : null
    const left = personFlagsOf(personFacts, false).left
    const inTree = tree ? ([...tree.order.flatMap((node) => node.here), ...tree.loose].find((each) => each.employeeId === terms.person) ?? null) : null
    const row = inTree ?? (left && personFacts ? leftRowOf(personFacts) : null)
    const home = row?.unitId ? (tree?.byId.get(row.unitId)?.unit ?? null) : null
    return (
      <>
        <PersonProfileView
          model={{
            path,
            tab: tabOf(terms.tab, personTabsOf(historyRight)),
            historyTab: historyRight,
            state: row ? 'ready' : structure.problem ? 'failed' : 'reading',
            problem: structure.problem,
            row,
            line: home && tree ? [home, ...chainOf(tree, home.id)] : [],
            boss: row && tree ? bossOf(tree, row) : null,
            facts: personFacts,
            factsProblem: facts.problem,
            phone: rights.phone,
            history,
            edit: rights.editPerson && !left,
            move: peopleRight && !left,
            notice,
            canWorkIn: skillsRight ? (skills ? skills.map((row) => departmentOfAnswer(row, locale)) : null) : undefined,
            lend: Boolean(row && home?.takesOrders && !row.isLeader && !left && session.permissions.includes(LOANS_RIGHT)),
            takeOut: Boolean(row) && !left && session.permissions.includes(LEAVERS_RIGHT),
            ownFacts: ownRows ?? [],
          }}
          actions={{
            onRetry: reload,
            onLend: () => row && lend.open({ employeeId: row.employeeId, name: row.name }, row.unitId),
            onTakeOut: () => setTakeOut({ open: true, lastDay: today, busy: false, problem: null }),
            onEdit: () => {
              if (!facts.value) return
              setOwnTyped({})
              setPersonWin({ draft: personDraftOf(facts.value), busy: false, problem: null })
            },
            onMove: () => setMoveWin({ drag: { kind: 'person', id: terms.person! }, ask: null, refusal: null, query: '', busy: false, problem: null }),
            onMakeLeader: row?.unitId ? () => void makeLeader(row.employeeId, row.unitId) : undefined,
            onDismissNotice: dismiss,
          }}
        />
        {windows}
        <LendWindow model={lend.model} actions={lend.actions} />
        {row ? (
          <TakeOutWindow
            model={{ open: takeOut.open, name: row.name, lastDay: takeOut.lastDay, held: takeOutHeldOf(takeOut.lastDay), busy: takeOut.busy, problem: takeOut.problem }}
            actions={{
              onClose: () => setTakeOut((current) => (current.busy ? current : { open: false, lastDay: today, busy: false, problem: null })),
              onLastDay: (lastDay) => setTakeOut((current) => ({ ...current, lastDay, problem: null })),
              onTakeOut: () => void doTakeOut(row.employeeId, row.name),
            }}
          />
        ) : null}
      </>
    )
  }

  return (
    <>
      <StructureView
        model={{ path, state: structure.value ? 'ready' : structure.problem ? 'failed' : 'reading', problem: structure.problem, tree, manage: rights.manage, addPerson, view: terms.view, query, shut, notice, structuresHref: session.permissions.includes('workorders.view') ? `${prefix}/production/order-structures` : null }}
        actions={{
          onRetry: loadStructure,
          onView: (view) => router.replace(structureHref(path, { view }), { scroll: false }),
          onQuery: setQuery,
          onToggle: (unitId) => setShut((current) => (current.has(unitId) ? new Set([...current].filter((id) => id !== unitId)) : new Set([...current, unitId]))),
          onOpenAll: (open) => setShut(open ? new Set() : new Set((tree?.order ?? []).filter((node) => node.children.length > 0 && node.unit.parentId !== null).map((node) => node.unit.id))),
          onNewUnit: (parentId) => openNewUnit(parentId),
          onAddPerson: openAdd,
          onReadyMade: () => setReady({ open: true, pick: null, preview: null, reading: false, busy: false, problem: null }),
          onMove: (drag) => setMoveWin({ drag, ask: null, refusal: null, query: '', busy: false, problem: null }),
          onDrop: askMove,
          onDismissNotice: dismiss,
        }}
      />
      {windows}
    </>
  )
}
