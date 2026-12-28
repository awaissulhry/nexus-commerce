'use client'

/**
 * Bulk operations › Automation › Rules (AUTO-1, board Automation-rules).
 *   toolbar  "7 rules" · a search by name — or, while rules are ticked, Turn on (partial reach "Turn on 1 of 2"; held
 *            without 'Price edit' when only price rules are left) · Turn off · Delete… · Clear
 *   grid     ☐ · On · Name · When · What it changes · Last run · Runs · Daily cap · Edit ⋯ (ruleColumns.tsx)
 *   note     what a rule does, that price and stock changes wait for approval, dry run, the daily cap
 *   empty    "No rules yet" · New rule
 */
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Info, Plus, Power, PowerOff, Search, Trash2, Workflow } from 'lucide-react'
import { Banner, EmptyState, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry, type GridApi,
} from '@/design-system/grid'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RULE_COLUMNS, RULE_COLUMNS_PINNED, type RuleCellContext, type RuleCellHandlers } from './ruleColumns'
import { deleteRules, setRulesEnabled, type ListState } from './automationApi'
import { useSameOrder } from '../_shell/sameOrder'
import { RULES_NOTE, resultWords, ruleBulk, ruleCountWords, ruleDeleteQuestion, type RuleRow } from './automationModel'
import { NEW_RULE_HREF, ruleHref } from './editorHref'
import s from './automation.module.css'

export interface RulesPanelProps {
  rules: ListState<RuleRow>
  canPrice: boolean
  /** Open Runs filtered on one rule. */
  onShowRuns: (ruleId: string) => void
}

export default function RulesPanel({ rules, canPrice, onShowRuns }: RulesPanelProps) {
  const { toast } = useToast()
  const confirm = useActionConfirm(), narrow = useNarrow()
  const [search, setSearch] = useState('')
  const [api, setApi] = useState<GridApi<RuleRow> | null>(null)
  const [ticked, setTicked] = useState<RuleRow[]>([])
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  const all = useSameOrder(rules.rows)
  const rowData = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (all ?? []).filter((r) => !q || r.name.toLowerCase().includes(q))
  }, [all, search])
  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])

  const setOn = useCallback(async (ids: readonly string[], on: boolean) => {
    if (ids.length === 0) return
    setBusy(new Set(ids))
    const { done, failed, firstError } = await setRulesEnabled(ids, on)
    setBusy(new Set())
    const { words, tone } = resultWords(on ? 'Turned on' : 'Turned off', done, failed)
    toast(failed > 0 && firstError ? `${words}. ${firstError}` : words, tone)
    await rules.refresh()
  }, [toast, rules])

  const remove = useCallback(async (rows: readonly RuleRow[]) => {
    if (rows.length === 0) return
    const q = ruleDeleteQuestion(rows)
    const ok = await confirm.ask({ level: 'confirm', title: q.title, reach: 'local-destructive', consequences: q.consequences, confirmLabel: q.confirmLabel, reversal: q.reversal, acknowledge: q.acknowledge })
    if (!ok) return
    setBusy(new Set(rows.map((r) => r.id)))
    const { done, failed } = await deleteRules(rows.map((r) => r.id))
    setBusy(new Set())
    const { words, tone } = resultWords('Deleted', done, failed)
    toast(words, tone)
    clear()
    await rules.refresh()
  }, [confirm, toast, clear, rules])

  const handlers = useRef<RuleCellHandlers>({ setOn: () => {}, showRuns: () => {}, remove: () => {}, busy: new Set(), canPrice, editHref: ruleHref })
  handlers.current = {
    setOn: (row, on) => { void setOn([row.id], on) },
    showRuns: (row) => onShowRuns(row.id),
    remove: (row) => { void remove([row]) },
    busy,
    canPrice,
    editHref: ruleHref,
  }
  const context = useMemo<RuleCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<RuleRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: RuleRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<RuleRow> }) => setApi(e.api), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<RuleRow> }) => setTicked(e.api.getSelectedRows()), [])
  const noRowsParams = useMemo(() => ({ title: 'No rule matches', message: 'Clear the search to see every rule.', action: { label: 'Clear the search', onClick: () => setSearch('') } }), [])

  const bulk = ruleBulk(ticked, canPrice)
  const working = busy.size > 0 ? 'Changing… this takes a few seconds.' : undefined

  if (rules.error && !all) {
    return (
      <Banner tone="danger" title="The rules could not be read." action={<Button size="sm" onClick={() => void rules.refresh()} heldReason={rules.loading ? 'Reading the list…' : undefined}>Try again</Button>}>
        {rules.error}
      </Banner>
    )
  }

  if (all && all.length === 0) {
    return (
      <GridCard toolbar={<GridToolbar count={<><b>0</b> rules</>} />}>
        <EmptyState
          icon={<Workflow size={24} aria-hidden />}
          title="No rules yet"
          description="A rule runs bulk changes on its own when a bulk job finishes, a schedule runs or every 15 minutes."
          action={<Button asChild size="sm" variant="primary"><Link href={NEW_RULE_HREF}><Plus size={13} aria-hidden /> New rule</Link></Button>}
        />
      </GridCard>
    )
  }

  return (
    <>
      {rules.error && (
        <Banner tone="danger" title="The rules could not be read again. They show what was read last." action={<Button size="sm" onClick={() => void rules.refresh()}>Try again</Button>}>
          {rules.error}
        </Banner>
      )}
      <GridCard
        toolbar={(
          <GridToolbar
            count={ticked.length > 0 ? undefined : all ? <><b>{all.length.toLocaleString('en-GB')}</b> {ruleCountWords(all.length)}</> : '—'}
            wrap
          >
            {ticked.length > 0 ? (
              <GridSelectionActions>
                <SelectionLabel>{`${ticked.length} selected`}</SelectionLabel>
                <Button size="sm" onClick={() => void setOn(bulk.on.ids, true)} heldReason={working ?? bulk.on.heldReason}>
                  <Power size={13} aria-hidden /> {bulk.on.label}
                </Button>
                <Button size="sm" onClick={() => void setOn(bulk.off.ids, false)} heldReason={working ?? bulk.off.heldReason}>
                  <PowerOff size={13} aria-hidden /> {bulk.off.label}
                </Button>
                <Button size="sm" onClick={() => void remove(ticked)} heldReason={working}>
                  <Trash2 size={13} aria-hidden /> Delete…
                </Button>
                <Button size="sm" variant="quiet" onClick={clear}>Clear</Button>
              </GridSelectionActions>
            ) : (
              <GridSearchSlot>
                <Input size="sm" leadingIcon={<Search size={13} aria-hidden />} placeholder="Rule name…" aria-label="Search rules" value={search} onChange={(e) => setSearch(e.target.value)} />
              </GridSearchSlot>
            )}
          </GridToolbar>
        )}
      >
        {!all ? (
          <div className={s.pad}><Skeleton height={240} /></div>
        ) : (
          <NexusGrid<RuleRow>
            domLayout="autoHeight"
            rows="two-line"
            rowData={rowData}
            columnDefs={narrow ? RULE_COLUMNS : RULE_COLUMNS_PINNED}
            getRowId={getRowId}
            context={context}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            noRowsOverlayComponent={GridNoRowsOverlay}
            noRowsOverlayComponentParams={noRowsParams}
          />
        )}
      </GridCard>
      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{RULES_NOTE}</span>
      </p>
      {confirm.element}
    </>
  )
}
