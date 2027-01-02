'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react' // F-CL-301: + ReactNode
import { Columns3, Download } from 'lucide-react'
import { Menu, useToast, type MenuItemDef } from '@nexus/ui/components'
import type { ExportFormat } from '@nexus/factory-domain/views/exports'
import type { Density } from '@nexus/factory-domain/views/state'
import { formatNumber, formatTime } from '../../lib/i18n/format'
import { useLocale, useT } from '../../lib/i18n/provider'
import { roleName } from '../../lib/role-name/role-name'
import type { Translate } from '../../lib/i18n/messages'
import { CustomiseDialog, DENSITY_CHOICES, ExportJobDialog, RemoveViewDialog, SaveViewDialog } from './dialogs'
import { exportColumnsOf, isActiveJob, recentJobs } from './model'
import { problemOf, type ExportJob, type SavedView, type ToolsProblem, type ViewDraft, type ViewsAnswer } from './transport'
import { stateOfScreen, type ListToolsState } from './useListTools'
import { Place } from '../../lib/stand-still/Place'

/**
 * The list toolbar's shared words (B-W2a-23; design shell.lists sec:toolbar "Search · Rows ▾ · Columns ▾ · density ·
 * Export ▾ · ⋯"): Columns ▾ (the person's views and the shared ones, Save view as…, Update, Rename or share, Make it
 * my default / Stop using it as my default (B-W2b-24: my own views only), Copy link, Remove, then Customise columns…) and Export ▾ (this view as CSV or Excel, the full file for re-import when the
 * list has one, then the person's recent exports of the list). The density is chosen in Customise (the one Customise
 * dialog), never a third control in a toolbar that already wraps on a phone. A list without an export has no Export ▾;
 * a person without views.export neither (the section is absent, never a locked box).
 */

type Dialog = { kind: 'save' } | { kind: 'edit'; view: SavedView } | { kind: 'remove'; view: SavedView } | { kind: 'customise' } | { kind: 'job'; job: ExportJob }

/** Who sees a view, in words, for its menu line. */
export function sharingWords(t: Translate, view: SavedView, locale = 'en'): string {
  const role = view.roleName ? roleName({ name: view.roleName }, locale) : ''
  const who = view.audience === 'ONLY_ME' ? t('tools.onlyMe') : view.audience === 'EVERYONE' ? t('tools.everyone') : view.roleDefault ? t('tools.defaultFor', { role }) : t('tools.forRole', { role })
  if (!view.mine) return t('tools.sharedBy', { name: view.ownerName, who })
  return view.personalDefault ? `${who} · ${t('tools.myDefault')}` : who
}

export interface ColumnsMenuInput {
  /** The reader's language, for the name of a role that shares a view. */
  readonly locale?: string
  readonly answer: ViewsAnswer | null
  readonly problem: ToolsProblem | null
  readonly active: SavedView | null
  readonly changed: boolean
  readonly asBuilt: boolean
  /** B-W2b-388: whether the active view is pinned to Today (null: not read yet; absent: no Pin to Today here). */
  readonly pinned?: boolean | null
  /** B-TH-243 (ORD-G10): the list's own built-in views, on top of the menu (one Views menu). */
  readonly builtIns?: ListBuiltInViews | null
}

// ── B-TH-243 (threads plan TH-4, ORD-G10; feature SHEET.brand-view-F01, -F03): one Views menu ──
/**
 * A list's own views — its rows views as its address terms ("Open orders", "Late", "Shipped, not invoiced") — drawn on top of
 * Views ▾, above the saved views, so a list has ONE menu of views instead of its own Rows ▾ beside the saved ones. Picking one
 * changes the list's terms (a saved view open on screen then reads "· changed").
 */
export interface ListBuiltInViews {
  /** F-CP-103: `count` — how many rows the view holds, written in the person's language (absent: no number, never a guess). */
  readonly items: ReadonlyArray<{ readonly id: string; readonly label: string; readonly hint?: string | null; readonly count?: string | null }>
  /** The built-in view the address shows (null: none of them). */
  readonly active: string | null
  readonly onPick: (id: string) => void
}
// ── end B-TH-243 ──

