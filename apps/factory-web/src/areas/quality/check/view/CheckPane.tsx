'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, CheckCheck, Image as ImageIcon, MoreHorizontal, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { Banner, Menu } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { StoreThumbnail } from '../../../../lib/store-address/StoreThumbnail'
import { ReadState } from '../../_shared/parts'
import type { WaitingRow } from '../api'
import { aheadGroups, aheadOf, allGood, CHECK_NS, customerName, faulted, faultsOf, GROUPS, isAllMarked, labelsToCome, marked, mayGoWithout, NOTE_MAX, pieceName, pointsOf, pressHeld, pressWords, splitOf, stillWaits, type GroupId, type Point } from '../model'
import type { OnAction, QualityCheckModel } from './model'
import { WaitLine } from './Outcome'
import { WithoutLabel } from './WithoutLabel'
import { sized } from '../../../../lib/size'

/** A point in the reader's words: the step's own, or the final check's. */
export function usePointWords(): (point: Pick<Point, 'key' | 'words'>) => string {
  const t = useT(CHECK_NS)
  return (point) => point.words ?? t(`point.${point.key}`)
}

/** The pieces chosen: their picture, what they are, their order and the day it was promised for. */
export function PaneHead({ model, rows, actions }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[]; readonly actions?: ReactNode }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const first = rows[0]!
  const sizes = [...new Set(rows.map((row) => (row.toMeasure ? t('toMeasure') : row.size)))].join(', ')
  const garments = rows.reduce((sum, row) => sum + row.garments, 0)
  const labels = new Set(rows.map((row) => row.label))
  const title = rows.length === 1 && garments === 1 ? pieceName(first, t('toMeasure')) : [t('pieces', { count: garments }), ...(labels.size === 1 && first.label ? [first.label] : []), sizes].join(' · ')
  const oneOrder = new Set(rows.map((row) => row.salesOrderId ?? row.workOrderId)).size === 1
  const sub = oneOrder
    ? [first.orderNumber ?? first.workOrderNumber, customerName(first.customer), first.promised ? t('promised', { date: formatDate(first.promised, { locale }) }) : null]
    : [t('orders', { count: new Set(rows.map((row) => row.salesOrderId ?? row.workOrderId)).size })]
  return (
    <header className="fw-qc-head">
      <StoreThumbnail src={first.picture?.src ?? null} alt="" size="lg" />
      <span className="fw-qc-text">
        <h2>{title}</h2>
        <span className="fw-q-hint">{sub.filter(Boolean).join(' · ')}</span>
      </span>
      {oneOrder && first.salesOrderId && model.can.orders ? (
        <Button size="sm" asChild>
          <Link href={`${model.prefix}/sales/orders/${encodeURIComponent(first.salesOrderId)}?tab=files`}>
            <ImageIcon size={14} aria-hidden /> {t('design')}
          </Link>
        </Button>
      ) : null}
      {actions}
    </header>
  )
}

/**
 * The check of the baskets chosen: three groups with every point named, "All good" for the ones that stand there, "Not good…" for a group,
 * and one press. What the release would wait for stands above them, before anybody signs, with who adds it (or the button to add it); the
 * press then says "Passed". A small fault is passed with a few words, for one basket; then a second person releases that basket and the button says so.
 */
