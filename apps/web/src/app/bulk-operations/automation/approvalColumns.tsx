'use client'

/**
 * Bulk operations › Automation › Waiting for approval (AUTO-1, board Automation-approvals) — the grid's columns:
 *   ☐ · Rule (+ what started it) · What it will change (pill + kind) · Products · Now → New (first product + "N products")
 *   · Queued (+ when it expires, warning colour when soon) · Review
 * Products and Now → New are the preview made when the change was queued; Review reads it again now.
 */
import { memo } from 'react'
import { ChangeValue, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import { dayAndTime } from '../history/historyModel'
import {
  approvalCause, approvalChanges, approvalFirstChange, approvalProducts, approvalWhat, changesPill, expiresWords, type ApprovalRow,
} from './automationModel'
import s from './automation.module.css'

export interface ApprovalCellHandlers { review(row: ApprovalRow): void; now: number }
export interface ApprovalCellContext { readonly current: ApprovalCellHandlers }
type Cell = ICellRendererParams<ApprovalRow> & { context?: ApprovalCellContext }

const RuleCell = memo(function RuleCell({ data }: Cell) {
  if (!data) return null
  const cause = approvalCause(data)
  return (
    <span className={s.stack}>
      <span className={s.name} title={data.ruleName}>{data.ruleName}</span>
      <span className={s.sub} title={cause}>{cause}</span>
    </span>
  )
})

const WhatCell = memo(function WhatCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.stackStart}>
      <Pill tone="warning">{changesPill(approvalChanges(data))}</Pill>
      <span className={s.sub}>{approvalWhat(data)}</span>
    </span>
  )
})

const NowNewCell = memo(function NowNewCell({ data }: Cell) {
  if (!data) return null
  const first = approvalFirstChange(data)
  if (!first) return <span className={s.sub}>Open Review to see it</span>
  const n = approvalProducts(data)
  return (
    <span className={s.stack}>
      <ChangeValue compact hideLabels changes={[{ label: 'Value', from: first.from, to: first.to }]} />
      {n != null && n > 1 && <span className={s.sub}>first of {n.toLocaleString('en-GB')} products</span>}
    </span>
  )
})

const QueuedCell = memo(function QueuedCell({ data, context }: Cell) {
  if (!data) return null
  const q = dayAndTime(data.createdAt)
  const e = expiresWords(data.expiresAt, context?.current.now)
  return (
    <span className={s.stack}>
      <span className={s.nums}>{`${q.day} ${q.time}`}</span>
      <span className={e.soon ? s.soon : s.sub}>{e.words}</span>
    </span>
  )
})

const ReviewCell = memo(function ReviewCell({ data, context }: Cell) {
  if (!data || !context) return null
  const q = dayAndTime(data.createdAt)
  return <Button size="sm" onClick={() => context.current.review(data)} aria-label={`Review ${data.ruleName}, ${q.day} ${q.time}`}>Review</Button>
})

export const APPROVAL_COLUMNS: ColDef<ApprovalRow>[] = [
  { colId: 'rule', headerName: 'Rule', flex: 1, minWidth: 220, cellRenderer: RuleCell, valueGetter: (p) => p.data?.ruleName ?? '', sortable: true },
  { colId: 'what', headerName: 'What it will change', width: 220, cellRenderer: WhatCell, sortable: false },
  { colId: 'products', headerName: 'Products', width: 96, type: 'rightAligned', valueGetter: (p) => (p.data ? approvalProducts(p.data) ?? '—' : ''), sortable: true, suppressHeaderMenuButton: true },
  { colId: 'nownew', headerName: 'Now → New', width: 200, cellRenderer: NowNewCell, sortable: false },
  { colId: 'queued', headerName: 'Queued', width: 150, cellRenderer: QueuedCell, valueGetter: (p) => p.data?.createdAt ?? '', sort: 'desc', sortable: true },
  { colId: 'review', headerName: '', headerTooltip: 'Actions', width: 96, cellRenderer: ReviewCell, sortable: false, resizable: false },
]
