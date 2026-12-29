'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CalendarClock, FilePlus2, Megaphone, Send } from 'lucide-react'
import { EmptyState, type MenuItemDef } from '@nexus/ui/components'
import { actionsColumn, rowVerbHeld, SelectionLabel, type ColDef, type ICellRendererParams, type RowVerb, type RowVerbs } from '@nexus/ui/grid'
import { Button, Pill, Spinner } from '@nexus/ui/primitives'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { dayAt, quantity, todayIn } from '../../../_shared/buying/model'
import type { Shortage } from '../api'
import { buyLinesOf, fixHeld, MRP_NAMESPACE, shortageAskKey, shortageId, visibleShortages, type PlanActions, type PlanModel } from '../model'
// N33: its own filter bar (`?f2=`).
import { MRP_SHORT_FILTERS } from '@nexus/factory-domain/views/filters/lists/planning'
import { listFilter, rowChoices } from '../../../../list-frame/filters/model'
import { pageTimeZone } from '../../../../lib/i18n/clock'
import { counted } from '@nexus/factory-domain/product/units/words'

/**
 * Short on open work orders (design planning.mrp sec:short-wo; B-W2a-70 on GET /planning/shortages of B-W2a-22): open
 * and planned work orders missing material now, one row per work order and material — the work order and its style,
 * its dates, the material and its readiness word, what is short and by when, the purchase line it waits for — with the
 * fix beside each: Buy (the plan's same one-click Draft PO), Expedite PO-… (the order's page, where Remind chases the
 * supplier), Move the firm order earlier, and Ask to buy (B-W2b-332: the line becomes a request to the buyers, or a buyer
 * drafts its purchase order line in one step; held once asked). Swap to another lot or an approved alternate is a later
 * wave. No money.
 */