export function CheckPane({ model, rows, onAction }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[]; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const wordsOf = usePointWords()
  const [wide, setWide] = useState(false)
  const baskets = model.baskets.value
  if (model.baskets.problem) return <ReadState problem={model.baskets.problem} loading={false} onRetry={() => onAction({ type: 'retry' })} />
  const points = baskets ? pointsOf(baskets) : []
  const { draft } = model
  const faults = faultsOf(draft)
  const ahead = aheadOf(rows, baskets ?? [])
  const toCome = labelsToCome(baskets ?? [], model.labelReason)
  const held = pressHeld({ rows, baskets, points, draft, toCome })
  // No piece chosen has its label: its points are not shown as something to look at.
  const noLabel = rows.length > 0 && rows.every((row) => toCome.has(row.bundleId))
  const shown = noLabel ? points.filter((point) => point.group !== 'LABELS') : points
  const missing = aheadGroups(rows, ahead)
  const asksLabel = missing.some(({ wait }) => mayGoWithout(wait))
  const words = pressWords(rows, splitOf(rows, draft, new Map([...ahead].map(([bundleId, waits]) => [bundleId, stillWaits(waits, model.labelReason)]))))
  const press = t(words.key, words.params)
  const heldWords = model.busy ? t('held.busy') : held ? t(held.key, held.count === undefined ? undefined : { count: held.count }) : null
  const mayBack = baskets !== null && baskets.every((basket) => basket.can.moveBack)
  const bodyOf = (group: GroupId) => points.filter((point) => point.group === group)

  return (
    <>
      <PaneHead model={model} rows={rows} />
      {baskets === null ? (
        <p className="fw-q-loading" role="status">
          <Spinner size={14} /> {t('reading')}
        </p>
      ) : (
        <>
          {missing.length > 0 ? (
            <Banner tone="warning" title={t('ahead.title')}>
              <ul className="fw-qc-things">
                {missing.map(({ wait, sizes }) => (
                  <WaitLine key={`${wait.code}:${wait.labelWhy?.size ?? ''}:${sizes ?? ''}`} wait={wait} sizes={sizes} prefix={model.prefix} labelAct={model.labelAct} paperAct={model.paperAct} fibresAct={model.fibresAct} may={model.mayLabel} />
                ))}
              </ul>
              {asksLabel ? <WithoutLabel reason={model.labelReason} busy={model.busy} onReason={(reason) => onAction({ type: 'labelReason', reason })} /> : null}
            </Banner>
          ) : null}
          <div className="fw-qc-bar">
            <b>{t('groups', { groups: noLabel ? GROUPS.length - 1 : GROUPS.length, points: shown.length })}</b>
            <span className="fw-q-actions">
              <Button size="sm" variant="link" aria-expanded={wide} onClick={() => setWide((open) => !open)}>
                {wide ? t('showLess') : t('showAll', { count: shown.length })}
              </Button>
              <Button size="sm" aria-pressed={isAllMarked(shown, draft)} heldReason={model.busy ? t('held.busy') : null} onClick={() => onAction({ type: 'draft', draft: allGood(shown, draft) })}>
                <CheckCheck size={14} aria-hidden /> {t('allGood')}
              </Button>
            </span>
          </div>
          <ul className="fw-qc-groups">
            {GROUPS.map((group) => {
              const members = bodyOf(group)
              if (group === 'LABELS' && noLabel)
                return (
                  <li key={group} className="fw-qc-group-card">
                    <span className="fw-qc-group-icon" />
                    <span className="fw-qc-text">
                      <b>{t(`group.${group}`)}</b>
                      <span className="fw-q-hint">{t('group.toCome')}</span>
                    </span>
                  </li>
                )
              const wrong = faults.some((fault) => members.some((point) => point.key === fault.key))
              const done = members.every((point) => draft.marks[point.key] !== undefined)
              return (
                <li key={group} className="fw-qc-group-card" data-state={wrong ? 'wrong' : done ? 'done' : undefined}>
                  <span className="fw-qc-group-icon">{wrong ? <TriangleAlert size={18} aria-hidden /> : done ? <Check size={18} aria-hidden /> : null}</span>
                  <span className="fw-qc-text">
                    <b>{t(`group.${group}`)}</b>
                    {wide ? null : <span className="fw-q-hint">{members.map(wordsOf).join(', ')}</span>}
                    <span className="sr-only">{t(wrong ? 'group.isWrong' : done ? 'group.isDone' : 'group.isOpen')}</span>
                  </span>
                  <Button size="sm" aria-label={t('notGoodFor', { group: t(`group.${group}`) })} heldReason={model.busy ? t('held.busy') : null} onClick={() => onAction({ type: 'notGood', state: { group, bundleId: rows.length === 1 ? rows[0]!.bundleId : null, key: members.length === 1 ? members[0]!.key : null } })}>
                    {t('notGood')}
                  </Button>
                  {wide ? (
                    <ul className="fw-qc-points">
                      {members.map((point) => (
                        <li key={point.key}>
                          <Checkbox label={wordsOf(point)} checked={draft.marks[point.key] === 'GOOD'} disabled={model.busy} onChange={() => onAction({ type: 'draft', draft: marked(draft, point.key, 'GOOD') })} />
                          {point.words === null ? (
                            <FilterChip pressed={draft.marks[point.key] === 'NOT_ON_IT'} aria-label={t('notOnItFor', { point: wordsOf(point) })} onClick={() => onAction({ type: 'draft', draft: marked(draft, point.key, 'NOT_ON_IT') })}>
                              {t('notOnIt')}
                            </FilterChip>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="fw-q-hint">{t('atPacking')}</p>
          {faults.map((fault) => {
            const row = rows.find((member) => member.bundleId === fault.bundleId)
            const point = points.find((member) => member.key === fault.key)
            if (!row || !point) return null
            return (
              <div key={`${fault.bundleId}:${fault.key}`} className="fw-qc-fault">
                <label>
                  <b>{t('faultLine', { piece: rows.length > 1 ? `${basketNameOf(row.code)} · ${sized(row.size)}` : row.size, point: wordsOf(point) })}</b>
                  <Input value={fault.note} maxLength={NOTE_MAX} data-autofocus placeholder={t('faultPlaceholder')} onChange={(event) => onAction({ type: 'draft', draft: faulted(draft, fault.bundleId, fault.key, event.target.value) })} />
                </label>
                <Button size="sm" variant="quiet" aria-label={t('faultAwayFor', { point: wordsOf(point) })} onClick={() => onAction({ type: 'draft', draft: faulted(draft, fault.bundleId, fault.key, null) })}>
                  <X size={14} aria-hidden /> {t('faultAway')}
                </Button>
              </div>
            )
          })}
          {baskets.some((basket) => basket.check?.rights?.statementNeeded) ? (
            <Checkbox label={t('statement')} checked={draft.statement} disabled={model.busy} onChange={() => onAction({ type: 'draft', draft: { ...draft, statement: !draft.statement } })} />
          ) : null}
        </>
      )}
      <div className="fw-qc-foot">
        <Button variant="primary" heldReason={heldWords} onClick={() => onAction({ type: 'press' })}>
          {model.busy ? <Spinner size={14} /> : <Check size={16} aria-hidden />} {press}
        </Button>
        <Button heldReason={model.busy ? t('held.busy') : baskets === null ? t('held.reading') : mayBack ? null : t('held.noBack')} onClick={() => onAction({ type: 'back', state: { bundleIds: rows.map((row) => row.bundleId), word: null, note: '', step: null } })}>
          <RotateCcw size={14} aria-hidden /> {t('sendBack')}
        </Button>
        <PaneMenu model={model} rows={rows} />
      </div>
      <p className="fw-q-hint">{t('signedAs', { name: model.signer })}</p>
    </>
  )
}

/** The basket's own page, its work order, and the longer check (a sample, defects, photos), for who may open them. */
export function PaneMenu({ model, rows }: { readonly model: QualityCheckModel; readonly rows: readonly WaitingRow[] }) {
  const t = useT(CHECK_NS)
  const [first] = rows
  if (!first || rows.length > 1) return null
  const items = [
    ...(model.can.bundles ? [{ id: 'basket', label: t('openBasket'), href: `${model.prefix}/production/bundles/${encodeURIComponent(first.bundleId)}` }] : []),
    ...(model.can.workOrders ? [{ id: 'workOrder', label: t('openWorkOrder', { number: first.workOrderNumber }), href: `${model.prefix}/production/work-orders/${encodeURIComponent(first.workOrderId)}` }] : []),
    ...(model.can.record && model.can.workOrders && first.state === 'TO_CHECK' ? [{ id: 'long', label: t('longCheck'), description: t('longCheckBody'), href: `${model.prefix}/quality/inspections?new=1` }] : []),
  ]
  return items.length === 0 ? null : <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('menuFor', { piece: basketNameOf(first.code) }) }} items={items} />
}
