'use client'

/**
 * ISR v2 ST-6 — the transfer window (board S06b) on the DS DetailModal: the page's ONE window, `?transfer=TR-000128`.
 *
 *   Header   crumb "Transfers · 3 of 7" + ▲▼ (the rows of the list shown) + close; title "TR-000128" + status tag;
 *            "IT-MAIN → IT-RICCIONE · 3 lines · 10 units"
 *   Lines    the step tracker (Draft · Ready · In transit · Received · Closed, "Usually 1 d between our warehouses" when
 *            slow), the open units card, the lines (asked, shipped, received, lost, in transit, progress)
 *   Facts    from, to, reference, note, created, version ("sent with every step") and "What happened"
 *   Footer   secondary left (Cancel transfer · Close short… · Undo the last receipt…), the next step right (Mark ready · Ship · Receive)
 *
 * Every step sends the version it read; a 409 shows the server's sentence and "Load the new numbers" (in `lead`).
 */
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { SummaryTable, Thumbnail, useNarrow } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { SkuTag } from '@/design-system/grid'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { whenWords } from '../../_lib/whenWords'
import type { TransferWindowTab } from './transferParams'
import { NEXT_WORDS, hasReceipt, historyOf, milestones, transferRow, type ApiTransfer } from './transferModel'
import { UnitsBarView } from './transferColumns'
import s from './transfers.module.css'

export interface TransferWindowProps {
  transfer: ApiTransfer | null
  /** The number in the address (shown while it is read, or when it is not found). */
  number: string
  state: 'ok' | 'reading' | 'notFound' | 'failed'
  error?: string | null
  onRetry: () => void
  tab: TransferWindowTab
  onTab: (tab: TransferWindowTab) => void
  /** The rows of the list shown, for ▲▼. */
  ids: readonly string[]
  onGo: (number: string) => void
  onClose: () => void
  /** A refused step's banner (ConflictBanner), drawn under the header. */
  lead?: ReactNode
  /** Why a write cannot run (permission); null = it can. */
  heldReason: string | null
  /** Why Receive cannot run yet (null: it can). */
  receiveHeld?: string | null
  busy: boolean
  onNext: (t: ApiTransfer) => void
  onCancel: (t: ApiTransfer) => void
  /** The last receipt goes back in transit: the dialog asks with the numbers. */
  onUndoReceipt: (t: ApiTransfer) => void
  /** Close short (ST-7); null = held with its reason. */
  onCloseShort: ((t: ApiTransfer) => void) | null
  closeShortHeld?: string | null
  /** Stock › Movements, this transfer's lines only. */
  movementsHref: (transferId: string) => string
  productHref: (sku: string) => string
}

const n = (v: number) => v.toLocaleString('en-GB')

