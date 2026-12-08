'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { departmentOfAnswer, type DepartmentAnswer } from '../../../lib/department/model'
import { keptDepartments, resetDepartments, wantDepartments } from '../../../lib/department/use-departments'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { readsCustomers } from '../_shared/customer/model'
import { getProductionCustomers } from '../_shared/customer/use-customers'
import { getTeamsBoard } from '../teams/api'
// owr-s3-5 step 3 (R6 B6): the route builder (S4's, reused in its structure mode) and the ready-made routes.
import { RouteBuilderWindow, type BuilderOpen } from '../../products/styles/routing/builder/RouteBuilderWindow'
import { readTemplates } from '../../products/styles/routing/builder/api'
import { MANAGE_RIGHT } from '../../products/styles/routing/builder/manage'
import { stepsOut, type BuilderState } from '../../products/styles/routing/builder/model'
import { closeRule, closeStructure, createStructure, getChanges, getRules, getStructures, officePeople, orderRules, patchRule, patchStructure, type ChangesRead, type RuleRow, type RulesRead, type StructureRow, type StructuresRead } from './api'
// owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the routes made on ONE product for ONE customer, read before the rules.
import { getCustomerRoutes, type CustomerRoute } from './api'
import {
  aboveIds,
  moveRuleIds,
  newStructureDraftOf,
  ORDER_STRUCTURES_NS,
  problemKeyOf,
  rulesOf,
  structureBodyOf,
  structureDraftOf,
  structureHeldOf,
  structuresHeld,
  togglePerson,
  toggleTeam,
  type RouteStepDraft,
  type StructureDraft,
  type Words,
} from './model'
import { useRuleWindow } from './use-rule-window'
import { OrderStructuresView } from './view/OrderStructuresView'
import { RuleWindow, StructureWindow } from './view/Windows'

/**
 * `/w/<company>/production/order-structures` (owb-ss8 8.3; design § 5zj C; prototype rules.js) — the page's container: reads the
 * structures and the rules (owb-ss6), the customers for Try and a rule, and — when a structure window opens — the teams (the board's)
 * and the office people. Arrows and "Move it up" send the whole new order (PUT …/order); On/Off patches the rule's `active`; Try reads
 * the rules shown (owb-ss-lm4a: at once, for whoever reads the page). "Changes" reads the history (owb-ss-lm4c). Every change reads the
 * lists and the history again.
 */
export function OrderStructuresPage() {
  return (
    <WithMessages namespaces={[ORDER_STRUCTURES_NS, /* owr-s3-5: the route builder's words */ 'products-route', /* owr-s3-15: the section kit's ⓘ is named in the `orders` words ("About …") */ 'orders']}>
      <OrderStructuresContainer />
    </WithMessages>
  )
}