export interface ColumnsMenuActions {
  readonly apply: (view: SavedView | null) => void
  readonly reload: () => void
  readonly save: () => void
  readonly update: (view: SavedView) => void
  readonly edit: (view: SavedView) => void
  readonly copy: (view: SavedView) => void
  readonly remove: (view: SavedView) => void
  /** B-W2b-24: make my own view my default of the list (on) or no longer (off). */
  readonly setDefault: (view: SavedView, on: boolean) => void
  readonly customise: () => void
  /** B-W2b-388: pin the view to Today (on) or unpin it. */
  readonly pin?: (view: SavedView, on: boolean) => void
}

/** A column the person's rights leave out (design sec:grid: "the Columns menu lists them as 'Hidden: needs cost rights'"). */
export interface WithheldColumn {
  readonly label: string
  /** Why, in the list's words ("needs cost rights"). */
  readonly reason: string
}

/**
 * B-W2b-13 (PLT-165 "Column chooser, freeze and density"): beside Customise, the quick ones — freeze the first column,
 * the rows' density — and the columns the person's rights leave out, each said, never a locked box.
 */
export interface ColumnsMenuQuick {
  readonly density: Density
  readonly onDensity: (density: Density) => void
  /** The first column's name, and whether it is frozen at the left edge now. */
  readonly first: { readonly label: string; readonly frozen: boolean } | null
  readonly onFreeze: (frozen: boolean) => void
  readonly withheld?: readonly WithheldColumn[]
}

/**
 * The built-in views as menu items, the active one ticked. F-CP-103: a view's count at the item's end ("All orders · 24"), muted; the
 * label stays the view's name. F-CP-107: exported — a list without saved views (the customer's portal drafts) draws the same items
 * in its own Views menu.
 */
export function builtInViewItems(builtIns: ListBuiltInViews): MenuItemDef[] {
  return builtIns.items.map((view) => ({
    id: `b-${view.id}`,
    label: view.count ? (
      <span className="fw-lt-builtin">
        <span>{view.label}</span>
        <span className="fw-lt-builtin-count">{view.count}</span>
      </span>
    ) : (
      view.label
    ),
    checked: builtIns.active === view.id,
    ...(view.hint ? { description: view.hint } : {}),
    onSelect: () => builtIns.onPick(view.id),
  }))
}

