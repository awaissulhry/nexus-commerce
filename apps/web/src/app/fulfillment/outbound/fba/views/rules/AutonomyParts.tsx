'use client'

/**
 * FBA v3 FW-21 — the Rules view's top half (board F32):
 *   Ladder       Off · Watch · Propose · Auto within limits as four step cards (DS SelectableCardGroup, one Tab stop,
 *                arrows move). The steps are `useLevelControl`'s (the header pill's own state): a held step says why,
 *                raising asks once (Auto in the F33 "Turn on Auto" dialog).
 *   LimitsCard   "Limits Auto keeps · all must hold": the € this month meter and one row per limit, the server's words
 *                where a figure is not known yet.
 *   DoNeverCard  "What Auto will do · never do".
 */
import { Check, X } from 'lucide-react'

import { Card } from '@/design-system/components'
import { SelectableCardGroup } from '@/design-system/components/SelectableCard'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Skeleton } from '@/design-system/primitives'
import { euros } from '@nexus/shared/fba-limits'

import type { LevelStep } from '../today/useLevelControl'
import { DO_NEVER, monthWordsOf, type LimitRow, type LimitsRead } from './limitsModel'
import s from './rules.module.css'

const MEANING: Record<string, string> = {
  OFF: 'No run. Nothing is read or made.',
  WATCH: 'Runs and writes "would send" in the run log. Nothing to decide.',
  PROPOSE: 'Makes cards; a person approves each one into a draft, then sends.',
  AUTO: 'Plans, packs, picks placement and carrier, books and prints, only when every limit holds.',
}

export function Ladder({ steps, heldReason }: { steps: readonly LevelStep[] | undefined; heldReason: string | null }) {
  if (!steps || steps.length === 0) return <Skeleton height={72} />
  const current = steps.find((st) => st.current)?.level ?? null
  return (
    <SelectableCardGroup
      label="Automation level"
      mode="single"
      value={current}
      minCardWidth="13rem"
      onChange={(id) => { const st = steps.find((x) => x.level === id); if (st && !st.current && !st.heldReason && !heldReason) st.pick() }}
      options={steps.map((st, i) => ({
        id: st.level,
        title: `Step ${i + 1}`,
        ariaLabel: `Step ${i + 1}, ${st.words}${st.current ? ', the level now' : ''}`,
        held: st.current ? null : heldReason ?? st.heldReason,
        children: <><b className={s.stepName}>{st.words}</b><span className={s.stepText}>{MEANING[st.level]}</span></>,
      }))}
    />
  )
}

export function LimitsCard({ limits, rows, error, loading, now, onEdit, editHeld, onRetry }: {
  limits: LimitsRead | null
  rows: LimitRow[]
  error: string | null
  loading: boolean
  now: number
  onEdit: () => void
  editHeld: string | null
  onRetry: () => void
}) {
  return (
    <Card
      header="Limits Auto keeps · all must hold"
      headerAction={<Button size="sm" variant="link" inline heldReason={editHeld} onClick={onEdit}>Edit limits</Button>}
    >
      <div className={s.stack} data-fba-limits-card>
        {error && <p className={s.warn}>Could not read the limits: {error} <Button size="sm" variant="link" inline onClick={onRetry}>Try again</Button></p>}
        {!limits && !error && (loading ? <Skeleton height={160} /> : null)}
        {limits && (
          <>
            <StageBar
              variant="meter"
              label="€ this month"
              title="€ this month"
              max={Math.max(limits.limits.monthEurCents, limits.month.usedCents, 1)}
              segments={[{ id: 'used', label: 'used', value: limits.month.usedCents, tone: 'cat-1' }]}
              wordsText={`${euros(limits.month.usedCents)} ${monthWordsOf(limits, now)}`}
              words={<><b>{euros(limits.month.usedCents)}</b> {monthWordsOf(limits, now)}</>}
            />
            <div className={s.limitTable} role="table" aria-label="Limits Auto keeps">
              {rows.map((r) => (
                <div key={r.id} className={s.limitRow} role="row">
                  <span role="rowheader">{r.label}</span>
                  <b role="cell">{r.value}</b>
                  <span role="cell" className={s.muted}>{r.note}</span>
                </div>
              ))}
            </div>
            <p className={s.sub}>A send outside any limit becomes an exception card for a person. A rule may set lower limits, never higher.</p>
          </>
        )}
      </div>
    </Card>
  )
}

export function DoNeverCard() {
  return (
    <Card header={DO_NEVER.title}>
      <div className={s.doNever}>
        <div>
          <span className={s.doHead}><Check size={14} aria-hidden /> {DO_NEVER.doTitle}</span>
          <ul className={s.doList}>{DO_NEVER.does.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
        <div>
          <span className={s.doHead}><X size={14} aria-hidden /> {DO_NEVER.neverTitle}</span>
          <ul className={s.doList}>{DO_NEVER.never.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      </div>
    </Card>
  )
}