function OrderStructuresContainer() {
  const api = useOfficeApi()
  const scope = useOfficeScope()
  const session = useOfficeSession()
  const locale = useLocale()
  const t = useT(ORDER_STRUCTURES_NS)
  const [structures, setStructures] = useState<{ value: StructuresRead | null; problem: string | null }>({ value: null, problem: null })
  const [rules, setRules] = useState<{ value: RulesRead | null; problem: string | null }>({ value: null, problem: null })
  const [changes, setChanges] = useState<{ value: ChangesRead | null; problem: string | null }>({ value: null, problem: null })
  // owr-s3-fin3 (finish audit row 21; prototype rules.js:130): null — not read, or could not be read: the page draws no note (as P with none).
  const [customerRoutes, setCustomerRoutes] = useState<readonly CustomerRoute[] | null>(null)
  const prefix = usePathname().replace(/\/production\/order-structures\/?$/, '')
  const [customers, setCustomers] = useState<readonly { id: string; name: string }[] | null>(null)
  const [notice, setNotice] = useState<Words | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const readId = useRef(0)

  // gh-s4 (glitch hunt SW-4): a person who holds neither structures right sees "forbidden" at once and the page asks nothing.
  const held = structuresHeld(session.permissions)
  const load = useCallback(() => {
    const id = ++readId.current
    if (held) {
      setStructures({ value: null, problem: held })
      setRules({ value: null, problem: held })
      setChanges({ value: null, problem: held })
      setCustomerRoutes(null)
      return
    }
    getStructures(api)
      .then((value) => id === readId.current && setStructures({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setStructures({ value: null, problem: problemKeyOf(error, false) }))
    getRules(api)
      .then((value) => id === readId.current && setRules({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setRules({ value: null, problem: problemKeyOf(error, false) }))
    getChanges(api)
      .then((value) => id === readId.current && setChanges({ value, problem: null }))
      .catch((error: unknown) => id === readId.current && setChanges({ value: null, problem: problemKeyOf(error, false) }))
    getCustomerRoutes(api)
      .then((value) => id === readId.current && setCustomerRoutes(value))
      .catch(() => id === readId.current && setCustomerRoutes(null))
  }, [api, held])
  useEffect(() => load(), [load])
  // gh-s4: the customers (Try, a rule) only on a page that reads, and only for a reader of work orders (the read's own right).
  const readsChoices = !held && readsCustomers(session.permissions, 'work-orders')
  useEffect(() => {
    if (!readsChoices) {
      setCustomers([])
      return
    }
    getProductionCustomers(api, 'work-orders')
      .then((answer) => setCustomers(answer.customers.map((party) => ({ id: party.id, name: party.name }))))
      .catch(() => setCustomers([]))
  }, [api, readsChoices])

  // ---- Try an order (read in the web from the rules shown: model.tryOf; nothing is saved) ----
  const [tryTerms, setTryTerms] = useState<{ partyId: string | null; category: string | null }>({ partyId: null, category: null })
  const setTry = (patch: Partial<{ partyId: string | null; category: string | null }>) => setTryTerms((current) => ({ ...current, ...patch }))

  // ---- arrows ----
  const order = async (ids: readonly string[] | null, ruleId: string) => {
    if (!ids || moving) return
    setMoving(ruleId)
    try {
      await orderRules(api, ids)
      load()
    } catch (error) {
      setNotice({ key: problemKeyOf(error, true) })
    } finally {
      setMoving(null)
    }
  }
  const open = rulesOf(rules.value?.rules ?? []).open

  // ---- On / Off: a rule that is off stays in the list ----
  const toggle = async (rule: RuleRow) => {
    if (moving) return
    setMoving(rule.id)
    try {
      await patchRule(api, rule.id, { version: rule.version, active: !rule.active })
      setNotice({ key: rule.active ? 'notice.rule.off' : 'notice.rule.on', params: { n: open.findIndex((each) => each.id === rule.id) + 1 } })
      load()
    } catch (error) {
      setNotice({ key: problemKeyOf(error, true) })
    } finally {
      setMoving(null)
    }
  }

  // ---- owr-s3-5: the factory's departments (a structure's route as chips and by its steps' names; the route builder) ----
  const [deptRows, setDeptRows] = useState<readonly DepartmentAnswer[] | null>(() => keptDepartments() ?? null)
  useEffect(() => {
    if (held) return
    let live = true
    wantDepartments(api)
      .then((rows) => live && setDeptRows(rows))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, held])
  const departments = useMemo(() => (deptRows ?? []).map((row) => departmentOfAnswer(row, locale)), [deptRows, locale])

  // ---- one rule ----
  const ruleWindow = useRuleWindow(api, {
    structures: structures.value?.structures ?? null,
    rules: rules.value?.rules ?? null,
    customers,
    manageStructures: structures.value?.may.manage ?? false,
    departments,
    onOpenStructure: (structureId) => {
      const row = (structures.value?.structures ?? []).find((each) => each.id === structureId)
      if (row) openStructure(row)
    },
    onSaved: (done) => {
      setNotice({ key: `notice.rule.${done}` })
      load()
    },
  })

  // ---- one structure ----
  const [structureWin, setStructureWin] = useState<{ draft: StructureDraft | null; row: StructureRow | null; busy: boolean; problem: string | null }>({ draft: null, row: null, busy: false, problem: null })
  // undefined: being read (the window says nothing yet); null: could not be read (owb-ss-lm4d: it said "could not be read" while reading).
  const [teams, setTeams] = useState<readonly { id: string; name: string; picture: StructureRow['teams'][number]['picture'] }[] | null | undefined>(undefined)
  const [people, setPeople] = useState<readonly { id: string; name: string; role?: string | undefined }[] | null | undefined>(undefined)
  const readChoices = () => {
    if (!teams) {
      setTeams(undefined)
      // owr-s3-10c: the board is read per site (its API names one); with "All sites" chosen every site of the scope is read and the teams
      // are put together (it said "The teams could not be read." while All sites was chosen). A site that fails adds none.
      const sites = scope.siteId ? [scope.siteId] : scope.sites.map((site) => site.id)
      Promise.all(sites.map((siteId) => getTeamsBoard(api, siteId).then((board) => board.teams, () => null)))
        .then((lists) => {
          if (lists.length > 0 && lists.every((list) => list === null)) return setTeams(null)
          const byId = new Map<string, { id: string; name: string; picture: StructureRow['teams'][number]['picture'] }>()
          for (const team of lists.flatMap((list) => list ?? [])) if (!byId.has(team.id)) byId.set(team.id, { id: team.id, name: team.name, picture: team.picture })
          setTeams([...byId.values()])
        })
        .catch(() => setTeams(null))
    }
    if (!people) {
      setPeople(undefined)
      officePeople(api)
        .then(setPeople)
        .catch(() => setPeople(null))
    }
  }
  const openStructure = (row: StructureRow | null, copy = false) => {
    setStructureWin({ draft: row ? structureDraftOf(row, copy) : newStructureDraftOf(), row: row && !copy ? row : null, busy: false, problem: null })
    if (structures.value?.may.manage) {
      readChoices()
      readTemplatesOnce()
    }
  }
  const setStructure = (next: (draft: StructureDraft) => StructureDraft) => setStructureWin((current) => (current.draft && !current.busy ? { ...current, draft: next(current.draft), problem: null } : current))
  const structureHeld = structureWin.draft ? structureHeldOf(structureWin.draft, structures.value?.structures ?? []) : null
  const saveStructure = async () => {
    const draft = structureWin.draft
    if (!draft || structureWin.busy || structureHeld) return
    setStructureWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      if (draft.id === null) await createStructure(api, structureBodyOf(draft))
      else await patchStructure(api, draft.id, { version: draft.version, ...structureBodyOf(draft) })
      setStructureWin({ draft: null, row: null, busy: false, problem: null })
      setNotice({ key: draft.id === null ? 'notice.structure.added' : 'notice.structure.saved', params: { name: draft.name.trim() } })
      load()
    } catch (error) {
      setStructureWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }
  const openClose = async (row: StructureRow, reopen: boolean) => {
    try {
      await closeStructure(api, row.id, reopen)
      setStructureWin({ draft: null, row: null, busy: false, problem: null })
      setNotice({ key: reopen ? 'notice.structure.reopened' : 'notice.structure.closed', params: { name: row.name } })
      load()
    } catch (error) {
      if (structureWin.draft) setStructureWin((current) => ({ ...current, problem: problemKeyOf(error, true) }))
      else setNotice({ key: problemKeyOf(error, true) })
    }
  }
  const reopenRule = async (ruleId: string) => {
    try {
      await closeRule(api, ruleId, true)
      setNotice({ key: 'notice.rule.reopened' })
      load()
    } catch (error) {
      setNotice({ key: problemKeyOf(error, true) })
    }
  }

  // ---- owr-s3-5 step 3: "1 · The route" — the departments, the open ready-made routes, the route builder for the structure ----
  const [templates, setTemplates] = useState<readonly { id: string; name: string; steps: readonly RouteStepDraft[] }[] | null | undefined>(undefined)
  const readTemplatesOnce = () => {
    if (templates) return
    readTemplates(api)
      .then((list) => setTemplates(list.filter((tpl) => tpl.status === 'OPEN').map((tpl) => ({ id: tpl.id, name: tpl.name, steps: tpl.steps.map((step) => ({ departmentId: step.departmentId, minutes: step.minutes ?? null })) }))))
      .catch(() => setTemplates(null))
  }
  const [building, setBuilding] = useState<BuilderOpen | null>(null)
  const openBuilder = () => {
    const draft = structureWin.draft
    if (!draft || structureWin.busy || !deptRows) return
    // owr-s3-10 (W2-6b; prototype prod.js:345 rbOpen `plan`: a structure with no route of its own starts from the first ready-made route,
    // ROUTE_TPL.leather): "As the product says" opens the builder on the first open ready-made route's steps, never an empty route.
    const steps = draft.route.kind === 'PRODUCT' ? (templates?.[0]?.steps ?? []) : draft.route.steps
    setBuilding({ mode: 'structure', subtitle: t('structure.builderSub', { name: draft.name.trim() || t('structure.newTitle') }), start: steps.map((step) => ({ departmentId: step.departmentId, minutes: step.minutes })) })
  }
  // "Use this route": the structure takes the built steps as its own route; it is saved with the structure (Save the structure).
  const takeBuilt = async (state: BuilderState) => {
    setStructure((draft) => ({ ...draft, route: { kind: 'OWN', steps: stepsOut(state).map((step) => ({ departmentId: step.departmentId, minutes: step.minutes ?? null })) } }))
    setBuilding(null)
    return null
  }

  const may = { manage: structures.value?.may.manage ?? false, write: rules.value?.may.write ?? false }
  return (
    <>
      <OrderStructuresView
        model={{
          state: structures.value && rules.value ? 'ready' : structures.problem || rules.problem ? 'failed' : 'reading',
          problem: structures.problem ?? rules.problem,
          structures: structures.value?.structures ?? null,
          rules: rules.value,
          may,
          customers,
          tryTerms,
          moving,
          notice,
          changes: changes.value,
          changesProblem: changes.problem,
          departments,
          // owr-s3-fin3 (finish audit row 21; prototype rules.js:130 `office|product|…|operations`): "{product} · {customer}", opening the
          // product's routing at the revision the route belongs to.
          customerRoutes: customerRoutes?.map((route) => ({ id: route.id, words: `${route.style.name} · ${route.party.name}`, href: `${prefix}/products/styles/${encodeURIComponent(route.style.id)}?tab=routing&rev=${encodeURIComponent(route.revisionId)}` })) ?? null,
        }}
        actions={{
          onRetry: load,
          onNewRule: () => ruleWindow.openNew(),
          onEditRule: ruleWindow.openRule,
          onToggle: (rule) => void toggle(rule),
          onUp: (rule) => void order(moveRuleIds(open, rule.id, -1), rule.id),
          onDown: (rule) => void order(moveRuleIds(open, rule.id, 1), rule.id),
          onAbove: (rule) => rule.deadBecause && void order(aboveIds(open, rule.id, rule.deadBecause.ruleId), rule.id),
          onReopenRule: (rule) => void reopenRule(rule.id),
          onNewStructure: () => openStructure(null),
          onOpenStructure: (row) => openStructure(row),
          onReopenStructure: (row) => void openClose(row, true),
          onTryParty: (partyId) => setTry({ partyId }),
          onTryCategory: (category) => setTry({ category }),
          onDismissNotice: () => setNotice(null),
          onRetryChanges: load,
        }}
      />
      <RuleWindow model={ruleWindow.model} actions={ruleWindow.actions} />
      <StructureWindow
        model={{ open: structureWin.draft !== null && building === null, draft: structureWin.draft, row: structureWin.row, rules: open, teams, people, manage: may.manage, write: may.write, held: structureHeld, busy: structureWin.busy, problem: structureWin.problem, templates, departments }}
        actions={{
          onClose: () => setStructureWin((current) => (current.busy ? current : { draft: null, row: null, busy: false, problem: null })),
          onName: (name) => setStructure((draft) => ({ ...draft, name })),
          onNote: (note) => setStructure((draft) => ({ ...draft, note })),
          onTeam: (teamId) => setStructure((draft) => toggleTeam(draft, teamId)),
          onPerson: (userId) => setStructure((draft) => togglePerson(draft, userId)),
          onSave: () => void saveStructure(),
          onCloseStructure: () => structureWin.row && void openClose(structureWin.row, false),
          onCopy: () => structureWin.row && openStructure(structureWin.row, true),
          onNewRule: () => {
            const row = structureWin.row
            setStructureWin({ draft: null, row: null, busy: false, problem: null })
            if (row) ruleWindow.openNew({ structureId: row.id })
          },
          onRoute: (route) => setStructure((draft) => ({ ...draft, route })),
          onBuild: openBuilder,
        }}
      />
      {building && deptRows ? (
        // The route builder for the structure (prototype prod.js routeBuilder `plan`): the structure window waits under it; Back returns.
        <RouteBuilderWindow
          api={api}
          open={building}
          departments={deptRows}
          onSave={takeBuilt}
          onClose={() => setBuilding(null)}
          mayManage={session.permissions.includes(MANAGE_RIGHT)}
          onDepartments={(next) => {
            resetDepartments()
            setDeptRows(next)
          }}
        />
      ) : null}
    </>
  )
}
