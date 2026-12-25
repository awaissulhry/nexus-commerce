'use client'

/**
 * Replenishment › Suggestions — "Draft POs for n ticked SKUs" (board R03, steps 2 and 3). One dialog, grouped by supplier
 * NAME (`bulkModel.draftGroups`): per supplier its currency, lead time and total; the open-draft guard (a line whose
 * drafts cover the need is left out, one on a draft that holds too little raises it, "raises PO-… 1 → 22"; the server adds
 * new lines to the open draft, so "Make a new PO" is held); quantities that
 * step by the case pack; MOQ raises named with their cost and "Order N anyway"; the container fill (FCL/LCL, CBM, kg,
 * freight, the 90-day top-up); the reason for a changed quantity (overrideNotes). Work orders apart; SKUs with no
 * supplier listed under "Not drafted", not lost.
 *
 * Create sends ONE POST …/bulk-draft-po (one transaction on the server) with ONE Idempotency-Key for the press
 * (`lib/command-key`): the button turns "Creating…" and holds, so a double click makes one set of drafts; a retry after
 * an unknown outcome sends the same key and the server replays its first answer. The result lists each PO with its
 * factory PDF, "E-mail supplier" (the person's own mail app: Nexus sends nothing) and Copy.
 */
import { useMemo, useState } from 'react'
import { Copy, ExternalLink, FileText, Mail, ShoppingCart } from 'lucide-react'
import { Banner, Modal, ProgressBar, SummaryTable, useToast } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { Button, Checkbox, Pill, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'
import { commandConflictMessage, sendCommand, useCommandKey } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import {
  createLabel, draftAnswerFrom, draftGroups, draftRequest, draftTotals, fillWords, groupValueCents, madeWords, mailtoHref, moqRaise, moqRaiseWords,
  openDraftWords, orders, poMail, resultRows, skippedWords, totalsWords, type DraftAnswer, type DraftGroup,
} from './bulkModel'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { PackStepper } from '../_lib/PackStepper'
import { costHidden, euros, rowValueCents, type ContainerFill, type SuggestionRow } from './suggestionsModel'
import { PO_PAGE, poHref } from '../_orders/ordersParams'
import { SUPPLIERS_PAGE } from '../_suppliers/suppliersParams'
import s from './suggestions.module.css'

export interface BulkDraftModalProps {
  rows: readonly SuggestionRow[]
  fills: readonly ContainerFill[]
  /** Why nothing may be created now (no permission, …); null = it may. */
  heldReason: string | null
  /** The SKU window's address (Pick a supplier). */
  windowHref: (sku: string, tab?: string) => string
  onClose: () => void
  /** The drafts were made: the page reads again and clears the ticks. */
  onDone: () => void
  /** A 409 / 422 from the server, in its own words (the page shows the conflict banner). */
  onConflict: (sentence: string) => void
}

const pdfUrl = (id: string) => fileUrl(`/api/fulfillment/purchase-orders/${encodeURIComponent(id)}/factory.pdf`)

export function BulkDraftModal({ rows, fills, heldReason, windowHref, onClose, onDone, onConflict }: BulkDraftModalProps) {
  const [groups, setGroups] = useState<DraftGroup[]>(() => draftGroups(rows, fills))
  const [creating, setCreating] = useState(false)
  const [answer, setAnswer] = useState<DraftAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = useCommandKey()
  const { toast } = useToast()
  const totals = useMemo(() => draftTotals(groups), [groups])

  const edit = (gi: number, fn: (g: DraftGroup) => DraftGroup) => setGroups(gs => gs.map((g, i) => (i === gi ? fn(g) : g)))
  const setLine = (gi: number, li: number, patch: Partial<DraftGroup['lines'][number]>) =>
    edit(gi, g => ({ ...g, lines: g.lines.map((l, j) => (j === li ? { ...l, ...patch } : l)) }))

  const create = async () => {
    if (creating || answer) return
    setCreating(true)
    setError(null)
    try {
      const r = await sendCommand(key, `${getBackendUrl()}/api/fulfillment/replenishment/bulk-draft-po`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draftRequest(groups)),
      })
      if (r.conflict) { setError(commandConflictMessage(r.conflict, 'draft request')); return }
      if (r.response.status === 409) { onConflict((r.body as { error?: string } | null)?.error ?? 'Someone changed these suggestions first. Nothing new was made.'); return }
      const a = r.response.ok ? draftAnswerFrom(r.body) : null
      if (!a) { setError((r.body as { error?: string } | null)?.error ?? `Nexus answered ${r.response.status}. Nothing was made.`); return }
      setAnswer(a)
      onDone()
    } catch {
      setError('Not sure if the drafts were made: Nexus did not answer. Press Create again: the same request never makes a second set of POs.')
    } finally {
      setCreating(false)
    }
  }

  if (answer) {
    const made = resultRows(answer, groups)
    const skipped = skippedWords(answer, rows)
    return (
      <Modal
        open
        size="xl"
        onClose={onClose}
        title={madeWords(answer)}
        subtitle={'The suggestions now show "In PO-…" and stay put until the PO is sent or deleted.'}
        footer={(
          <>
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" asChild><Link href={`${PO_PAGE}?view=to-send`}><ExternalLink size={13} aria-hidden /> Open Purchase orders</Link></Button>
          </>
        )}
      >
        <SummaryTable
          label="What was made"
          density="roomy"
          stackOnPhone
          columns={['Made', 'For', 'Value', 'Next']}
          align={['left', 'left', 'right', 'left']}
          widths={['22%', '30%', '14%', undefined]}
          rows={made.map(m => {
            const mail = m.kind === 'po' && !m.raisedOnly ? poMail(answer, groups, m) : null
            return {
              id: m.id,
              cells: [
                <span key="ref" className={s.cardHead}>
                  {m.kind === 'po'
                    ? <Link href={poHref(m.id)} className="nds-cell-title-link">{m.ref}</Link>
                    : <span>{m.ref}</span>}
                  <Pill tone={m.kind === 'po' ? 'neutral' : 'info'}>{m.kind === 'po' ? 'Draft' : 'Planned'}</Pill>
                </span>,
                <div key="for" className={s.cellStack}><span>{m.forWhom}</span><span className={s.groupMeta}>{m.detail}</span></div>,
                m.valueCents == null ? '—' : euros(m.valueCents),
                m.kind === 'po' ? (
                  <div key="next" className={s.groupActions}>
                    <Button size="sm" asChild><a href={pdfUrl(m.id)} target="_blank" rel="noopener"><FileText size={13} aria-hidden /> Factory PDF</a></Button>
                    {mail && <Button size="sm" asChild><a href={mailtoHref(m.email, mail)}><Mail size={13} aria-hidden /> E-mail supplier</a></Button>}
                    {mail && (
                      <Button size="sm" variant="quiet" className="icon" aria-label={`Copy the e-mail for ${m.ref}`}
                        onClick={() => { void navigator.clipboard?.writeText(`${mail.subject}\n\n${mail.body}`).then(() => toast('E-mail copied.', 'success')) }}>
                        <Copy size={13} aria-hidden />
                      </Button>
                    )}
                  </div>
                ) : <Link key="next" href={`${SUPPLIERS_PAGE}?view=made`} className="nds-cell-title-link">Suppliers › Made in house</Link>,
              ],
            }
          })}
        />
        {skipped.length > 0 && <Banner tone="info" title="Left out by the server">{skipped.join(' · ')}</Banner>}
        <p className={s.groupMeta}>E-mail supplier opens your mail app with the lines; add the Factory PDF there yourself. Nothing is sent by Nexus. Send the PO from Purchase orders.</p>
      </Modal>
    )
  }

  const onlyMade = groups.every(g => g.kind === 'make')
  const held = heldReason ?? (creating ? 'Creating…' : totals.skus === 0 ? 'Tick at least one line' : null)
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      closeHeld={creating ? 'The drafts are being created' : null}
      title={`${onlyMade ? 'Work orders' : 'Draft POs'} for ${rows.length} ticked ${rows.length === 1 ? 'SKU' : 'SKUs'}`}
      subtitle={onlyMade ? 'One work order per SKU.' : 'Grouped by supplier. Drafts only: nothing is sent to a supplier here.'}
      footer={(
        <div className={s.footRow}>
          <span className={s.groupMeta}>{totalsWords(totals)}</span>
          <span className={s.groupActions}>
            <Button onClick={onClose} heldReason={creating ? 'The drafts are being created' : null}>Cancel</Button>
            <Button wrap variant="primary" onClick={() => void create()} heldReason={held} aria-busy={creating || undefined}>
              <ShoppingCart size={13} aria-hidden /> {creating ? 'Creating…' : createLabel(totals)}
            </Button>
          </span>
        </div>
      )}
    >
      {error && <Banner tone="danger" title="Nothing was made">{error}</Banner>}
      <div className={s.groups}>
        {groups.map((g, gi) => <GroupCard key={g.key} g={g} gi={gi} edit={edit} setLine={setLine} windowHref={windowHref} />)}
      </div>
    </Modal>
  )
}

