'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { usePathname } from 'next/navigation'
import type { ApiClient } from '../../../../lib/api/client'
import { useDepartments } from '../../../../lib/department/use-departments'
import { pictureReader } from '../../../../lib/record-picture/api'
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeOrNull } from '../../teams/use-office'
import { backToRules, getOrderStructure, getRules, getStructures, putOrderStructure, type OrderStructure, type RuleRow, type StructureRow } from '../api'
import { noTeamNoteOf, orderDraftOf, orderHeldOf, orderPartOf, ORDER_STRUCTURES_NS, problemKeyOf, rulesOf, type OrderDraft } from '../model'
import { getOrderTeams, type OrderTeams } from '../../teams/api' // owr-a-f8a (W16): the order's teams, for "Its structure names …"
import { tellOrderTeamsChanged, useOrderTeamsChanged } from '../../teams/teams-changed' // owr-a-f8b (the lead's (c)): a give in the Team part reads them again; owr-a-f8c: this part tells it back
import { OrderStructurePartView } from '../view/Parts'
import { useRuleWindow } from '../use-rule-window'
import { OrderStructureWindow, RuleWindow } from '../view/Windows'

/**
 * SLOT — owner: S3 (owb-ss8); filled by ss8 step 8.4 (the part "Order structure": each line's structure and its rule, Another structure for this order…).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: MOUNTED by the base in
 * the office order page's Production tab (areas/sales/orders/record/view/ProductionTab.tsx), after Materials. Office only: the customer
 * never reaches it.
 *
 * owb-ss8 8.4 (design § 5zj C; prototype rules.js structSec, oplanModal) — reads GET /production/orders/:orderId/structure (owb-ss6) and
 * the rules (their numbers): each line's structure and why, "Kept since the work started" after the first print; before it, with the
 * right (`may.change`), "Another structure for this order…" (a structure or the normal way, with why: PUT) and "Back to the rules"
 * (DELETE); without it "How the rules read it" opens the same window to read. The structures are read too (one structure's route, team
 * and people — owb-ss-lm4b); without the right, the name alone. 403/404 (the designer, the floor) → no part; no session → nothing.
 */
export interface OrderStructurePartProps {
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
}

export function OrderStructurePart(props: OrderStructurePartProps): ReactElement | null {
  const office = useOfficeOrNull()
  if (!office) return null
  return (
    <WithMessages namespaces={[ORDER_STRUCTURES_NS, 'orders']}>
      <OrderStructureContainer api={office.api} orderId={props.orderId} />
    </WithMessages>
  )
}

