'use client'

/**
 * Outbound › Shipping rules (`/fulfillment/outbound/rules`, plan U14 PR 1; board O30ShippingRules).
 *
 *   Header      Test rules · New rule (primary)
 *   Notice      what the last write did (or why it failed), dismissable
 *   Waterfall   visual pass (board O30): every rule in the order it is checked, its matches as a bar, then the default
 *               carrier "not counted"; the heading says "7 rules, 6 on"; an InfoTip says first match wins
 *   Card        Search rules · Show paused (n) · grow · Re-run on open shipments (RerunModal)
 *   Grid        Order · Rule · When the order has · Then · Matched · On · Action (Edit + the row menu: Move up · Move
 *               down · Duplicate (starts paused) · Test with an order · Delete…). Top to bottom: the first match wins.
 *   Footer      the DS sheet footer: the `?` keys
 *   Frame       a sheet page (round 2, L1): the band stays, the card docks under it edge to edge; a phone shows cards (L4).
 *
 * The order is the priority: Move up / down swaps two rules and saves priorities 10, 20, 30 … (a PATCH per rule whose
 * priority changed). Duplicate posts a paused copy right under the original. Delete asks first.
 * The editor (RuleEditor, board O30bRuleEditor) and the test (RuleTest, board O30cRuleTest) open from the address —
 * `?rule=<id|new>`, `?test=1` — and both need inventory.adjust (the test is a POST).
 * The re-run (`?rerun=1`) changes shipments, so it needs outbound.manage.
 * Reads need inventory.view (a 403 says so, no Try again); writes need inventory.adjust (held with the reason).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, FlaskConical, ListChecks, MoreHorizontal, Plus, Search, SearchX } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, Card, EmptyState, Menu, Modal, useNarrow } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSearchSlot, GridSheetFooter, NexusGrid, useGridShortcuts,
  type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, InfoTip, Input, Tag, Toggle } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../../_area/pageRouter'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { ReadError } from '../../../_ui/ReadError'
import { outboundHref } from '../../_lib/outboundRoutes'
import { RuleEditor } from './RuleEditor'
import { addressRefusal, missingRuleNotice } from './ruleForm'
import { RerunModal } from './RerunModal'
import { RuleTest } from './RuleTest'
import { createRule, deleteRule, patchRule, readRules } from './rulesApi'
import { Chips, Matched, RULE_COLUMNS, RULE_DEFAULT_COLDEF, rowMenuItems, type RulesGridContext } from './rulesColumns'
import {
  LATER_TAG, WATERFALL_TIP, LATER_TITLE, ORDER_UNSURE, RERUN_NO_ROLE, RULES_KEY_HINTS, RULES_WRITE_HELD, RULE_GONE_WORDS, copiedNotice, copyBody, copyPlaceFailedNotice,
  deleteQuestion, deletedNotice, errorWords, failedNotice, movedNotice, moved, notMovedNotice, orderFailedNotice, parseRulesParams,
  orderWords, pausedCount, priorityPatches, ruleRows, toggledNotice, waterfallRows, waterfallSub, withCopy, withRulesParams, type Notice, type RuleRow, type RuleTag, type ShippingRule,
} from './rulesModel'
import s from './rules.module.css'

const RULES_HREF = outboundHref('shippingRules')
const ROW_ID: NonNullable<NexusGridProps<RuleRow>['getRowId']> = (p) => p.data.rule.id

const NO_TAGS: readonly RuleTag[] = []
interface Read { rules: ShippingRule[] | null; tags?: RuleTag[]; error: string | null; forbidden: boolean }
type Fresh = { ok: true; rules: ShippingRule[] } | { ok: false; error: string }

/** The rules as Nexus has them now: every renumber is built on this, never on the list on screen (another person may
 *  have moved or deleted a rule since it was read). */
async function readFresh(): Promise<Fresh> {
  const a = await readRules()
  return a.ok && a.body ? { ok: true, rules: a.body.items ?? [] } : { ok: false, error: errorWords(a.status, a.body, 'read') }
}

/** Save the order: one PATCH per rule whose priority is not its slot's, in order, stopping at the first refusal. */
async function saveOrder(ordered: readonly ShippingRule[]): Promise<{ saved: number; total: number; error: string | null }> {
  const patches = priorityPatches(ordered)
  for (const [i, p] of patches.entries()) {
    const a = await patchRule(p.id, { priority: p.priority })
    if (!a.ok) return { saved: i, total: patches.length, error: errorWords(a.status, a.body, 'write') }
  }
  return { saved: patches.length, total: patches.length, error: null }
}

