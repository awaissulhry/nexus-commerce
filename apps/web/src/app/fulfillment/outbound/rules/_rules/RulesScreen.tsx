'use client'

/**
 * Outbound › Shipping rules (`/fulfillment/outbound/rules`, plan U14 PR 1; board O30ShippingRules).
 *
 *   Header      Test rules · New rule (primary)
 *   Notice      what the last write did (or why it failed), dismissable
 *   Card        "7 rules · 6 on" · Search rules · Show paused (n) · grow · Re-run on open shipments (Coming later)
 *   Grid        Order · Rule · When the order has · Then · Matched · On · Action (Edit + the row menu: Move up · Move
 *               down · Duplicate (starts paused) · Test with an order · Delete…). Top to bottom: the first match wins.
 *   Pager       the page's ONE key hint · "First match wins. Rules run once, when a shipment is created."
 *
 * The order is the priority: Move up / down swaps two rules and saves priorities 10, 20, 30 … (a PATCH per rule whose
 * priority changed). Duplicate posts a paused copy right under the original. Delete asks first.
 * The editor and the test open from the address — `?rule=<id|new>`, `?test=1` — and are, until ov2/rules-editor-test,
 * the legacy ones in `../RulesClient.tsx`.
 * Reads need inventory.view (a 403 says so, no Try again); writes need inventory.adjust (held with the reason).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, FlaskConical, ListChecks, Plus, Search, SearchX } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Modal, useNarrow } from '@/design-system/components'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, GridSearchSlot, NexusGrid, useGridShortcuts,
  type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import { RuleEditModal, SimulatorModal } from '../RulesClient'
import { createRule, deleteRule, patchRule, readRules } from './rulesApi'
import { RULE_COLUMNS, RULE_DEFAULT_COLDEF, type RulesGridContext } from './rulesColumns'
import {
  FOOT_WORDS, RERUN_HELD, RULES_KEY_HINTS, RULES_WRITE_HELD, copiedNotice, copyBody, countWords, deleteQuestion,
  deletedNotice, errorWords, failedNotice, movedNotice, moved, parseRulesParams, pausedCount, priorityPatches, ruleRows,
  toggledNotice, withCopy, withRulesParams, type Notice, type RuleRow, type ShippingRule,
} from './rulesModel'
import s from './rules.module.css'

const RULES_HREF = outboundHref('shippingRules')
const ROW_ID: NonNullable<NexusGridProps<RuleRow>['getRowId']> = (p) => p.data.rule.id

interface Read { rules: ShippingRule[] | null; error: string | null; forbidden: boolean }

/** Save the order: one PATCH per rule whose priority is not its slot's. Answers how many failed. */
async function saveOrder(ordered: readonly ShippingRule[]): Promise<{ failed: number; error: string }> {
  let failed = 0
  let error = ''
  for (const p of priorityPatches(ordered)) {
    const a = await patchRule(p.id, { priority: p.priority })
    if (!a.ok) { failed += 1; error = errorWords(a.status, a.body) }
  }
  return { failed, error }
}