export function TransferWindow(p: TransferWindowProps) {
  const narrow = useNarrow()
  const t = p.transfer
  const row = t ? transferRow(t) : null
  const nav = { ids: p.ids.includes(p.number) ? p.ids : [p.number], current: p.number, onGo: p.onGo, noun: 'transfer', listLabel: p.ids.includes(p.number) ? 'Transfers' : null }

  const title = (
    <span className={s.headerEnd}>
      <span>{p.number}</span>
      {row && <Tag tone={row.statusTone}>{row.statusLabel}</Tag>}
    </span>
  )
  const subtitle = row ? (
    <span className={s.route}>
      {row.from} <ArrowRight size={13} aria-label="to" /> {row.to}
      <span className={s.sub}>· {t!.lines.length} {t!.lines.length === 1 ? 'line' : 'lines'} · {n(row.asked)} units</span>
    </span>
  ) : undefined

  const held = p.busy ? 'Sending…' : p.heldReason
  const footer = t && row ? (
    <div className={s.footerRow}>
      <span className={s.footerSide}>
        {(t.status === 'DRAFT' || t.status === 'READY') && (
          <Button touch={narrow} variant="danger-outline" heldReason={held} onClick={() => p.onCancel(t)}>Cancel transfer</Button>
        )}
        {(t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED') && (
          <Button touch={narrow} heldReason={held ?? (p.onCloseShort ? null : p.closeShortHeld ?? null)} onClick={() => p.onCloseShort?.(t)}>Close short…</Button>
        )}
        {hasReceipt(t) && <Button touch={narrow} heldReason={held} onClick={() => p.onUndoReceipt(t)}>Undo the last receipt…</Button>}
      </span>
      <span className={s.footerSide}>
        {row.next && (
          <Button touch={narrow} variant="primary" heldReason={held ?? (row.next === 'receive' ? p.receiveHeld ?? null : null)} onClick={() => p.onNext(t)}>{NEXT_WORDS[row.next]}</Button>
        )}
      </span>
    </div>
  ) : undefined

  let body: ReactNode = null
  if (t && row && p.tab === 'lines') {
    const steps = milestones(t)
    body = (
      <div className={s.windowBody}>
        <MilestoneTracker
          label={`Steps of ${t.number}`}
          layout={narrow ? 'vertical' : 'horizontal'}
          steps={steps.map((m) => ({ id: m.id, label: m.label, state: m.state, date: m.date, note: m.note, late: m.late ?? null }))}
        />
        {(t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED') && (
          <section className={s.card} aria-label="Units still in transit">
            <div className={s.cardHead}>
              <div>
                <p className={s.cardTitle}>{n(row.inTransit)} {row.inTransit === 1 ? 'unit is' : 'units are'} still in transit</p>
                <p className={s.note}>Receive them when they arrive at {row.to}, or close short: the rest goes back to {row.from} or is booked as lost.</p>
              </div>
            </div>
            <UnitsBarView bar={row.bar} />
            <span className={s.note}><b>{n(row.received)}</b> of {n(row.shipped)} received · <b>{n(row.inTransit)}</b> in transit · {n(row.lost)} lost</span>
          </section>
        )}
        <section className={s.card} aria-label="Lines">
          <p className={s.cardTitle}>Lines <span className={s.sub}>{t.lines.length} {t.lines.length === 1 ? 'line' : 'lines'} · {n(row.asked)} units</span></p>
          <SummaryTable
            label={`Lines of ${t.number}`}
            density="roomy"
            stackOnPhone
            columns={narrow ? ['Product', 'Asked', 'Shipped', 'Received', 'Lost', 'In transit'] : ['Product', 'Asked', 'Shipped', 'Received', 'Lost', 'In transit', 'Progress']}
            align={['left', 'right', 'right', 'right', 'right', 'right', 'left']}
            widths={narrow ? undefined : ['32%', '8%', '8%', '9%', '7%', '9%', undefined]}
            rows={t.lines.map((l) => {
              const sku = l.product?.sku ?? '—'
              const done = l.quantityShipped > 0 && l.inTransit === 0 && l.quantityReceived >= l.quantityShipped
              const product = (
                <span className={s.lineProduct}>
                  <Thumbnail src={l.product?.thumbnailUrl ?? null} alt={sku} />
                  <span className={s.lineText}>
                    {l.product ? <Link href={p.productHref(sku)} scroll={false}>{l.product.title ?? sku}</Link> : <span>Product removed</span>}
                    <span className={s.sku}><SkuTag>{sku}</SkuTag>{l.product?.variant ? ` · ${l.product.variant}` : ''}</span>
                  </span>
                </span>
              )
              const progress = (
                <span className={s.unitsCell}>
                  <UnitsBarView bar={l.quantityShipped > 0
                    ? { received: l.quantityReceived, transit: l.inTransit, lost: l.quantityLost, asked: l.quantityShipped, tone: 'move' }
                    : { received: 0, transit: 0, lost: 0, asked: l.quantity, tone: t.status === 'READY' ? 'ready' : t.status === 'CANCELLED' ? 'cancelled' : 'draft' }}
                  />
                  <span className={s.sub}>
                    {l.quantityShipped > 0
                      ? `${n(l.quantityReceived)} of ${n(l.quantityShipped)} received${done ? ' · done' : l.inTransit ? ` · ${n(l.inTransit)} in transit` : ''}`
                      : t.status === 'READY' ? 'reserved at source' : t.status === 'CANCELLED' ? 'nothing moved' : 'not reserved yet'}
                  </span>
                </span>
              )
              const cells = [product, n(l.quantity), n(l.quantityShipped), n(l.quantityReceived), n(l.quantityLost), <b key="t">{n(l.inTransit)}</b>]
              return { id: l.id, cells: narrow ? cells : [...cells, progress] }
            })}
          />
        </section>
      </div>
    )
  } else if (t && row) {
    body = (
      <div className={s.windowBody}>
        <section className={s.card} aria-label="Facts">
          <p className={s.cardTitle}>Facts</p>
          <dl className={s.facts}>
            <div><dt>From</dt><dd><b>{row.from}</b>{row.fromName ? ` · ${row.fromName}` : ''}</dd></div>
            <div><dt>To</dt><dd><b>{row.to}</b>{row.toName ? ` · ${row.toName}` : ''}</dd></div>
            <div><dt>Reference</dt><dd>{t.reference || '—'}</dd></div>
            <div><dt>Note</dt><dd>{t.notes || '—'}</dd></div>
            <div><dt>Created</dt><dd>{whenWords(t.createdAt)}{t.createdBy ? ` by ${row.by}` : ''}</dd></div>
            <div><dt>Version</dt><dd>{t.version} · sent with every step</dd></div>
          </dl>
        </section>
        <section className={s.card} aria-label="What happened">
          <p className={s.cardTitle}>What happened</p>
          <ul className={s.history}>
            {historyOf(t).map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <span className={s.historyWhen}>{whenWords(h.at)}</span>
                <span>{h.what}</span>
                <span className={s.sub}>{h.who}</span>
              </li>
            ))}
          </ul>
          <Link href={p.movementsHref(t.id)}>The stock movements of {t.number} (Transfer out, Transfer in, Lost in transit) →</Link>
        </section>
      </div>
    )
  }

  return (
    <DetailModal
      open
      onClose={p.onClose}
      title={title}
      subtitle={subtitle}
      lead={p.lead}
      tabs={t ? [{ id: 'lines', label: 'Lines' }, { id: 'history', label: 'Facts & history' }] : undefined}
      activeTab={p.tab}
      onTabChange={(id) => p.onTab(id as TransferWindowTab)}
      tabsLabel="Transfer sections"
      nav={nav}
      loading={p.state === 'reading' && !t}
      error={p.state === 'notFound' ? `There is no transfer ${p.number}. It was never made, or it was made in another business.` : p.state === 'failed' ? (p.error ?? 'The transfer read did not answer.') : undefined}
      onRetry={p.state === 'failed' ? p.onRetry : undefined}
      footer={footer}
      fixedHeight
    >
      {body}
    </DetailModal>
  )
}
