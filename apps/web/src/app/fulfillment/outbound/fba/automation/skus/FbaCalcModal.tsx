'use client'

/**
 * Outbound › FBA automation › SKU settings — the calculator (board F04FbaCalculator, Today half): "How many to send"
 * for one SKU, every number from the live read, step by step. A DetailModal opened by the address (`?calc=<sku>`), so
 * Back and Esc close it and a copied address opens it; ▲ / ▼ (K / J) walk the SKUs in the grid's order.
 *
 *   header   How many to send · <product title> (wraps on a phone) · <sku> · to Amazon <market> · FBA        ▲ n of N ▼ · Close
 *   body     when it was read · the 12 steps (Trigger held: no rule yet) │ Amazon says · Ours · From available ·
 *            Case only vs Case + loose (the shared packing, Choose marks one)
 *   footer   Open in Replenishment R08 · Close · Change rule (held) · Use … (held)
 *
 * An unknown SKU says so in the dialog. Nothing here writes.
 */
import { useState } from 'react'
import { ExternalLink, Pencil } from 'lucide-react'

import { Card, MetricStrip } from '@/design-system/components'
import { DetailModal, type DetailModalProps, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { HELD, PAGE_COPY, REPLENISHMENT_HREF, calcTitle, useLabel, type CalcSide, type CalcView } from './fbaSkusModel'
import s from './fbaSkus.module.css'

export interface FbaCalcModalProps {
  open: boolean
  /** The SKU asked for (the address). */
  sku: string | null
  view: CalcView | null
  loading: boolean
  /** The read failed, or the SKU is not in it: one sentence. */
  error: string | null
  onRetry?: () => void
  nav?: DetailNav
  onClose: () => void
  /** Where the focus goes when it closes: the row's Explain button. */
  returnFocusTo?: DetailModalProps['returnFocusTo']
}

export function FbaCalcModal({ open, sku, view, loading, error, onRetry, nav, onClose, returnFocusTo }: FbaCalcModalProps) {
  // Which packing the person looks at; the business's own until they choose. Kept per SKU shown.
  const [chosen, setChosen] = useState<{ sku: string; mode: CalcSide['mode'] } | null>(null)
  const current = view?.sides.find((side) => (chosen?.sku === view.sku ? side.mode === chosen.mode : side.current)) ?? null
  return (
    <DetailModal
      open={open}
      onClose={onClose}
      // The DS detail header cuts its title to one line on a phone; this span wraps it, so the product stays readable.
      title={<span className={s.titleWrap}>{calcTitle(view?.title ?? null)}</span>}
      subtitle={<span><span className="nds-cell-sku">{view?.sku ?? sku}</span>{view ? ` · to Amazon ${view.market}` : ''}</span>}
      meta={<Tag tone="neutral">FBA</Tag>}
      nav={nav}
      loading={loading}
      error={error ?? undefined}
      onRetry={onRetry}
      returnFocusTo={returnFocusTo}
      footer={(
        <>
          <Button className={s.footBtn} asChild><Link href={REPLENISHMENT_HREF}><ExternalLink size={14} aria-hidden /> {PAGE_COPY.replenishment}</Link></Button>
          <Button className={s.footBtn} onClick={onClose}>{PAGE_COPY.close}</Button>
          {view && <Button className={s.footBtn} heldReason={HELD.changeRule}><Pencil size={14} aria-hidden /> {PAGE_COPY.changeRule}</Button>}
          {view && <Button className={s.footBtn} variant="primary" heldReason={HELD.use}>{useLabel(current)}</Button>}
        </>
      )}
    >
      {view && <CalcBody view={view} current={current} onChoose={(mode) => setChosen({ sku: view.sku, mode })} />}
    </DetailModal>
  )
}

/** The body: the steps on the left, the numbers and the packing on the right (one column on a phone). */
export function CalcBody({ view, current, onChoose }: { view: CalcView; current: CalcSide | null; onChoose?: (mode: CalcSide['mode']) => void }) {
  return (
    <div className={s.calc}>
      <p className={s.when}><b>{view.when}</b> <span className={s.muted}>{view.nowLine}</span></p>
      <div className={s.calcCols}>
        <ol className={s.steps} aria-label="How the number is worked out">
          {view.steps.map((step) => (
            <li key={step.n} className={s.step}>
              <span className={s.stepN} aria-hidden>{step.n}</span>
              <span className={s.stepLabel}>
                {step.label}
                {step.source && <span className={s.stepSource}>{step.source}</span>}
              </span>
              <span className={s.stepEq}>{step.equation}{step.later && <> <Tag tone="neutral">Coming later</Tag></>}</span>
              <span className={s.stepRes}>{step.result}</span>
            </li>
          ))}
        </ol>
        <div className={s.side}>
          <MetricStrip
            minTileWidth={100}
            metrics={[
              { label: `Amazon says (${view.market})`, value: view.amazonSays, hint: 'Restock report, advice' },
              { label: 'Ours', value: view.ours, hint: view.oursHint },
              { label: `${view.fromCode} available`, value: view.fromAvailable, hint: 'a draft holds nothing' },
            ]}
          />
          <h3 className={s.sideHead}>How to pack</h3>
          {view.skipped && <p className={s.muted}>Skipped: {view.skipped}</p>}
          {view.sides.map((side) => {
            const on = current?.mode === side.mode
            return (
              <Card
                key={side.mode}
                header={side.title}
                className={on ? s.sideOn : undefined}
                headerAction={<Button size="sm" aria-pressed={on} onClick={() => onChoose?.(side.mode)}>{PAGE_COPY.choose}</Button>}
              >
                <div className={s.sideBody}>
                  <span className={s.big}>{side.units}</span>
                  <span>{side.equation}</span>
                  {side.after && <span className={s.muted}>{side.after}</span>}
                </div>
              </Card>
            )
          })}
          <p className={s.muted}>Several case sizes per SKU, and choosing the packing per SKU: Coming later.</p>
        </div>
      </div>
    </div>
  )
}