export default function RulesScreen() {
  const router = useRouter()
  const query = useSearchParams()?.toString() ?? ''
  const params = useMemo(() => parseRulesParams(query), [query])
  const { status: authStatus, has } = useAuth()
  const canEdit = authStatus !== 'authed' || has('inventory.adjust')
  const narrow = useNarrow()

  const [read, setRead] = useState<Read>({ rules: null, error: null, forbidden: false })
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const a = await readRules(controller.signal)
      if (controller.signal.aborted) return
      if (a.ok && a.body) setRead({ rules: a.body.items ?? [], error: null, forbidden: false })
      else setRead((r) => ({ rules: r.rules, error: errorWords(a.status, a.body), forbidden: a.status === 403 }))
    } catch {
      // Aborted: a newer read is on its way.
    }
  }, [])
  useEffect(() => { void load(); return () => abort.current?.abort() }, [load])

  const rules = read.rules
  const [showPaused, setShowPaused] = useState(false)
  const [q, setQ] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [delId, setDelId] = useState<string | null>(null)
  const rows = useMemo(() => (rules ? ruleRows(rules, { showPaused, q, now: new Date() }) : []), [rules, showPaused, q])
  const held = !canEdit ? RULES_WRITE_HELD : busy ? 'Saving…' : null

  // ── The address: the editor and the test ──
  const go = useCallback((next: { rule?: string | null; test?: boolean }) => {
    router.replace(`${RULES_HREF}${withRulesParams(query, next)}`, { scroll: false })
  }, [router, query])
  const edit = useCallback((id: string) => go({ rule: id }), [go])

  // ── Writes ──
  const write = useCallback(async (work: () => Promise<Notice>) => {
    setBusy(true)
    try { setNotice(await work()) } finally { setBusy(false); void load() }
  }, [load])
  const toggle = useCallback((row: RuleRow) => void write(async () => {
    const on = !row.rule.isActive
    const a = await patchRule(row.rule.id, { isActive: on })
    return a.ok ? toggledNotice(row.rule.name, on) : failedNotice(`“${row.rule.name}” could not be switched`, errorWords(a.status, a.body))
  }), [write])
  const gridApi = useRef<GridApi<RuleRow> | null>(null)
  const move = useCallback((id: string, dir: -1 | 1) => {
    const next = rules ? moved(rules, id, dir) : null
    const rule = rules?.find((r) => r.id === id)
    if (!next || !rule) return
    setRead((r) => ({ ...r, rules: next }))
    void write(async () => {
      const { failed, error } = await saveOrder(next)
      return failed ? failedNotice('The new order was not saved', error) : movedNotice(rule.name, dir)
    })
  }, [rules, write])
  const duplicate = useCallback((id: string) => {
    const body = rules ? copyBody(rules, id) : null
    const rule = rules?.find((r) => r.id === id)
    if (!body || !rules || !rule) return
    void write(async () => {
      const a = await createRule(body)
      if (!a.ok || !a.body) return failedNotice(`“${rule.name}” could not be copied`, errorWords(a.status, a.body))
      setShowPaused(true)
      const { failed, error } = await saveOrder(withCopy(rules, id, a.body))
      return failed ? failedNotice('The copy was made, but the new order was not saved', error) : copiedNotice(rule.name)
    })
  }, [rules, write])
  const delRule = rules?.find((r) => r.id === delId) ?? null
  const confirmDelete = useCallback(() => {
    if (!delRule) return
    setDelId(null)
    void write(async () => {
      const a = await deleteRule(delRule.id)
      return a.ok ? deletedNotice(delRule.name) : failedNotice(`“${delRule.name}” could not be deleted`, errorWords(a.status, a.body))
    })
  }, [delRule, write])

  // ── Grid context (the cells read it through a ref: the columns stay stable) ──
  const ctxRef = useRef<RulesGridContext>(null as unknown as RulesGridContext)
  ctxRef.current = { edit, toggle, move, duplicate, test: () => go({ test: true }), askDelete: setDelId, held }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const onGridReady = useCallback((e: GridReadyEvent<RuleRow>) => { gridApi.current = e.api }, [])
  // A switch or a menu inside the row re-renders with the new `held`.
  useEffect(() => { gridApi.current?.refreshCells({ columns: ['on', 'action'], force: true }) }, [held])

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
    { key: 'Enter', label: 'Edit', run: () => { const f = focused(); if (f) edit(f.row.rule.id) } },
    { key: 'Space', label: 'Switch on or off', run: () => { const f = focused(); if (f && !held) toggle(f.row) }, disabled: held ?? false },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !narrow })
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
  const newRule = () => go({ rule: 'new' })
  let body: ReactNode
  if (!rules && read.error) {
    body = (
      <EmptyState
        icon={<AlertTriangle size={20} aria-hidden />}
        title={read.forbidden ? 'You cannot see the shipping rules' : 'The shipping rules could not be read'}
        description={read.forbidden ? read.error : `${read.error} Nothing changed.`}
        action={read.forbidden ? undefined : <Button size="sm" onClick={() => void load()}>Try again</Button>}
      />
    )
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
        domLayout="autoHeight"
        rows="media"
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

  const legacyRule = params.rule && params.rule !== 'new' ? rules?.find((r) => r.id === params.rule) ?? null : null
  const del = delRule ? deleteQuestion(delRule) : null

  return (
    <OutboundFrame
      title="Shipping rules"
      subtitle="Pick the carrier and service when a shipment is created. Top to bottom: the first rule that matches wins."
      actions={(
        <>
          <Button size="sm" onClick={() => go({ test: true })} heldReason={held}><FlaskConical size={13} aria-hidden /> Test rules</Button>
          <Button size="sm" variant="primary" onClick={newRule} heldReason={held}><Plus size={13} aria-hidden /> New rule</Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
        {rules && read.error && (
          <Banner tone="danger" title="The shipping rules could not be refreshed" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
            {read.error} The rules below are from the last read.
          </Banner>
        )}
        <GridCard
          toolbar={(
            <GridToolbar
              count={rules ? countWords(rules) : undefined}
              right={(
                <Button size="sm" heldReason={RERUN_HELD}>Re-run on open shipments <Tag tone="neutral">Coming later</Tag></Button>
              )}
            >
              <GridSearchSlot>
                <Input
                  ref={searchRef}
                  size="sm"
                  type="search"
                  aria-label="Search rule names"
                  placeholder="Search rules"
                  leadingIcon={<Search size={13} aria-hidden />}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </GridSearchSlot>
              <FilterChip pressed={showPaused} count={paused} onClick={() => setShowPaused((v) => !v)}>Show paused</FilterChip>
            </GridToolbar>
          )}
          footer={rules ? (
            <div className="nds-grid-pager">
              {!narrow && <GridKeyHint placement="pager" hints={RULES_KEY_HINTS} />}
              <span className="nds-grid-pager-grow" />
              <span className="nds-grid-pager-count">{FOOT_WORDS}</span>
            </div>
          ) : undefined}
        >
          {body}
        </GridCard>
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

      {params.rule && (params.rule === 'new' || legacyRule) && (
        <RuleEditModal
          rule={legacyRule ? { ...legacyRule, conditions: legacyRule.conditions ?? {}, actions: legacyRule.actions ?? {} } : null}
          onClose={() => go({ rule: null })}
          onSaved={() => { go({ rule: null }); void load() }}
        />
      )}
      {params.test && <SimulatorModal onClose={() => go({ test: false })} />}
    </OutboundFrame>
  )
}
