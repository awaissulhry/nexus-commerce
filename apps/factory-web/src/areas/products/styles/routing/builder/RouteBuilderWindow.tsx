'use client'

import { useEffect, useMemo, useState } from 'react'
import type { DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import type { ApiClient } from '../../../../../lib/api/client'
import type { DepartmentAnswer } from '../../../../../lib/department/model'
import { readDepartments } from '../../../../../lib/department/use-departments'
import { useLocale } from '../../../../../lib/i18n/provider'
import type { RouteParty } from '../route/api'
import { deptLooksOf, totalMinutesOf, type Words } from '../route/model'
import { createTemplate, readCustomers, readRouteSources, readTemplates, setTemplateOpen, type RouteSource, type RouteTemplate } from './api'
import { addDepartment, orderDepartments, renameDepartment, sayWork, setDepartmentOpen } from './departments-api'
import { manageRowsOf, nameProblemOf, orderAfterMove, renameOf, withDepartment } from './manage'
import {
  addStep,
  builderProblems,
  copyOptionsOf,
  copyStepsOf,
  copySteps,
  kindOfLooks,
  moveStep,
  paletteOf,
  refusalOf,
  removeStep,
  reorderSteps,
  saveHeldOf,
  setForWhom,
  setMinutes,
  setName,
  setReason,
  startBuilder,
  stepRowsOf,
  stepsOut,
  templateHeldOf,
  endIndexFor,
  type BuilderMode,
  type BuilderState,
  type StartStep,
} from './model'
import { RouteBuilder, type BuilderViewModel } from './view/RouteBuilder'
import { ManageDepartments, ManageSwitch, type ManageViewModel } from './view/ManageDepartments'

/**
 * owb-pd6 step 6.2 (S4) — the route builder's container: the route being built (pure, ./model.ts), the ready-made routes and the routes
 * of other products for "Start from a copy", the customers a new route may be only for, "Save as ready-made…" and closing / opening a
 * ready-made route. The host decides who may open it (only product.routing.manage: route/model.ts routeEditHeld, the line's
 * `may.exception`) and saves it with its own call per mode (`onSave` answers a refusal in words, or null when saved: the host closes
 * the window). Used by the Route tab (product, model / customer, new) and by the order's "Route of each line" (line).
 */

/** How the builder opens: its mode, the steps it starts from, and a model / customer route's name and who it is for. */
export interface BuilderOpen {
  readonly mode: BuilderMode
  /** The product (or the order line) and which route, for the window's second line. */
  readonly subtitle: string
  readonly start: readonly StartStep[]
  /** The start steps count as added in this window (a new route: a closed department may not come in). */
  readonly fresh?: boolean
  readonly name?: string
  readonly forWhom?: 'MODEL' | 'CUSTOMER'
  readonly partyId?: string | null
}

export interface RouteBuilderWindowProps {
  readonly api: ApiClient
  readonly open: BuilderOpen
  /** The factory's departments (lib/department rows, closed ones too). */
  readonly departments: readonly DepartmentAnswer[]
  /** The customer the product is made for: a route may be only for that one; null: any active customer of the company. */
  readonly fixedParty?: RouteParty | null
  /** The company whose customers are offered. */
  readonly companyId?: string | null
  /** Saves with the host's call; answers the refusal in words, or null when saved. */
  readonly onSave: (state: BuilderState) => Promise<Words | null>
  readonly onClose: () => void
  /** Step 6.3: production.departments.manage — the departments list's small switch "Manage" (absent: no switch). */
  readonly mayManage?: boolean
  /** Step 6.3: the departments after a Manage act (the host keeps them: every route shows the new name). */
  readonly onDepartments?: (rows: readonly DepartmentAnswer[]) => void
}

type Loaded<T> = { readonly state: 'idle' | 'reading' | 'ready' | 'failed'; readonly list: readonly T[] }

export function RouteBuilderWindow({ api, open, departments, fixedParty = null, companyId = null, onSave, onClose, mayManage = false, onDepartments }: RouteBuilderWindowProps) {
  const locale = useLocale()
  const looks = useMemo(() => deptLooksOf(departments, locale), [departments, locale])
  const kindOf = useMemo(() => kindOfLooks(looks), [looks])
  const [state, setState] = useState<BuilderState>(() => startBuilder(open.mode, open.start, { fresh: open.fresh, name: open.name, forWhom: open.forWhom, partyId: open.partyId ?? fixedParty?.id ?? null }))
  const [templates, setTemplates] = useState<Loaded<RouteTemplate>>({ state: 'reading', list: [] })
  const [templatesRound, setTemplatesRound] = useState(0)
  const [query, setQuery] = useState('')
  const [sources, setSources] = useState<Loaded<RouteSource>>({ state: 'reading', list: [] })
  const [customers, setCustomers] = useState<Loaded<RouteParty>>({ state: 'idle', list: [] })
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<Words | null>(null)
  const [templateName, setTemplateName] = useState('')
  const [templateBusy, setTemplateBusy] = useState(false)
  const [templateProblem, setTemplateProblem] = useState<Words | null>(null)
  const [templateDone, setTemplateDone] = useState<string | null>(null)
  const routeMode = state.mode === 'new' || state.mode === 'route'
  // ---- step 6.3: Manage ----
  const manageable = mayManage && onDepartments !== undefined
  const [manage, setManage] = useState(false)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  const [works, setWorks] = useState<Readonly<Record<string, DepartmentWork>>>({})
  const [newName, setNewName] = useState('')
  const [newWork, setNewWork] = useState<DepartmentWork | ''>('')
  const [manageBusy, setManageBusy] = useState(false)
  const [manageProblem, setManageProblem] = useState<Words | null>(null)
  const [manageDone, setManageDone] = useState<Words | null>(null)

  // The ready-made routes, open and closed (again after one is saved, closed or opened).
  useEffect(() => {
    const control = new AbortController()
    readTemplates(api, control.signal).then(
      (list) => setTemplates({ state: 'ready', list }),
      () => {
        if (!control.signal.aborted) setTemplates((current) => ({ state: 'failed', list: current.list }))
      },
    )
    return () => control.abort()
  }, [api, templatesRound])

  // The routes of other products: the first 50 at once, then as the person types (a quarter second after the last key).
  useEffect(() => {
    const control = new AbortController()
    const timer = setTimeout(
      () =>
        readRouteSources(api, query, control.signal).then(
          (list) => setSources({ state: 'ready', list }),
          () => {
            if (!control.signal.aborted) setSources((current) => ({ state: 'failed', list: current.list }))
          },
        ),
      query ? 250 : 0,
    )
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [api, query])

  // The customers, once, when a route only for one customer is chosen and the product is not made for one already.
  const wantCustomers = routeMode && state.forWhom === 'CUSTOMER' && !fixedParty && customers.state === 'idle'
  useEffect(() => {
    if (!wantCustomers) return
    const control = new AbortController()
    setCustomers({ state: 'reading', list: [] })
    readCustomers(api, companyId, control.signal).then(
      (list) => setCustomers({ state: 'ready', list }),
      () => {
        if (!control.signal.aborted) setCustomers({ state: 'failed', list: [] })
      },
    )
    return () => control.abort()
  }, [api, companyId, wantCustomers])

  const change = (next: (current: BuilderState) => BuilderState) => {
    setState(next)
    setProblem(null)
  }

  const save = async () => {
    if (saveHeldOf(state, looks, saving)) return
    setSaving(true)
    setProblem(null)
    try {
      const refused = await onSave(state)
      if (refused) setProblem(refused)
    } finally {
      setSaving(false)
    }
  }

  const saveTemplate = async () => {
    // owr-s4-11 (look SP-10, prototype rbSaveTpl sayBad): the button is solid; a press that cannot save says why under it.
    const refused = templateHeldOf(state, templateName, templates.list, looks, templateBusy)
    if (refused) {
      if (!templateBusy) {
        setTemplateDone(null)
        setTemplateProblem(refused)
      }
      return
    }
    setTemplateBusy(true)
    setTemplateProblem(null)
    setTemplateDone(null)
    try {
      await createTemplate(api, { name: templateName.trim(), steps: stepsOut(state) })
      setTemplateDone(templateName.trim())
      setTemplateName('')
      setTemplatesRound((round) => round + 1)
    } catch (error) {
      setTemplateProblem(refusalOf(error, 'template'))
    } finally {
      setTemplateBusy(false)
    }
  }

  const templateOpen = async (templateId: string, reopen: boolean) => {
    const entry = templates.list.find((each) => each.id === templateId)
    if (!entry || templateBusy) return
    setTemplateBusy(true)
    setTemplateProblem(null)
    try {
      await setTemplateOpen(api, entry, reopen)
      setTemplatesRound((round) => round + 1)
    } catch (error) {
      setTemplateProblem(refusalOf(error, 'template'))
    } finally {
      setTemplateBusy(false)
    }
  }

  /** One Manage act: the server's answer replaces (or adds) the department; a refusal is said in words. */
  const manageAct = async (act: () => Promise<DepartmentAnswer>, done: (row: DepartmentAnswer) => Words): Promise<DepartmentAnswer | null> => {
    if (!onDepartments || manageBusy) return null
    setManageBusy(true)
    setManageProblem(null)
    setManageDone(null)
    try {
      const row = await act()
      onDepartments(withDepartment(departments, row))
      setManageDone(done(row))
      return row
    } catch (error) {
      setManageProblem(refusalOf(error))
      return null
    } finally {
      setManageBusy(false)
    }
  }
  const dropDraft = (departmentId: string) =>
    setDrafts((current) => {
      const next = { ...current }
      delete next[departmentId]
      return next
    })
  const rename = async (departmentId: string) => {
    const text = drafts[departmentId]
    const row = departments.find((each) => each.id === departmentId)
    const look = looks.find((each) => each.id === departmentId)
    if (text === undefined || !row || !look) return
    if (text.trim() === look.dept.shortName) {
      dropDraft(departmentId)
      return
    }
    const refused = nameProblemOf(text, looks, departmentId)
    if (refused) {
      setManageProblem(refused)
      return
    }
    const saved = await manageAct(() => renameDepartment(api, row, renameOf(row, text, locale)), () => ({ key: 'manage.done.renamed', params: { name: text.trim() } }))
    if (saved) dropDraft(departmentId)
  }
  const lock = (departmentId: string, openIt: boolean) => {
    const row = departments.find((each) => each.id === departmentId)
    const look = looks.find((each) => each.id === departmentId)
    if (!row || !look || look.floorReady) return
    void manageAct(() => setDepartmentOpen(api, row, openIt), () => ({ key: openIt ? 'manage.done.opened' : 'manage.done.closed', params: { name: look.dept.shortName } }))
  }
  /**
   * owr-s4-6b (D4): a department one place up (-1) or down (+1) — ONE `PUT /production/departments/order` per move, the whole order at
   * the versions read; the answer is the list again, by seq (no "moved" event yet). A refusal (a colleague moved or changed one: a stale
   * version, a list that changed) is said in words and the list is read again, so the next move sends today's versions.
   */
  const move = async (departmentId: string, delta: -1 | 1) => {
    const order = orderAfterMove(looks, departmentId, delta)
    const look = looks.find((each) => each.id === departmentId)
    if (!onDepartments || manageBusy || !order || !look) return
    setManageBusy(true)
    setManageProblem(null)
    setManageDone(null)
    try {
      const rows = await orderDepartments(api, order)
      onDepartments(rows)
      setManageDone({ key: 'manage.done.moved', params: { name: look.dept.shortName, place: rows.findIndex((row) => row.id === departmentId) + 1, count: rows.length } })
    } catch (error) {
      setManageProblem(refusalOf(error))
      readDepartments(api).then(
        (rows) => onDepartments(rows),
        () => undefined, // the refusal stays on screen; the list stays as it was
      )
    } finally {
      setManageBusy(false)
    }
  }
  const addNew = async () => {
    if (manageBusy) return
    // owr-s4-11 (look SP-11, prototype deptAdd): Add is solid; a press without a name says the design's words, a taken name its refusal.
    const refused = newName.trim() ? nameProblemOf(newName, looks, null) : { key: 'manage.nameFirst' }
    if (refused) {
      setManageProblem(refused)
      return
    }
    if (newWork === '') {
      setManageProblem({ key: 'manage.work.first' })
      return
    }
    const name = newName.trim()
    const work = newWork
    const made = await manageAct(() => addDepartment(api, name, work), () => ({ key: 'manage.done.added', params: { name } }))
    if (made) {
      setFresh((current) => new Set([...current, made.id]))
      setNewName('')
      setNewWork('')
    }
  }
  /** "What happens here?" of a department that is there already: the answer chosen in its row. */
  const saveWork = async (departmentId: string) => {
    const work = works[departmentId]
    const row = departments.find((each) => each.id === departmentId)
    const look = looks.find((each) => each.id === departmentId)
    if (work === undefined || !row || !look) return
    const saved = await manageAct(() => sayWork(api, row, work), () => ({ key: 'manage.done.work', params: { name: look.dept.shortName } }))
    if (saved)
      setWorks((current) => {
        const next = { ...current }
        delete next[departmentId]
        return next
      })
  }
  const manageModel: ManageViewModel = {
    rows: manageRowsOf(looks, fresh),
    drafts,
    works,
    newName,
    newWork,
    addHeld: manageBusy ? { key: 'held.busy' } : null,
    busy: manageBusy,
    problem: manageProblem,
    done: manageDone,
  }

  const problems = builderProblems(state, looks)
  const steps = stepRowsOf(state, looks)
  const options = copyOptionsOf(templates.list, sources.list)
  const model: BuilderViewModel = {
    mode: state.mode,
    subtitle: open.subtitle,
    palette: paletteOf(state, looks, fresh),
    steps,
    total: totalMinutesOf(state.steps.map((step) => ({ minutes: step.minutes.replace(',', '.') }))),
    errors: problems.errors.map((issue) => issue.words),
    notes: problems.notes.map((issue) => issue.words),
    copy: {
      state: templates.state === 'failed' && sources.state === 'failed' ? 'failed' : templates.state === 'reading' || sources.state === 'reading' ? 'reading' : 'ready',
      templates: options.templates,
      products: options.products,
      query,
    },
    route: routeMode ? { name: state.name, forWhom: state.forWhom, partyId: state.partyId, fixedParty, customers } : null,
    line: state.mode === 'line' ? { reason: state.reason } : null,
    template:
      state.mode === 'line'
        ? null
        : {
            name: templateName,
            open: templates.list.filter((entry) => entry.status === 'OPEN'),
            closed: templates.list.filter((entry) => entry.status === 'CLOSED'),
            busy: templateBusy,
            problem: templateProblem,
            done: templateDone,
          },
    save: { held: saveHeldOf(state, looks, saving), busy: saving, problem },
  }

  return (
    <RouteBuilder
      model={model}
      manageSwitch={manageable ? <ManageSwitch on={manage} onChange={setManage} /> : undefined}
      manageList={
        manageable && manage ? (
          <ManageDepartments
            model={manageModel}
            actions={{
              onDraft: (departmentId, text) => setDrafts((current) => ({ ...current, [departmentId]: text })),
              onRename: (departmentId) => void rename(departmentId),
              onLock: lock,
              onMove: (departmentId, delta) => void move(departmentId, delta),
              onNewName: (text) => {
                setNewName(text)
                setManageProblem(null)
              },
              onNewWork: (work) => {
                setNewWork(work)
                setManageProblem(null)
              },
              onWork: (departmentId, work) => {
                setWorks((current) => ({ ...current, [departmentId]: work }))
                setManageProblem(null)
              },
              onSaveWork: (departmentId) => void saveWork(departmentId),
              onAddDepartment: () => void addNew(),
            }}
          />
        ) : undefined
      }
      actions={{
        onAdd: (departmentId) => change((current) => addStep(current, departmentId, kindOf)),
        onDrop: (departmentId, at) => change((current) => addStep(current, departmentId, kindOf, at === 'end' ? endIndexFor(current, departmentId, kindOf) : at)),
        onReorder: (keys) => change((current) => reorderSteps(current, keys)),
        onMove: (from, to) => change((current) => moveStep(current, from, to)),
        onRemove: (index) => change((current) => removeStep(current, index)),
        onMinutes: (index, text) => change((current) => setMinutes(current, index, text)),
        onCopy: (value) => {
          const copied = copyStepsOf(value, templates.list, sources.list)
          if (copied) change((current) => copySteps(current, copied))
        },
        onQuery: setQuery,
        onName: (text) => change((current) => setName(current, text)),
        onForWhom: (forWhom) => change((current) => setForWhom(current, forWhom, forWhom === 'CUSTOMER' ? (fixedParty?.id ?? current.partyId) : null)),
        onParty: (partyId) => change((current) => setForWhom(current, 'CUSTOMER', partyId)),
        onReason: (text) => change((current) => setReason(current, text)),
        onTemplateName: (text) => {
          setTemplateName(text)
          setTemplateDone(null)
          setTemplateProblem(null)
        },
        onSaveTemplate: () => void saveTemplate(),
        onTemplateOpen: (templateId, reopen) => void templateOpen(templateId, reopen),
        onSave: () => void save(),
        onClose,
      }}
    />
  )
}