export function ShortList({ model, actions, tools, search }: { model: PlanModel; actions?: PlanActions; tools: ReactNode; search?: ReactNode }) {
  const t = useT('buying')
  const w = useT(MRP_NAMESPACE)
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const loaded = model.shortages ?? { status: 'loading' as const }
  const plan = model.plan.status === 'ready' ? model.plan.value : null
  const lines = plan?.lines ?? []
  const q = model.q.trim()
  const term = model.f2 ?? ''
  const today = model.today ?? todayIn(pageTimeZone())
  const every = loaded.status === 'ready' ? loaded.value.rows : null
  const rows = useMemo(() => every && visibleShortages(every, q, term, today), [every, q, term, today])
  const bar = listFilter(MRP_SHORT_FILTERS, {
    term,
    onTerm: (next) => actions?.onShortFilter?.(next),
    words: { state: (value) => w(`short.word.${value}`) },
    own: {
      material: rowChoices(every, (row) => ({ value: row.material.itemId, label: row.material.label })),
      workOrder: rowChoices(every, (row) => ({ value: row.workOrder.id, label: row.workOrder.number })),
      product: rowChoices(every, (row) => ({ value: row.workOrder.style.id, label: `${row.workOrder.style.code} · ${row.workOrder.style.name}` })),
    },
  })
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])
  const picked = (rows ?? []).filter((row) => selected.includes(shortageId(row)))
  const toBuy = buyLinesOf(picked, lines)
  const can = { ...model.can, planFirm: model.canFirm ?? false }

  const WorkOrderCell = ({ data }: ICellRendererParams<Shortage>) =>
    data ? (
      <span className="fw-by-cell">
        <Link className="fw-by-link fw-by-ellipsis" href={`${model.prefix}/production/work-orders/${encodeURIComponent(data.workOrder.id)}`}>
          {data.workOrder.number}
        </Link>
        <span className="fw-by-cell-sub fw-by-ellipsis">
          {data.workOrder.style.code} · {data.workOrder.style.name}
        </span>
      </span>
    ) : null
  const DatesCell = ({ data }: ICellRendererParams<Shortage>) =>
    data ? (
      <span className="fw-by-cell">
        <span>{data.workOrder.startedAt ? w('short.started', { date: formatDate(data.workOrder.startedAt, place) }) : w('short.notStarted')}</span>
        <span className="fw-by-cell-sub">{data.workOrder.dueDate ? w('short.due', { date: formatDate(dayAt(data.workOrder.dueDate), place) }) : w('short.noDue')}</span>
      </span>
    ) : null
  const MaterialCell = ({ data }: ICellRendererParams<Shortage>) =>
    data ? (
      <span className="fw-by-cell">
        <span className="fw-by-ellipsis">{data.material.label}</span>
        <span>
          <Pill tone={data.word === 'NOT_ENOUGH' ? 'danger' : 'warning'}>{w(`short.word.${data.word}`)}</Pill>
        </span>
      </span>
    ) : null
  const ShortCell = ({ data }: ICellRendererParams<Shortage>) =>
    data ? (
      <span className="fw-by-cell">
        <span className="fw-by-num">
          {counted(quantity(data.short, locale), t(`uom.${data.material.uom}`))}
        </span>
        <span className="fw-by-cell-sub">{w('short.neededBy', { date: formatDate(dayAt(data.neededBy), place) })}</span>
      </span>
    ) : null
  const ExpectedCell = ({ data }: ICellRendererParams<Shortage>) =>
    data ? (
      <span className="fw-by-cell">
        {data.expected ? (
          <>
            <span className="fw-by-ellipsis">{data.expected.purchaseOrderNumber}</span>
            <span className="fw-by-cell-sub fw-by-warning">{w('short.arrives', { date: formatDate(dayAt(data.expected.date), place) })}</span>
          </>
        ) : (
          <span className="fw-by-cell-sub">{w('short.nothingOnOrder')}</span>
        )}
      </span>
    ) : null
  /* The fixes of a row, in the order they always stood: Ask to buy, then each fix. The first two are buttons; the rest sit in
     the ⋯, a held one with its reason. */
  const fixesOf = (data: Shortage): RowVerb<Shortage>[] => {
    const verbs: RowVerb<Shortage>[] = []
    if (model.canAsk) {
      const asked = (model.asked ?? []).includes(shortageAskKey({ workOrderId: data.workOrder.id, itemId: data.material.itemId, itemColourId: data.material.itemColourId }))
      verbs.push({
        id: 'ask',
        label: (
          <>
            <Send size={13} aria-hidden /> {w('short.fix.ASK')}
          </>
        ),
        onClick: (row: Shortage) => actions?.onAskToBuy?.(row),
        disabled: () => (asked ? w('short.fix.asked') : null),
        ariaLabel: (row: Shortage) => w('short.fix.askLabel', { material: row.material.label, workOrder: row.workOrder.number }),
      })
    }
    for (const fix of data.fixes) {
      const held = fixHeld(fix, lines, can)
      const order = fix.purchaseOrder
      const requirementId = fix.requirementId
      if (fix.kind === 'EXPEDITE' && order) {
        verbs.push({
          id: `e-${order.lineId}`,
          label: (
            <>
              <Megaphone size={13} aria-hidden /> {w('short.fix.EXPEDITE', { number: order.number })}
            </>
          ),
          href: () => `${model.prefix}/purchasing/orders/${encodeURIComponent(order.id)}`,
          disabled: () => (held ? w(held) : null),
          ...(held ? {} : { ariaLabel: (row: Shortage) => w('short.fix.expediteLabel', { number: order.number, workOrder: row.workOrder.number }) }),
        })
      } else if (fix.kind === 'BUY' && requirementId) {
        const busy = model.drafting.includes(requirementId)
        verbs.push({
          id: `b-${requirementId}`,
          label: (
            <>
              {busy ? <Spinner size={12} /> : <FilePlus2 size={13} aria-hidden />} {w('short.fix.BUY')}
            </>
          ),
          onClick: () => actions?.onDraftOne?.(requirementId),
          disabled: () => (held ? w(held) : busy ? t('held.busy') : null),
          ariaLabel: (row: Shortage) => w('short.fix.buyLabel', { material: row.material.label, workOrder: row.workOrder.number }),
        })
      } else if (fix.kind === 'MOVE_FIRM' && requirementId) {
        verbs.push({
          id: `m-${requirementId}`,
          label: (
            <>
              <CalendarClock size={13} aria-hidden /> {w('short.fix.MOVE_FIRM')}
            </>
          ),
          onClick: () => actions?.onMoveFirm?.(requirementId),
          disabled: () => (held ? w(held) : null),
        })
      }
    }
    return verbs
  }
  const shownFixes = (data: Shortage): RowVerbs<Shortage> => {
    const [first, second] = fixesOf(data)
    return first && second ? [first, second] : first ? [first] : []
  }
  const moreFixes = (data: Shortage): MenuItemDef[] =>
    fixesOf(data)
      .slice(2)
      .map((verb, index) => {
        const held = rowVerbHeld(verb, data)
        return {
          id: verb.id ?? String(index),
          label: verb.label,
          ...(held ? { disabled: true, description: held } : verb.href ? { href: verb.href(data) } : { onSelect: () => verb.onClick?.(data) }),
        }
      })
  const columns: ColDef<Shortage>[] = [
    { colId: 'workOrder', headerName: w('short.col.workOrder'), minWidth: 190, flex: 1.2, cellRenderer: WorkOrderCell },
    { colId: 'dates', headerName: w('short.col.dates'), minWidth: 150, flex: 0.9, cellRenderer: DatesCell },
    { colId: 'material', headerName: w('short.col.material'), minWidth: 190, flex: 1.2, cellRenderer: MaterialCell },
    { colId: 'short', headerName: w('short.col.short'), minWidth: 150, flex: 0.9, cellRenderer: ShortCell },
    { colId: 'expected', headerName: w('short.col.expected'), minWidth: 160, flex: 1, cellRenderer: ExpectedCell },
    actionsColumn<Shortage>({ primary: shownFixes, items: moreFixes, menuLabel: (data: Shortage) => t('plan.rowMenu', { material: data.material.label }) }),
  ]

  let state: ReactNode = undefined
  if (loaded.status === 'error') {
    state = <EmptyState title={w('short.failed')} description={t(loaded.problem)} action={<Button size="sm" onClick={() => actions?.onRetryShortages?.()}>{t('common.retry')}</Button>} />
  } else if (rows && rows.length === 0 && !(term && !q)) {
    state = q ? <EmptyState title={t('plan.empty.noMatch.title')} description={t('plan.empty.noMatch.body')} /> : <EmptyState title={w('short.empty.title')} description={w('short.empty.body')} />
  }

  return (
    <ListFrame<Shortage>
      label={w('short.title')}
      listKey="planning.mrp.short-wo"
      rows={state ? [] : rows}
      rowId={shortageId}
      columns={columns}
      count={rows ? w('short.count', { count: rows.length }) : '—'}
      search={search}
      filter={bar}
      tools={tools}
      selection={{
        selected,
        onChange: setSelected,
        actions: (
          <Button
            size="sm"
            variant="primary"
            aria-label={w('short.bulk.draft', { count: toBuy.length })}
            heldReason={!model.can.poManage ? w('held.noPurchasingRequests') : toBuy.length === 0 ? w('held.noBuyFix') : null}
            onClick={() => actions?.onDraftMany?.(toBuy)}
          >
            <FilePlus2 size={13} aria-hidden /> <SelectionLabel>{w('short.bulk.draft', { count: toBuy.length })}</SelectionLabel>
          </Button>
        ),
      }}
      onOpen={(row) => {
        const buy = row.fixes.find((fix) => fix.requirementId)
        if (buy?.requirementId) actions?.onWhy?.(buy.requirementId)
      }}
      state={state}
      focusRow={model.focusRow}
      keysOpen={model.keysOpen}
    />
  )
}