/** Columns ▾: views, then the active view's verbs, then Customise (pure, for the tests). */
export function columnsMenuItems(t: Translate, input: ColumnsMenuInput, act: ColumnsMenuActions, quick?: ColumnsMenuQuick): MenuItemDef[] {
  const { answer, problem, active, changed } = input
  const items: MenuItemDef[] = []
  // B-TH-243 (ORD-G10): the list's built-in views first.
  if (input.builtIns && input.builtIns.items.length > 0) {
    const builtIns = input.builtIns
    items.push({ id: 'h-builtin', heading: true, label: t('tools.builtIn') })
    items.push(...builtInViewItems(builtIns))
    items.push({ id: 's-builtin', separator: true })
  }
  items.push({ id: 'h-views', heading: true, label: t('tools.views') })
  items.push({ id: 'built', label: t('tools.standard'), checked: active === null && input.asBuilt, description: t('tools.standardHint'), onSelect: () => act.apply(null) })
  if (answer) {
    const mine = answer.views.filter((view) => view.mine)
    const shared = answer.views.filter((view) => !view.mine)
    for (const view of mine) items.push({ id: `v-${view.id}`, label: view.name, checked: active?.id === view.id, description: sharingWords(t, view, input.locale), onSelect: () => act.apply(view) })
    if (shared.length > 0) items.push({ id: 'h-shared', heading: true, label: t('tools.shared') })
    for (const view of shared) items.push({ id: `v-${view.id}`, label: view.name, checked: active?.id === view.id, description: sharingWords(t, view, input.locale), onSelect: () => act.apply(view) })
    if (answer.views.length === 0) items.push({ id: 'none', label: t('tools.noViews'), disabled: true, description: t('tools.noViewsHint') })
  } else if (problem) {
    items.push({ id: 'retry', label: t('tools.failed'), description: t(`tools.problem.${problem}`), onSelect: act.reload })
  } else {
    items.push({ id: 'loading', label: t('tools.loadingViews'), disabled: true, description: t('tools.loadingViewsHint') })
  }
  items.push({ id: 's-views', separator: true })
  const canSave = answer?.can.save ?? false
  items.push({ id: 'save', label: t('tools.saveAs'), onSelect: act.save, ...(canSave ? {} : { disabled: true, description: answer ? t('tools.held.save') : t('tools.loadingViewsHint') }) })
  if (active) {
    if (active.changeHeld === null) {
      if (changed) items.push({ id: 'update', label: t('tools.update', { name: active.name }), description: t('tools.updateHint'), onSelect: () => act.update(active) })
      items.push({ id: 'edit', label: t('tools.edit', { name: active.name }), onSelect: () => act.edit(active) })
    } else {
      // B-TH-243 (SHEET.brand-view-F03): someone else's view, changed on my screen — never altered; saved as my own instead.
      if (changed && canSave) items.push({ id: 'saveOwn', label: t('tools.saveOwn', { name: active.name }), description: t('tools.saveOwnHint', { name: active.name }), onSelect: act.save })
      items.push({ id: 'edit', label: t('tools.edit', { name: active.name }), disabled: true, description: active.mine ? t('tools.held.manage') : t('tools.held.change') })
    }
    // B-W2b-24: my default view of the list (only a view of my own: the mark is its owner's).
    if (!active.mine) items.push({ id: 'default', label: t('tools.makeDefault', { name: active.name }), disabled: true, description: t('tools.held.defaultNotOwn') })
    else if (active.personalDefault) items.push({ id: 'default', label: t('tools.stopDefault', { name: active.name }), description: t('tools.stopDefaultHint'), onSelect: () => act.setDefault(active, false) })
    else if (canSave) items.push({ id: 'default', label: t('tools.makeDefault', { name: active.name }), description: t('tools.makeDefaultHint'), onSelect: () => act.setDefault(active, true) })
    else items.push({ id: 'default', label: t('tools.makeDefault', { name: active.name }), disabled: true, description: t('tools.held.save') })
    items.push({ id: 'link', label: t('tools.copyLink', { name: active.name }), onSelect: () => act.copy(active) })
    // B-W2b-388: My saved views on Today shows a pinned view's count; a change tells me.
    if (act.pin && input.pinned !== undefined) {
      const pin = act.pin
      if (input.pinned === null) items.push({ id: 'pin', label: t('tools.pin', { name: active.name }), disabled: true, description: t('tools.loadingViewsHint') })
      else items.push({ id: 'pin', label: t(input.pinned ? 'tools.unpin' : 'tools.pin', { name: active.name }), description: t(input.pinned ? 'tools.unpinHint' : 'tools.pinHint'), onSelect: () => pin(active, !input.pinned) })
    }
    if (active.changeHeld === null) items.push({ id: 'remove', label: t('tools.remove', { name: active.name }), tone: 'danger', onSelect: () => act.remove(active) })
  }
  items.push({ id: 's-customise', separator: true })
  items.push({ id: 'customise', label: t('tools.customiseItem'), onSelect: act.customise })
  if (quick) {
    if (quick.first) items.push({ id: 'freeze', label: t('tools.freezeFirst', { column: quick.first.label }), checked: quick.first.frozen, description: t('tools.freezeHint'), onSelect: () => quick.onFreeze(!quick.first!.frozen) })
    items.push({ id: 'h-density', heading: true, label: t('tools.customise.density') })
    for (const density of DENSITY_CHOICES) items.push({ id: `d-${density}`, label: t(`tools.density.${density}`), checked: quick.density === density, onSelect: () => quick.onDensity(density) })
    if (quick.withheld && quick.withheld.length > 0) {
      items.push({ id: 'h-withheld', heading: true, label: t('tools.withheld') })
      for (const column of quick.withheld) items.push({ id: `w-${column.label}`, label: column.label, disabled: true, description: t('tools.withheldItem', { reason: column.reason }) })
    }
  }
  return items
}