export default function RulesScreen() {
  const router = usePageRouter()
  const query = useSearchParams()?.toString() ?? ''
  const params = useMemo(() => parseRulesParams(query), [query])
  const { status: authStatus, has } = useAuth()
  const canEdit = authStatus !== 'authed' || has('inventory.adjust')
  const rerunHeld = authStatus !== 'authed' || has('outbound.manage') ? null : RERUN_NO_ROLE
  const narrow = useNarrow()
  const phone = useCardList()

  // `read` is the list as last read from Nexus; `pending` an order on its way (shown until the next read settles it).
  const [read, setRead] = useState<Read>({ rules: null, error: null, forbidden: false })
  const [pending, setPending] = useState<ShippingRule[] | null>(null)
  const [unsure, setUnsure] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async (): Promise<boolean> => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const a = await readRules(controller.signal)
      if (controller.signal.aborted) return false
      if (a.ok && a.body) {
        setRead({ rules: a.body.items ?? [], tags: a.body.tags ?? [], error: null, forbidden: false })
        setUnsure(false)
        return true
      }
      setRead((r) => ({ ...r, error: errorWords(a.status, a.body, 'read'), forbidden: a.status === 403 }))
      return false
    } catch {
      return false // Aborted: a newer read is on its way.
    }
  }, [])
  useEffect(() => { void load(); return () => abort.current?.abort() }, [load])

  const rules = pending ?? read.rules
  const tags = read.tags ?? NO_TAGS
  const [showPaused, setShowPaused] = useState(false)
  const [q, setQ] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [delId, setDelId] = useState<string | null>(null)
  const rows = useMemo(() => (rules ? ruleRows(rules, { showPaused, q, now: new Date(), tags }) : []), [rules, showPaused, q, tags])
  const writeHeld = canEdit ? null : RULES_WRITE_HELD
  const held = writeHeld ?? (busy ? 'Saving…' : null)

  // ── The address: the editor and the test ──
  const go = useCallback((next: { rule?: string | null; test?: boolean; rerun?: boolean }) => {
    router.replace(`${RULES_HREF}${withRulesParams(query, next)}`, { scroll: false })
  }, [router, query])
  // The editor has no read-only state: without Adjust inventory it is held, like New rule.
  const edit = useCallback((id: string) => { if (!writeHeld) go({ rule: id }) }, [go, writeHeld])

  // ── Writes: each one ends with a read; an order on screen that the read cannot confirm goes back to the last read ──
  const write = useCallback(async (work: () => Promise<Notice>, after?: () => void) => {
    setBusy(true)
    try { setNotice(await work()) } finally {
      const ok = await load()
      setPending(null)
      if (!ok) setUnsure(true)
      setBusy(false)
      after?.()
    }
  }, [load])
  const toggle = useCallback((row: RuleRow) => void write(async () => {
    const on = !row.rule.isActive
    const a = await patchRule(row.rule.id, { isActive: on })
    return a.ok ? toggledNotice(row.rule.name, on) : failedNotice(`“${row.rule.name}” could not be switched`, errorWords(a.status, a.body, 'write'))
  }), [write])
  const gridApi = useRef<GridApi<RuleRow> | null>(null)
  const move = useCallback((id: string, dir: -1 | 1) => {
    const name = rules?.find((r) => r.id === id)?.name
    if (!name) return
    void write(async () => {
      const fresh = await readFresh()
      if (!fresh.ok) return failedNotice('The new order was not saved', fresh.error)
      const next = moved(fresh.rules, id, dir)
      if (!next) return notMovedNotice(name)
      setPending(next)
      const { saved, total, error } = await saveOrder(next)
      return error ? orderFailedNotice(saved, total, error) : movedNotice(name, dir)
    })
  }, [rules, write])
  const duplicate = useCallback((id: string) => {
    const name = rules?.find((r) => r.id === id)?.name
    if (!name) return
    void write(async () => {
      const fresh = await readFresh()
      if (!fresh.ok) return failedNotice(`“${name}” could not be copied`, fresh.error)
      const body = copyBody(fresh.rules, id)
      if (!body) return failedNotice(`“${name}” could not be copied`, RULE_GONE_WORDS)
      const a = await createRule(body)
      if (!a.ok || !a.body) return failedNotice(`“${name}” could not be copied`, errorWords(a.status, a.body, 'write'))
      setShowPaused(true)
      const { saved, total, error } = await saveOrder(withCopy(fresh.rules, id, a.body))
      return error ? copyPlaceFailedNotice(name, saved, total, error) : copiedNotice(name)
    })
  }, [rules, write])
  const delRule = rules?.find((r) => r.id === delId) ?? null
  // After a delete the focus goes to the next row's name, else the previous one's, else New rule.
  const focusAfter = useRef<string | null>(null)
  const confirmDelete = useCallback(() => {
    if (!delRule) return
    const at = rows.findIndex((r) => r.rule.id === delRule.id)
    focusAfter.current = rows[at + 1]?.rule.id ?? rows[at - 1]?.rule.id ?? null
    setDelId(null)
    void write(async () => {
      const a = await deleteRule(delRule.id)
      return a.ok ? deletedNotice(delRule.name) : failedNotice(`“${delRule.name}” could not be deleted`, errorWords(a.status, a.body, 'write'))
    }, () => window.setTimeout(() => {
      const id = focusAfter.current
      const host = hostRef.current
      const index = id ? gridApi.current?.getRowNode(id)?.rowIndex : null
      if (id && index != null) gridApi.current?.ensureIndexVisible(index)
      const target = id ? host?.querySelector<HTMLElement>(`[row-id="${CSS.escape(id)}"] [col-id="rule"] button`) : null
      ;(target ?? document.querySelector<HTMLElement>('[data-rules-new]'))?.focus()
    }, 50))
  }, [delRule, rows, write])

  // ── Grid context (the cells read it through a ref: the columns stay stable) ──
  const ctxRef = useRef<RulesGridContext>(null as unknown as RulesGridContext)
  ctxRef.current = { edit, toggle, move, duplicate, test: () => go({ test: true }), askDelete: setDelId, held, editHeld: writeHeld }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const onGridReady = useCallback((e: GridReadyEvent<RuleRow>) => { gridApi.current = e.api }, [])
  // A phone card per rule (round 2, L4): the name (opens the editor) · On · ⋯; under it "Order 1", the place that decides
  // the match (audit V: a phone lost it); When, Then and Matched as fields. The chips wrap inside the card, never cut.
  const cardFields = useMemo(() => ({
    order: { role: 'subtitle' as const, draw: (row: RuleRow) => orderWords(row.n) },
    rule: {
      role: 'title' as const,
      draw: (row: RuleRow) => (
        <Button variant="link" size="sm" inline heldReason={ctxRef.current.editHeld} onClick={() => ctxRef.current.edit(row.rule.id)}>{row.rule.name}</Button>
      ),
    },
    when: { draw: (row: RuleRow) => <span className={`${s.chips} ${s.cardChips}`}><Chips chips={row.conds} /></span> },
    then: {
      draw: (row: RuleRow) => (
        <span className={`${s.chips} ${s.cardChips}`}>
          <Chips chips={row.acts} />
          {row.hasLater && <Tag tone="warning" title={LATER_TITLE}>{LATER_TAG}</Tag>}
        </span>
      ),
    },
    matched: { draw: (row: RuleRow) => <Matched row={row} /> },
    on: {
      role: 'aside' as const,
      draw: (row: RuleRow) => {
        const why = ctxRef.current.held
        const name = `${row.rule.name} on`
        return why
          ? <Toggle size="sm" checked={row.rule.isActive} aria-label={name} aria-disabled aria-description={why} />
          : <Toggle size="sm" checked={row.rule.isActive} aria-label={name} onChange={() => ctxRef.current.toggle(row)} />
      },
    },
    action: {
      role: 'actions' as const,
      draw: (row: RuleRow) => (
        <Menu label={<MoreHorizontal size={14} aria-hidden />} align="right" items={rowMenuItems(row, ctxRef.current)}
          triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More for ${row.rule.name}` }} />
      ),
    },
  }), [])
  // A switch or a menu inside the row re-renders with the new `held`.
  useEffect(() => { gridApi.current?.refreshCells({ columns: ['rule', 'on', 'action'], force: true }) }, [held])

  // ── Keys (ONE info glyph left of the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const focused = useCallback((): { row: RuleRow; index: number } | null => {
    const api = gridApi.current
    const cell = api?.getFocusedCell()
    const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : undefined
    return row && cell ? { row, index: cell.rowIndex } : null
  }, [])
  const focusRow = useCallback((index: number) => {
    const api = gridApi.current
    if (!api || index < 0 || index >= api.getDisplayedRowCount()) return
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, api.getFocusedCell()?.column ?? 'rule')
  }, [])
  const step = useCallback((by: number) => focusRow((focused()?.index ?? -1) + by), [focused, focusRow])
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => step(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => step(-1), repeat: true },
    { key: 'Enter', label: 'Edit', run: () => { const f = focused(); if (f) edit(f.row.rule.id) }, disabled: writeHeld ?? false },
    { key: 'Space', label: 'Switch on or off', run: () => { const f = focused(); if (f && !held) toggle(f.row) }, disabled: held ?? false },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !narrow, fromPage: true })
  usePageKeys(narrow ? null : RULES_KEY_HINTS)
  // Alt+↑ / Alt+↓ move the focused rule (the shortcut hook leaves modifier keys alone). Caught on the way down, before
  // the grid's own ArrowUp / ArrowDown moves the focus to the next row.
  useEffect(() => {
    const el = hostRef.current
    if (!el || narrow) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || held) return
      const f = focused()
      if (!f || (e.target as HTMLElement | null)?.closest('input, textarea, [role="menu"]')) return
      e.preventDefault()
      e.stopPropagation()
      const dir = e.key === 'ArrowUp' ? -1 : 1
      move(f.row.rule.id, dir)
      window.requestAnimationFrame(() => focusRow(f.index + dir))
    }
    el.addEventListener('keydown', onKey, true)
    return () => el.removeEventListener('keydown', onKey, true)
  }, [narrow, held, focused, move, focusRow])

  // ── The card ──
  const paused = rules ? pausedCount(rules) : 0
  const waterfall = useMemo(() => (rules ? waterfallRows(rules) : []), [rules])
  const newRule = () => go({ rule: 'new' })
  let body: ReactNode
  if (!rules && read.error) {
    // R-V1: nothing shown yet → the one failed-read card (a missing permission says so, with no Try again).
    body = read.forbidden
      ? <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot see the shipping rules" description={read.error} />
      : <ReadError thing="the shipping rules" error={read.error} shown={false} onRetry={() => void load()} />
  } else if (!rules) {
    body = <GridLoadingOverlay rows={5} />
  } else if (rules.length === 0) {
    body = (
      <EmptyState
        icon={<ListChecks size={20} aria-hidden />}
        title="No shipping rules yet"
        description="Every shipment gets the default carrier. A rule picks the carrier and service when a shipment is created."
        action={<Button size="sm" variant="primary" onClick={newRule} heldReason={held}><Plus size={13} aria-hidden /> New rule</Button>}
      />
    )
  } else if (rows.length === 0) {
    body = <EmptyState icon={<SearchX size={20} aria-hidden />} title="No rule matches the search" description="Clear the search, or show the paused rules." />
  } else {
    body = (
      <NexusGrid<RuleRow>
        fill
        rows="two-line"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={RULE_COLUMNS}
        defaultColDef={RULE_DEFAULT_COLDEF}
        context={context}
        onGridReady={onGridReady}
        suppressCellFocus={false}
      />
    )
  }

  const editing = params.rule && params.rule !== 'new' ? rules?.find((r) => r.id === params.rule) ?? null : null
  // `?rule=<id>` of a rule the list does not hold (deleted, or a wrong link): say so and drop it from the address.
  const missing = !!params.rule && params.rule !== 'new' && !!read.rules && !pending && !editing
  useEffect(() => {
    if (missing) { setNotice(missingRuleNotice); go({ rule: null }) }
  }, [missing, go])
  // The address asks for a window this person cannot open now (no Adjust inventory; the editor without a list).
  const refusal = JSON.stringify(addressRefusal(params, { writeHeld: !!writeHeld, listFailed: !read.rules && !!read.error }))
  useEffect(() => {
    const r = JSON.parse(refusal) as ReturnType<typeof addressRefusal>
    if (r) { setNotice(r.notice); go(r.drop) }
  }, [refusal, go])
  const del = delRule ? deleteQuestion(delRule) : null

  // The toolbar's parts, shared by the grid card and the phone cards.
  const searchBox = (
    <Input
      ref={searchRef}
      size="sm"
      fieldClassName={phone ? s.phoneSearch : undefined}
      touch={phone}
      type="search"
      aria-label="Search rule names"
      placeholder="Search rules"
      leadingIcon={<Search size={13} aria-hidden />}
      value={q}
      onChange={(e) => setQ(e.target.value)}
    />
  )
  // "Show paused" only while there is a rule to show (audit V: "Show paused 0" beside an empty list).
  const pausedChip = rules && rules.length > 0
    ? <FilterChip pressed={showPaused} count={paused} onClick={() => setShowPaused((v) => !v)}>Show paused</FilterChip>
    : null
  const rerun = <Button size="sm" onClick={() => go({ rerun: true })} heldReason={rerunHeld ?? held}>Re-run on open shipments</Button>

  return (
    <OutboundFrame
      title="Shipping rules"
      subtitle="First match wins"
      actions={(
        <>
          <Button size="sm" onClick={() => go({ test: true })} heldReason={held}><FlaskConical size={13} aria-hidden /> Test rules</Button>
          <Button size="sm" variant="primary" onClick={newRule} heldReason={held} data-rules-new=""><Plus size={13} aria-hidden /> New rule</Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
          {unsure && (
            <Banner tone="danger" title={ORDER_UNSURE.title} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              {ORDER_UNSURE.description}
            </Banner>
          )}
          {/* Empty too: the default carrier row alone, so the picture is complete (P1 §3.9). */}
          {rules && (
            <Card
              header="Rules in the order they are checked"
              description={waterfallSub(rules)}
              headingLevel={2}
              headerAction={<InfoTip tip={WATERFALL_TIP} />}
            >
              <div className={s.waterfall}>
                <BarList label="Rules in the order they are checked, matches since created" items={waterfall} format={(n) => n.toLocaleString('en-GB')} />
              </div>
            </Card>
          )}
          {rules && !unsure && <ReadError thing="the shipping rules" error={read.error} shown onRetry={() => void load()} />}
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            // A phone (round 2, L4): the rules as cards, as every Outbound grid page — the name opens the editor.
            <GridCardList<RuleRow>
              label="Shipping rules"
              rows={rules ? rows : null}
              rowId={(row) => row.rule.id}
              columns={RULE_COLUMNS}
              fields={cardFields}
              search={searchBox}
              tools={(
                <>
                  {pausedChip}
                  {rerun}
                </>
              )}
              state={rules && rows.length > 0 ? null : rules || read.error ? body : null}
            />
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar right={rerun}>
                  <GridSearchSlot>{searchBox}</GridSearchSlot>
                  {pausedChip}
                </GridToolbar>
              )}
              // The DS's one sheet footer (round 2, L2): the rule of the list and the `?` keys.
              footer={rules ? <GridSheetFooter count={null} hints={narrow ? null : RULES_KEY_HINTS} touch={narrow} /> : undefined}
            >
              {body}
            </GridCard>
          )}
        </div>
      </div>

      <Modal
        open={!!del}
        onClose={() => setDelId(null)}
        title={del?.title}
        subtitle={del?.subtitle}
        footer={(
          <>
            <Button onClick={() => setDelId(null)}>Keep it</Button>
            <Button variant="danger" onClick={confirmDelete}>Delete rule</Button>
          </>
        )}
      >
        <p className={s.p}>{del?.body}</p>
      </Modal>

      {params.rule && !writeHeld && rules && (params.rule === 'new' || editing) && (
        <RuleEditor
          key={params.rule}
          rule={editing}
          rules={rules}
          tags={tags}
          onClose={() => go({ rule: null })}
          onSaved={(n) => { setNotice(n); go({ rule: null }); void load() }}
          onReload={() => void load()}
        />
      )}
      {params.rerun && !rerunHeld && <RerunModal onClose={() => go({ rerun: false })} onDone={(n) => { setNotice(n); go({ rerun: false }); void load() }} />}
      {params.test && !writeHeld && <RuleTest tags={tags} onClose={() => go({ test: false })} />}
    </OutboundFrame>
  )
}
