'use client'

/**
 * Bulk operations › Automation › Runs (AUTO-1, board Automation-rules, Runs tab) — every rule's runs, newest first
 * (`GET /api/bulk-automation-rules/executions`, 50 a page, "Show more").
 *   filters  result chips All · Done · Failed · Dry run · No match, and "Rule: <name>" when opened from a rule (✕ clears)
 *   grid     When · Rule · Result · What happened (a change waiting for approval links to that tab) · Took
 *   empty    "No runs match" · pick another result, or show every rule
 */
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { Info, X } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { GridCard, GridNoRowsOverlay, GridToolbar, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, FilterChip, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { dayAndTime } from '../history/historyModel'
import { useRuleRuns } from './automationApi'
import { RUNS_NOTE_LEAD, RUN_CHIPS, runResult, tookWords, type RunChip, type RunRow } from './automationModel'
import s from './automation.module.css'

interface RunHandlers { openApprovals(): void }
interface RunContext { readonly current: RunHandlers }
type Cell = ICellRendererParams<RunRow> & { context?: RunContext }

const WhenCell = memo(function WhenCell({ data }: Cell) {
  if (!data) return null
  const w = dayAndTime(data.startedAt)
  return <span className={s.nums}>{`${w.day} ${w.time}`}</span>
})

const ResultCell = memo(function ResultCell({ data }: Cell) {
  if (!data) return null
  const r = runResult(data)
  return <Pill tone={r.tone}>{r.words}</Pill>
})

const WhatCell = memo(function WhatCell({ data, context }: Cell) {
  if (!data) return null
  const r = runResult(data)
  if (r.waiting && context) return <Button variant="link" size="sm" inline onClick={() => context.current.openApprovals()}>{r.text}</Button>
  return <span className={s.text} title={r.text}>{r.text}</span>
})

const COLUMNS: ColDef<RunRow>[] = [
  { colId: 'when', headerName: 'When', width: 150, cellRenderer: WhenCell, sortable: false },
  { colId: 'rule', headerName: 'Rule', field: 'ruleName', width: 260, cellClass: 'nds-ellipsis', sortable: false },
  { colId: 'result', headerName: 'Result', width: 180, cellRenderer: ResultCell, sortable: false },
  { colId: 'what', headerName: 'What happened', flex: 1, minWidth: 220, cellRenderer: WhatCell, sortable: false },
  { colId: 'took', headerName: 'Took', width: 90, type: 'rightAligned', valueGetter: (p) => tookWords(p.data?.durationMs), sortable: false },
]

export interface RunsPanelProps {
  ruleId: string | null
  /** The filtered rule's name, when it is known. */
  ruleName: string | null
  onClearRule: () => void
  onOpenApprovals: () => void
}

export default function RunsPanel({ ruleId, ruleName, onClearRule, onOpenApprovals }: RunsPanelProps) {
  const [chip, setChip] = useState<RunChip>('all')
  const runs = useRuleRuns(chip, ruleId)
  const handlers = useRef<RunHandlers>({ openApprovals: onOpenApprovals })
  handlers.current = { openApprovals: onOpenApprovals }
  const context = useMemo<RunContext>(() => ({ get current() { return handlers.current } }), [])
  const getRowId = useCallback((p: { data: RunRow }) => p.data.id, [])
  const noRowsParams = useMemo(() => ({
    title: 'No runs match',
    message: 'Pick another result, or show every rule.',
    action: { label: 'Show every run', onClick: () => { setChip('all'); onClearRule() } },
  }), [onClearRule])

  const rows = runs.rows
  return (
    <>
      {runs.error && (
        <Banner tone="danger" title={rows ? 'The runs could not be read again. They show what was read last.' : 'The runs could not be read.'} action={<Button size="sm" onClick={() => void runs.refresh()} heldReason={runs.loading ? 'Reading the list…' : undefined}>Try again</Button>}>
          {runs.error}
        </Banner>
      )}
      {!(runs.error && !rows) && (
        <GridCard
          toolbar={(
            <GridToolbar count={rows ? <><b>{rows.length.toLocaleString('en-GB')}{runs.hasMore ? '+' : ''}</b> {rows.length === 1 ? 'run' : 'runs'}</> : '—'} wrap>
              {RUN_CHIPS.map((c) => (
                <FilterChip key={c.key} pressed={chip === c.key} onClick={() => setChip(c.key)}>{c.label}</FilterChip>
              ))}
              {ruleId && (
                <FilterChip pressed onClick={onClearRule} aria-label={`Show every rule, not only ${ruleName ?? 'this rule'}`}>
                  Rule: {ruleName ?? 'a deleted rule'} <X size={12} aria-hidden />
                </FilterChip>
              )}
              <span className={s.toolbarEnd}>Newest first</span>
            </GridToolbar>
          )}
          footer={rows && rows.length > 0 ? (
            <div className={s.pager}>
              <span>{runs.hasMore ? `The newest ${rows.length.toLocaleString('en-GB')} runs` : `All ${rows.length.toLocaleString('en-GB')} runs`}</span>
              {runs.hasMore && <Button size="sm" onClick={() => void runs.loadMore()} heldReason={runs.loading ? 'Reading the list…' : undefined}>Show more</Button>}
            </div>
          ) : undefined}
        >
          {!rows ? (
            <div className={s.pad}><Skeleton height={240} /></div>
          ) : (
            <NexusGrid<RunRow>
              domLayout="autoHeight"
              rowData={rows}
              columnDefs={COLUMNS}
              getRowId={getRowId}
              context={context}
              noRowsOverlayComponent={GridNoRowsOverlay}
              noRowsOverlayComponentParams={noRowsParams}
            />
          )}
        </GridCard>
      )}
      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{RUNS_NOTE_LEAD} <Button asChild variant="link" size="sm" inline><Link href="/bulk-operations/history">History › Runs</Link></Button> too.</span>
      </p>
    </>
  )
}