// ── B-TH-225 (threads plan TH-1a, picture 23: the Export menu says what the file holds) ──
/**
 * What a list's Export ▾ says the file holds, in the list's own words (opt-in, `ListFrame.exportAbout`): a heading (whose rows,
 * which view), a format's words with the rows it writes ("Excel (.xlsx) — all 42 orders in this view") and a note under the
 * formats ("the file = the screen …"). A list without it keeps the frame's words.
 */
export interface ExportAbout {
  readonly heading: string
  readonly formats?: Partial<Readonly<Record<ExportFormat, string>>>
  readonly note?: string
}
// ── end B-TH-225 ──

/** Export ▾: the formats the list exports to, then the person's recent exports (pure, for the tests). */
export function exportMenuItems(t: Translate, formats: readonly ExportFormat[], jobs: readonly ExportJob[], time: (iso: string) => string, act: { start: (format: ExportFormat) => void; open: (job: ExportJob) => void }, number: (value: number) => string = String, about?: ExportAbout | null): MenuItemDef[] {
  const items: MenuItemDef[] = formats.map((format) => ({ id: `f-${format}`, label: about?.formats?.[format] ?? t(`tools.exportAs.${format}`), onSelect: () => act.start(format) }))
  // B-TH-225: the heading above the formats, the note under the last one.
  if (about) {
    const last = items[items.length - 1]
    if (last && about.note) items[items.length - 1] = { ...last, description: about.note }
    items.unshift({ id: 'h-about', heading: true, label: about.heading })
  }
  const recent = recentJobs(jobs)
  if (recent.length > 0) {
    items.push({ id: 's-recent', separator: true }, { id: 'h-recent', heading: true, label: t('tools.recent') })
    for (const job of recent) {
      const status =
        job.status === 'DONE'
          ? t('tools.status.DONE', { count: job.rowCount ?? 0, rows: number(job.rowCount ?? 0) })
          : job.status === 'RUNNING'
            ? t('tools.status.RUNNING', { count: job.rowsDone, rows: number(job.rowsDone) })
            : t(`tools.status.${job.status}`)
      items.push({ id: `j-${job.id}`, label: t('tools.recentItem', { format: t(`tools.format.${job.format}`), time: time(job.createdAt) }), description: status, onSelect: () => act.open(job) })
    }
  }
  return items
}

/** The list's first column and whether the layout freezes it (Columns ▾ "Freeze …"). */
function firstColumn<T>(state: ListToolsState<T>): ColumnsMenuQuick['first'] {
  const first = state.tools.find((column) => column.fixed === 'first')
  return first ? { label: first.label, frozen: (state.layout.columns?.pinned ?? []).includes(first.id) } : null
}

/** The DS toast, or nothing when no provider is mounted (the grid card mounts one). */
function useReceipt(): (message: string, tone?: 'success' | 'danger') => void {
  let api: ReturnType<typeof useToast> | null = null
  try {
    api = useToast()
  } catch {
    api = null
  }
  return (message, tone = 'success') => api?.toast(message, tone)
}

/** The list's own built-in view that is on screen. */
const builtInOf = (builtIns: ListBuiltInViews | null | undefined) => builtIns?.items.find((view) => view.id === builtIns.active) ?? null

/** The place of Export ▾ while it is not known yet if this list can be exported: nearly every one can. */
function ExportPlace() {
  const t = useT('lists')
  return (
    <Place>
      <button type="button" className="nds-btn sm" tabIndex={-1}>
        <Download size={13} aria-hidden /> {t('tools.export')}
      </button>
    </Place>
  )
}