function OrderStructureContainer({ api, orderId }: { api: ApiClient; orderId: string }): ReactElement | null {
  const pathname = usePathname()
  const prefix = pathname.replace(/\/sales\/orders\/.*$/, '')
  const [read, setRead] = useState<{ value: OrderStructure | null; problem: string | null; hidden: boolean }>({ value: null, problem: null, hidden: false })
  const [rules, setRules] = useState<readonly RuleRow[]>([])
  const [writeRules, setWriteRules] = useState(false)
  const [structures, setStructures] = useState<readonly StructureRow[] | null>(null)
  const [teams, setTeams] = useState<OrderTeams | null>(null) // owr-a-f8a (W16): null — not read (no right, failed): no note
  const [win, setWin] = useState<{ draft: OrderDraft | null; busy: boolean; problem: string | null }>({ draft: null, busy: false, problem: null })
  const readId = useRef(0)
  // owr-s3-fin1 (finish audit row 7; rules.js:93 planStepsHTML): the factory's departments name, colour and mark each step of the route;
  // until they are read (or with no right to read them) a step is a plain numbered flag (RouteFlags), never a department it is not.
  const depts = useDepartments(api)
  const departments = depts.state === 'ready' ? depts.departments : undefined

  // owr-a-f8a (W16): read again after this part changed the order's structure (a structure may give a confirmed order its team) —
  // owr-a-f8c: through the event below (teamsGiven), as the Team part's give does: one read, never two.
  const readTeams = useCallback(
    (id: number) =>
      getOrderTeams(api, orderId)
        .then((value) => id === readId.current && setTeams(value))
        .catch(() => id === readId.current && setTeams(null)),
    [api, orderId],
  )
  // owr-a-f8c: `withTeams` false — a rule saved: the event below reads the order's teams (one read, not two).
  const load = useCallback((withTeams = true) => {
    const id = ++readId.current
    getOrderStructure(api, orderId)
      .then((value) => id === readId.current && setRead({ value, problem: null, hidden: false }))
      .catch((error: unknown) => {
        if (id !== readId.current) return
        const problem = problemKeyOf(error, false)
        setRead({ value: null, problem, hidden: problem === 'error.forbidden' || problem === 'error.notFound' })
      })
    getRules(api)
      .then((answer) => {
        if (id !== readId.current) return
        setRules(answer.rules)
        setWriteRules(answer.may.write)
      })
      .catch(() => undefined) // without the rules a line says "by a rule" without its number
    getStructures(api)
      .then((answer) => id === readId.current && setStructures(answer.structures))
      .catch(() => id === readId.current && setStructures(null)) // without the right: the structure's name alone
    // owr-a-f8a (W16; prototype rules.js:181 structSec): the order's teams (owb-ss5's read, the Team part's own) — a confirmed order with
    // none whose structure names teams gets the note; a reader the API keeps from it (403) or a failed read: no note, never a guess.
    if (withTeams) void readTeams(id)
  }, [api, orderId, readTeams])
  useEffect(() => load(), [load])
  // owr-a-f8b (the lead's answer (c) on f8a): the Team part below gave the order a team — the teams are read again, so the note goes.
  // owr-a-f8c: this part's own tell (a structure saved, back to the rules, a rule saved) comes back here too: its one read of them.
  const teamsGiven = useCallback(() => {
    void readTeams(readId.current)
  }, [readTeams])
  useOrderTeamsChanged(orderId, teamsGiven)

  const open = useMemo(() => rulesOf(rules).open, [rules])
  // owb-ss-lm4e: the order's picture in the window's head — the base's batch read (orders.view walls it; else its placeholder).
  const readPictures = useMemo(() => pictureReader(api), [api])
  const part = useMemo(() => (read.value ? orderPartOf(read.value) : null), [read.value])
  const noTeam = useMemo(() => (read.value ? noTeamNoteOf(read.value, structures, teams) : null), [read.value, structures, teams])

  const openWindow = () => {
    if (!read.value) return
    setWin({ draft: orderDraftOf(read.value), busy: false, problem: null })
  }
  const held = win.draft ? orderHeldOf(win.draft, structures ?? []) : null
  // "Make a rule for <customer>…" (prototype oplanModal): the rule window over this window's place, then everything is read again.
  // owr-a-f8c (the lead's f8b follow-up 2): a rule re-plans the company's open confirmed orders (factory-api structures/replan.ts), so
  // the order's teams changed too: told, so the Team part below reads them again (and this part, through its listener).
  const ruleWindow = useRuleWindow(api, {
    rules,
    structures,
    onSaved: () => {
      load(false)
      tellOrderTeamsChanged(orderId)
    },
  })
  const save = async () => {
    const draft = win.draft
    if (!draft || win.busy || held || draft.structureId === undefined) return
    setWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      const value = await putOrderStructure(api, orderId, { structureId: draft.structureId, why: draft.why.trim() })
      setRead({ value, problem: null, hidden: false })
      setWin({ draft: null, busy: false, problem: null })
      tellOrderTeamsChanged(orderId) // owr-a-f8a (W16) → owr-a-f8c: the Team part below and this part's note read the teams again
    } catch (error) {
      setWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }
  const back = async () => {
    try {
      const value = await backToRules(api, orderId)
      setRead({ value, problem: null, hidden: false })
      tellOrderTeamsChanged(orderId) // owr-a-f8a (W16) → owr-a-f8c: the Team part below and this part's note read the teams again
    } catch (error) {
      setRead((current) => ({ ...current, problem: problemKeyOf(error, true) }))
    }
  }

  if (read.hidden) return null
  return (
    <>
      <OrderStructurePartView
        model={{ state: read.value ? 'ready' : read.problem ? 'failed' : 'reading', problem: read.problem, part, rules: open, structures, departments, pageHref: `${prefix}/production/order-structures`, teamNote: noTeam && teams ? { teams: noTeam.teams, before: noTeam.before, manager: teams.may.give } : null }}
        actions={{ onChange: openWindow, onBack: () => void back(), onRetry: load }}
      />
      <OrderStructureWindow
        model={{ open: win.draft !== null, read: read.value, draft: win.draft, structures, rules: open, may: part?.button === 'CHANGE', makeRule: writeRules, held, busy: win.busy, problem: win.problem, readPictures }}
        actions={{
          onClose: () => setWin((current) => (current.busy ? current : { draft: null, busy: false, problem: null })),
          onPick: (structureId) => setWin((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, structureId }, problem: null } : current)),
          onWhy: (why) => setWin((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, why }, problem: null } : current)),
          onSave: () => void save(),
          onMakeRule: (preset) => {
            setWin({ draft: null, busy: false, problem: null })
            ruleWindow.openNew(preset)
          },
        }}
      />
      <RuleWindow model={ruleWindow.model} actions={ruleWindow.actions} />
    </>
  )
}