function GroupCard({ g, gi, edit, setLine, windowHref }: {
  g: DraftGroup; gi: number
  edit: (gi: number, fn: (g: DraftGroup) => DraftGroup) => void
  setLine: (gi: number, li: number, patch: Partial<DraftGroup['lines'][number]>) => void
  windowHref: (sku: string, tab?: string) => string
}) {
  if (g.kind === 'none') {
    return (
      <section className={`${s.group} ${s.groupWarn}`} aria-label="Not drafted">
        <div className={s.groupHead}><b>Not drafted · {g.lines.length}</b></div>
        {g.lines.map(l => (
          <div key={l.row.productId} className={s.groupActions}>
            <span>{l.row.sku} has no supplier{rowValueCents(l.row) == null && !costHidden(l.row) ? ' and no cost' : ''}.</span>
            <Link href={windowHref(l.row.sku, 'supplier')} scroll={false} className="nds-cell-title-link">Pick a supplier</Link>
          </div>
        ))}
      </section>
    )
  }
  const changed = g.lines.some(l => l.on && l.qty !== l.ask)
  const meta = g.kind === 'make'
    ? 'one work order per SKU, no supplier'
    : [g.currency !== 'EUR' ? `${g.currency} → EUR${g.fxRate ? ` at ${g.fxRate}` : ' (no rate: value unknown)'}` : 'EUR', g.leadTimeDays != null ? `lead time ${g.leadTimeDays} d` : null].filter(Boolean).join(' · ')
  return (
    <section className={`${s.group}${g.openDraft ? ` ${s.groupWarn}` : ''}`} aria-label={g.name}>
      <div className={s.groupHead}>
        <span><b>{g.name}</b> <span className={s.groupMeta}>{meta}</span></span>
        <b>{g.skipped ? 'Skipped' : euros(groupValueCents(g))}</b>
      </div>
      {g.openDraft && (
        <>
          <Banner tone="warning" title={`Draft ${g.openDraft.poNumber} for ${g.name} is already open.`}>
            {openDraftWords(g)}
          </Banner>
          <div className={s.groupActions}>
            <Button size="sm" asChild><Link href={poHref(g.openDraft.purchaseOrderId)}><ExternalLink size={13} aria-hidden /> Open {g.openDraft.poNumber}</Link></Button>
            <Button size="sm" heldReason="Coming later: the server adds new lines to the open draft; a second PO for the same supplier needs new backend.">Make a new PO</Button>
            <Button size="sm" active={g.skipped} aria-pressed={g.skipped} onClick={() => edit(gi, x => ({ ...x, skipped: !x.skipped }))}>Skip this supplier</Button>
          </div>
        </>
      )}
      <SummaryTable
        label={`Lines for ${g.name}`}
        density="roomy"
        stackOnPhone
        columns={['Include', 'SKU', 'Units', 'MOQ', 'Case pack', 'Value']}
        align={['left', 'left', 'left', 'right', 'right', 'right']}
        widths={['64px', undefined, '150px', '96px', '88px', '96px']}
        rows={g.lines.map((l, li) => {
          const raise = moqRaise(l.row)
          const off = !!l.leftOut || g.skipped
          const dim = off || !l.on
          const value = rowValueCents(l.row, l.qty)
          const cls = dim ? s.lineOff : undefined
          return {
            id: l.row.productId,
            cells: [
              <Checkbox key="on" aria-label={`Include ${l.row.sku}`} checked={l.on && !l.leftOut} disabled={off} onChange={e => setLine(gi, li, { on: e.currentTarget.checked })} />,
              <div key="sku" className={`${s.cellStack}${cls ? ` ${cls}` : ''}`}>
                <IdentityCell image={l.row.thumbnailUrl ?? l.row.parentThumbnailUrl ?? null} title={<span title={l.row.name}>{l.row.name}</span>} sub={<span className={s.wholeSku}>{l.row.sku}</span>} />
                {l.leftOut && <span className={s.groupMeta}>{l.leftOut}</span>}
                {l.raise && (
                  <span className={s.groupMeta}>
                    {orders(l) ? `raises ${l.raise.poNumber} ${l.raise.from} → ${l.qty}` : `${l.raise.poNumber} keeps ${l.raise.from}: a raise never lowers a draft`}
                  </span>
                )}
                {raise && !l.leftOut && (
                  <span className={s.groupMeta}>
                    {moqRaiseWords(raise)}{' '}
                    <Button size="xs" variant="link" heldReason={off ? 'Left out' : null} onClick={() => setLine(gi, li, { qty: raise.from })}>Order {raise.from} anyway</Button>
                  </span>
                )}
              </div>,
              <PackStepper key="qty" size="sm" row={l.row} value={l.qty} muted={off}
                onChange={qty => setLine(gi, li, { qty })}
                decrementLabel={`Fewer ${l.row.sku}`} incrementLabel={`More ${l.row.sku}`} />,
              <span key="moq" className={cls}>{l.row.moq ? `MOQ ${l.row.moq}${l.qty >= l.row.moq ? ' ✓' : ' · below'}` : '—'}</span>,
              <span key="case" className={cls}>{l.row.casePack && l.row.casePack > 1 ? `case ${l.row.casePack}` : '—'}</span>,
              <span key="value" className={cls}>{dim ? '—' : costHidden(l.row) ? <Hidden /> : value == null ? 'no cost' : euros(value)}</span>,
            ],
          }
        })}
      />
      {g.fill && <FillLine fill={g.fill} />}
      {g.kind === 'supplier' && (changed || g.note) && (
        <Textarea aria-label={`Why you changed a quantity for ${g.name}`} placeholder="Why you changed a quantity (kept on the PO for the audit)"
          rows={2} value={g.note} onChange={e => { const v = e.currentTarget.value; edit(gi, x => ({ ...x, note: v })) }} />
      )}
    </section>
  )
}

function FillLine({ fill }: { fill: ContainerFill }) {
  const pct = fill.fillPercentByCbm ?? fill.fillPercentByWeight ?? null
  return (
    <div className={s.cellStack}>
      {pct != null && <ProgressBar ariaLabel={`Container fill ${Math.round(pct)} %`} value={Math.min(100, Math.max(0, pct))} />}
      <span className={s.groupMeta}>{fillWords(fill)}</span>
    </div>
  )
}