/** The place of both menus until the page knows which of its lists this is (useListTools `awaited`): the buttons beside them stand still when they come. */
export function ListToolsPlace({ builtIns }: { builtIns?: ListBuiltInViews | null }) {
  const t = useT('lists')
  const builtIn = builtInOf(builtIns)
  return (
    <>
      <Place>
        <button type="button" className="nds-btn sm" tabIndex={-1}>
          <Columns3 size={13} aria-hidden /> <span className="fw-lt-trigger">{builtIn ? t('tools.viewsTrigger', { name: builtIn.label }) : t('tools.columns')}</span>
        </button>
      </Place>
      <ExportPlace />
    </>
  )
}

export function ListToolsBar<T>({ state, withheld, about, builtIns, suggested, customise }: { state: ListToolsState<T>; withheld?: readonly WithheldColumn[]; about?: ExportAbout | null /* B-TH-225 */; builtIns?: ListBuiltInViews | null /* B-TH-243 */; suggested?: string | null /* B-TH-243 */; customise?: ReactNode /* F-CL-301: the list's own lines in Customise */ }) {
  const t = useT('lists')
  const locale = useLocale()
  const receipt = useReceipt()
  const transport = state.transport!
  // The address changes the transport (its query); the reads below use the latest without starting again.
  const live = useRef(transport)
  live.current = transport
  const design = transport.design
  const [columnsOpen, setColumnsOpen] = useState(design?.menu === 'columns')
  const [exportOpen, setExportOpen] = useState(design?.menu === 'export')
  const initial: Dialog | null =
    design?.dialog === 'customise'
      ? { kind: 'customise' }
      : design?.dialog === 'save'
        ? { kind: 'save' }
        : design?.dialog === 'job' && design.job
          ? { kind: 'job', job: design.job }
          : null
  const [dialog, setDialog] = useState<Dialog | null>(initial)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ToolsProblem | null>(null)
  const [jobs, setJobs] = useState<readonly ExportJob[]>([])
  const listKey = state.listKey!
  const exportsOn = !!state.answer?.exports && state.answer.can.export
  // B-W2b-388: the views I pinned to Today, read when Columns ▾ opens.
  const [pinned, setPinned] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    if (!columnsOpen || !live.current.pins) return
    live.current.pins
      .list()
      .then((ids) => setPinned(new Set(ids)))
      .catch(() => setPinned(new Set()))
  }, [columnsOpen])

  // The design's edit and remove dialogs open on the active view once the views are read.
  useEffect(() => {
    if (!design?.dialog || !state.active) return
    if (design.dialog === 'edit') setDialog((current) => current ?? { kind: 'edit', view: state.active! })
    if (design.dialog === 'remove') setDialog((current) => current ?? { kind: 'remove', view: state.active! })
  }, [design?.dialog, state.active])

  const readJobs = useCallback(() => {
    if (!exportsOn) return
    live.current
      .listExports(listKey)
      .then(setJobs)
      .catch(() => setJobs([]))
  }, [exportsOn, listKey])
  useEffect(() => readJobs(), [readJobs])

  // The e-mail's (or a reload's) `?export=<id>`: the job's dialog.
  const linkedExport = transport.linked.export
  useEffect(() => {
    if (!linkedExport) return
    transport
      .readExport(linkedExport)
      .then((job) => setDialog({ kind: 'job', job }))
      .catch(() => receipt(t('tools.problem.notFound'), 'danger'))
      .finally(() => transport.clearLinked())
    // Once per link.
  }, [linkedExport])

  // A running job's dialog asks for its state every second (then every two); a closed dialog stops asking.
  const openJob = dialog?.kind === 'job' ? dialog.job : null
  const polls = useRef(0)
  useEffect(() => {
    if (!openJob || !isActiveJob(openJob.status) || design?.dialog === 'job') return
    const timer = setTimeout(
      () => {
        polls.current++
        live.current
          .readExport(openJob.id)
          .then((job) => {
            setDialog((current) => (current?.kind === 'job' && current.job.id === job.id ? { kind: 'job', job } : current))
            if (!isActiveJob(job.status)) readJobs()
          })
          .catch((error: unknown) => setProblem(problemOf(error)))
      },
      polls.current < 10 ? 1000 : 2000,
    )
    return () => clearTimeout(timer)
  }, [openJob, readJobs, design?.dialog])

  const close = () => {
    setDialog(null)
    setProblem(null)
    setBusy(false)
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (link: string) => {
    const done = await transport.copy(link)
    receipt(done ? t('tools.save.copied') : t('tools.save.copyFailed'), done ? 'success' : 'danger')
  }

  const startExport = (format: ExportFormat) => {
    const columns = exportColumnsOf(state.columns as never)
    transport
      .startExport({ listKey, format, query: transport.query, columns, title: state.title, ...(state.active && !state.changed ? { viewName: state.active.name } : {}) }, transport.newKey())
      .then((job) => {
        polls.current = 0
        setDialog({ kind: 'job', job })
        setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)])
      })
      .catch((error: unknown) => receipt(t(`tools.problem.${problemOf(error)}`), 'danger'))
  }

  const columnsItems = columnsMenuItems(
    t,
    { locale, answer: state.answer, problem: state.problem, active: state.active, changed: state.changed, asBuilt: !state.layout.columns && !state.layout.density, ...(transport.pins ? { pinned: state.active && pinned ? pinned.has(state.active.id) : null } : {}), builtIns: builtIns ?? null /* B-TH-243 */ },
    {
      apply: (view) => state.apply(view),
      reload: state.reload,
      save: () => setDialog({ kind: 'save' }),
      update: (view) =>
        void transport
          .updateView(view, { state: stateOfScreen(state) }, transport.newKey())
          .then((next) => {
            state.saved(next)
            receipt(t('tools.save.updated'))
          })
          .catch((error: unknown) => receipt(t(`tools.problem.${problemOf(error)}`), 'danger')),
      edit: (view) => setDialog({ kind: 'edit', view }),
      copy: (view) => void copy(transport.viewLink(view.id)),
      remove: (view) => setDialog({ kind: 'remove', view }),
      setDefault: (view, on) =>
        void transport
          .setPersonalDefault(view, on, transport.newKey())
          .then((next) => {
            state.defaulted(next.view, next.personalDefaultId)
            receipt(on ? t('tools.save.defaultOn', { name: view.name }) : t('tools.save.defaultOff', { name: view.name }))
          })
          .catch((error: unknown) => receipt(t(`tools.problem.${problemOf(error)}`), 'danger')),
      customise: () => setDialog({ kind: 'customise' }),
      ...(transport.pins
        ? {
            pin: (view: SavedView, on: boolean) =>
              void transport
                .pins!.set(view.id, on)
                .then((result) => {
                  if (result !== 'ok') return receipt(t(`tools.pinProblem.${result}`), 'danger')
                  setPinned((current) => {
                    const next = new Set(current ?? [])
                    if (on) next.add(view.id)
                    else next.delete(view.id)
                    return next
                  })
                  receipt(t(on ? 'tools.save.pinned' : 'tools.save.unpinned', { name: view.name }))
                })
                .catch((error: unknown) => receipt(t(`tools.problem.${problemOf(error)}`), 'danger')),
          }
        : {}),
    },
    {
      density: state.layout.density ?? 'cozy',
      onDensity: (density) => state.setLayout({ ...state.layout, density: density === 'cozy' ? undefined : density }),
      first: firstColumn(state),
      onFreeze: (frozen) => {
        const first = state.tools.find((column) => column.fixed === 'first')
        if (!first) return
        const current = state.layout.columns ?? { order: [], hidden: [], pinned: [] }
        // F-CL-301: a leading column (the customers' picture) freezes with the name, in its place before it.
        const together = [...state.tools.filter((column) => column.fixed === 'lead').map((column) => column.id), first.id]
        const rest = current.pinned.filter((id) => !together.includes(id))
        const pinned = frozen ? [...together, ...rest] : rest
        const next = { ...current, pinned }
        state.setLayout({ ...state.layout, columns: next.order.length + next.hidden.length + next.pinned.length > 0 ? next : undefined })
      },
      ...(withheld ? { withheld } : {}),
    },
  )

  // B-TH-243: with built-in views the menu is the list's Views ▾, named after the view on screen.
  const builtIn = builtInOf(builtIns)
  const label = state.active ? (state.changed ? t('tools.activeChanged', { name: state.active.name }) : state.active.name) : builtIn ? t('tools.viewsTrigger', { name: builtIn.label }) : t('tools.columns')
  return (
    <>
      <Menu
        open={columnsOpen}
        onOpenChange={setColumnsOpen}
        label={
          <>
            <Columns3 size={13} aria-hidden /> <span className="fw-lt-trigger">{label}</span>
          </>
        }
        items={columnsItems}
        triggerProps={{ className: 'nds-btn sm', 'aria-label': t('tools.columnsLabel'), title: t('tools.columnsLabel') }}
      />
      {!state.answer && !state.problem && <ExportPlace />}
      {exportsOn && (
        <Menu
          open={exportOpen}
          onOpenChange={(open) => {
            setExportOpen(open)
            if (open) readJobs()
          }}
          label={
            <>
              <Download size={13} aria-hidden /> {t('tools.export')}
            </>
          }
          items={exportMenuItems(t, state.answer!.exports!.formats, jobs, (iso) => formatTime(iso, { locale }), { start: startExport, open: (job) => setDialog({ kind: 'job', job }) }, (value) => formatNumber(value, locale), about /* B-TH-225 */)}
          triggerProps={{ className: 'nds-btn sm', 'aria-label': t('tools.exportLabel') }}
        />
      )}

      {dialog?.kind === 'customise' && <CustomiseDialog tools={state.tools} layout={state.layout} onApply={(next) => state.setLayout(next)} onClose={close} about={customise ?? null} /* F-CL-301 */ />}
      {(dialog?.kind === 'save' || dialog?.kind === 'edit') && state.answer && (
        <SaveViewDialog
          view={dialog.kind === 'edit' ? dialog.view : null}
          answer={state.answer}
          state={stateOfScreen(state)}
          busy={busy}
          problem={problem}
          link={dialog.kind === 'edit' ? transport.viewLink(dialog.view.id) : null}
          suggested={dialog.kind === 'save' ? (suggested ?? null) : null}
          onCopy={(link) => void copy(link)}
          onSave={(draft: ViewDraft) =>
            void run(async () => {
              const view = dialog.kind === 'edit' ? await transport.updateView(dialog.view, { name: draft.name, audience: draft.audience, roleId: draft.roleId, roleDefault: draft.roleDefault }, transport.newKey()) : await transport.createView(listKey, draft, transport.newKey())
              state.saved(view)
              receipt(dialog.kind === 'edit' ? t('tools.save.updated') : t('tools.save.saved'))
              close()
            })
          }
          onClose={close}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveViewDialog
          view={dialog.view}
          busy={busy}
          problem={problem}
          onRemove={() =>
            void run(async () => {
              await transport.removeView(dialog.view)
              state.removed(dialog.view.id)
              receipt(t('tools.removeDialog.done'))
              close()
            })
          }
          onClose={close}
        />
      )}
      {dialog?.kind === 'job' && (
        <ExportJobDialog
          job={dialog.job}
          problem={problem}
          onDownload={() => void transport.download(dialog.job).catch((error: unknown) => setProblem(problemOf(error)))}
          onAgain={() => {
            close()
            startExport(dialog.job.format)
          }}
          onClose={close}
        />
      )}
    </>
  )
}
