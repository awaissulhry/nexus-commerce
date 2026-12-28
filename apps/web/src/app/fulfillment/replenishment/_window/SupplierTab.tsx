'use client'

/**
 * ISR v2 RE-3 — Supplier (board R06 top): who can supply it (GET products/:id/supplier-comparison: landed € a unit with
 * the supplier's own price after it, lead time ± σ, MOQ, case), Make preferred (POST …/preferred-supplier) and Clear: no
 * supplier at all, after one question (the reorder settings' own save, as "No supplier" in Rules › Reorder settings; if
 * somebody saved these settings meanwhile, nothing is changed). Substitutions: when out of stock, buyers take … —
 * add (POST substitutions), edit the share (PATCH), remove (DELETE). The supplier link lands on the Suppliers list (no
 * supplier detail route on main).
 */
import { useState } from 'react'
import { ExternalLink, Plus, Trash2 } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, Tag } from '@/design-system/primitives'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { ReadError } from '../../_ui/ReadError'
import { answerWords } from '../../_lib/readErrorWords'
import { foreignWords, leadWords, noEuroWhy, perDay, shareFraction, unitEuros, type WindowRow } from './skuWindowModel'
import { sendJson, type WindowRead } from './useWindowRead'
import { clearSupplier } from './clearSupplier'
import type { ComparisonBody, DetailBody, DetailSubstitution } from './windowTypes'
import { SUPPLIERS_PAGE } from '../_suppliers/suppliersParams'
import styles from './skuWindow.module.css'

export interface SupplierTabProps {
  row: WindowRow
  detail: DetailBody | null
  narrow: boolean
  productId: string
  comparison: WindowRead<ComparisonBody>
  /** A preferred supplier or a substitution changed: read again. */
  onChanged: () => void
}

const R = '/api/fulfillment/replenishment'

export function SupplierTab({ row, detail, narrow, productId, comparison, onChanged }: SupplierTabProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [clearing, setClearing] = useState<{ id: string; name: string } | null>(null)
  const candidates = comparison.data?.candidates ?? []
  const rec = detail?.recommendation ?? null

  const makePreferred = async (supplierId: string) => {
    setBusy(supplierId); setError(null)
    const r = await sendJson('POST', `${R}/products/${encodeURIComponent(productId)}/preferred-supplier`, { supplierId })
    setBusy(null)
    if (r.status != null && r.status >= 200 && r.status < 300) onChanged()
    else setError(`${r.status == null ? 'Nexus did not answer.' : answerWords(r.status, r.body)} Nothing was changed.`)
  }

  const clearPreferred = async (supplier: { id: string; name: string }) => {
    setClearing(null); setBusy(supplier.id); setError(null)
    const words = await clearSupplier(productId, supplier)
    setBusy(null)
    if (words) setError(words)
    else onChanged()
  }

  return (
    <div className={styles.stack}>
      {clearing && (
        <Modal open size="sm" onClose={() => setClearing(null)} title={`No supplier for ${row.sku}?`}
          footer={<><Button onClick={() => setClearing(null)}>Keep {clearing.name}</Button><Button variant="primary" onClick={() => void clearPreferred(clearing)}>Clear</Button></>}>
          <p className={styles.note}>From tonight on Nexus makes no order for this SKU by itself, and Suggestions asks you to set a supplier first. The lead time, the minimum and the case of {clearing.name} no longer count in the suggestion. Orders that exist stay as they are.</p>
        </Modal>
      )}
      {error && <Banner tone="danger" title="Not changed" onDismiss={() => setError(null)}>{error}</Banner>}
      <section className={styles.sec} aria-labelledby="sw-sup">
        <h3 className={styles.h3} id="sw-sup">Who can supply it{comparison.data ? ` · ${candidates.length}` : ''}</h3>
        {comparison.error && !comparison.data ? (
          <ReadError thing="the suppliers" error={comparison.error} shown={false} onRetry={comparison.reload} reading={comparison.reading} />
        ) : comparison.reading && !comparison.data ? <p className={styles.note}>Reading the suppliers…</p>
          : candidates.length === 0 ? <p className={styles.note}>No supplier has this SKU. Add it to a supplier in Suppliers.</p> : (
            <SummaryTable label="Who can supply it" density="roomy" stackOnPhone
              columns={['Supplier', 'Landed a unit', 'Lead time', 'MOQ', 'Case', 'On time', 'Action']}
              align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']}
              widths={['30%', '13%', '11%', '8%', '8%', '9%']}
              rows={candidates.map((c) => {
                // The suggestion's own landed cost for the preferred supplier; the candidate's price for the others.
                const preferredLanded = c.isCurrentlyPreferred ? rec?.landedCostPerUnitCents ?? row.landedCostPerUnitCents ?? null : null
                const euro = preferredLanded ?? c.unitCostCentsEur
                const foreign = c.isCurrentlyPreferred && rec?.unitCostCents != null ? foreignWords(rec.unitCostCents, rec.unitCostCurrency ?? c.currencyCode) : ''
                const sub = c.isCurrentlyPreferred ? 'in use' : (c.notes ?? []).slice(0, 2).join(', ')
                return { id: c.supplierId, cells: [
                  <>
                    <span className={styles.row}><span className={styles.strong}>{c.supplierName}</span>{c.isCurrentlyPreferred && <Tag tone="success">Preferred</Tag>}</span>
                    {sub && <span className="nds-summary-sub">{sub}</span>}
                  </>,
                  <>
                    {isHidden(c.unitCostCentsEur) ? <Hidden /> : euro == null
                      ? <span className={styles.strong} title={noEuroWhy(rec?.unitCostCurrency ?? c.currencyCode)}>—</span>
                      : <span className={styles.strong}>{unitEuros(euro)}</span>}
                    {foreign && <span className="nds-summary-sub">{foreign}</span>}
                    {euro == null && !isHidden(c.unitCostCentsEur) && <span className="nds-summary-sub">{noEuroWhy(rec?.unitCostCurrency ?? c.currencyCode).replace('No € cost: ', '')}</span>}
                  </>,
                  leadWords(c),
                  c.moq,
                  c.casePack ?? '—',
                  <span key="t" title="Not shown here yet">—</span>,
                  c.isCurrentlyPreferred
                    ? <Button size="sm" touch={narrow} aria-label={`Clear ${c.supplierName}: no preferred supplier`} heldReason={busy ? 'Working…' : null} onClick={() => setClearing({ id: c.supplierId, name: c.supplierName })}>Clear</Button>
                    : <Button size="sm" touch={narrow} heldReason={busy ? 'Working…' : null} onClick={() => void makePreferred(c.supplierId)}>Make preferred</Button>,
                ] }
              })} />
          )}
        <div className={styles.row}>
          <Button size="sm" variant="link" asChild><Link href={`${SUPPLIERS_PAGE}?view=all`}><ExternalLink size={14} aria-hidden /> Open Suppliers</Link></Button>
          <span className={styles.small}>Making it preferred changes the next suggestion and every new PO.</span>
        </div>
      </section>

      <Substitutions productId={productId} sku={row.sku} subs={detail?.substitutions ?? []} delta={rec?.substitutionAdjustedDelta} narrow={narrow} onChanged={onChanged} />
    </div>
  )
}

function Substitutions({ productId, sku, subs, delta, narrow, onChanged }: {
  productId: string; sku: string; subs: DetailSubstitution[]; delta: number | string | null | undefined; narrow: boolean; onChanged: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newSku, setNewSku] = useState('')
  const [newShare, setNewShare] = useState('30')
  const [shares, setShares] = useState<Record<string, string>>({})

  const run = async (step: () => Promise<{ status: number | null; body: unknown }>, after?: () => void) => {
    setBusy(true); setError(null)
    const r = await step()
    setBusy(false)
    if (r.status != null && r.status >= 200 && r.status < 300) { after?.(); onChanged() }
    else setError(`${r.status == null ? 'Nexus did not answer.' : answerWords(r.status, r.body)} Nothing was changed.`)
  }
  const saveShare = (s: DetailSubstitution) => {
    const text = shares[s.id]
    if (text == null) return
    const f = shareFraction(text)
    if (f == null) { setError('A share is a number above 0 and up to 100 %.'); return }
    if (Math.abs(f - Number(s.substitutionFraction)) < 0.0005) return
    void run(() => sendJson('PATCH', `${R}/substitutions/${encodeURIComponent(s.id)}`, { substitutionFraction: f }), () => setShares((m) => { const n = { ...m }; delete n[s.id]; return n }))
  }
  const add = () => {
    const f = shareFraction(newShare)
    if (!newSku.trim() || f == null) { setError('Type the substitute SKU and a share above 0 and up to 100 %.'); return }
    void run(() => sendJson('POST', `${R}/substitutions`, { primaryProductId: productId, substituteSku: newSku.trim(), substitutionFraction: f }), () => { setAdding(false); setNewSku(''); setNewShare('30') })
  }
  const d = typeof delta === 'string' ? Number(delta) : delta
  const other = (s: DetailSubstitution) => (s.primaryProductId === productId ? s.substitute : s.primary)
  const pct = (s: DetailSubstitution) => String(Math.round(Number(s.substitutionFraction) * 1000) / 10)

  return (
    <section className={styles.sec} aria-labelledby="sw-subs">
      <h3 className={styles.h3} id="sw-subs">Substitutions · {subs.length}</h3>
      {error && <Banner tone="danger" onDismiss={() => setError(null)}>{error}</Banner>}
      {subs.length > 0 && (
        <SummaryTable label="Substitutions" density="roomy" columns={['When out of stock, buyers take', 'Share', 'Remove']}
          align={[undefined, 'right', 'right']} widths={[undefined, '120px', '64px']}
          rows={subs.map((s) => {
            const o = other(s)
            const reverse = s.primaryProductId !== productId
            return { id: s.id, cells: [
              <>
                {o ? `${o.sku} · ${o.name}` : '—'}
                {reverse && <span className="nds-summary-sub">the other way: buyers of {o?.sku ?? 'it'} take {sku}</span>}
              </>,
              <Input key="share" className={styles.share} fieldClassName={styles.share} size="sm" touch={narrow} inputMode="decimal" suffix="%"
                aria-label={`Share for ${o?.sku ?? 'substitute'}`} value={shares[s.id] ?? pct(s)} disabled={busy}
                onChange={(e) => setShares((m) => ({ ...m, [s.id]: e.target.value }))}
                onBlur={() => saveShare(s)} onKeyDown={(e) => { if (e.key === 'Enter') saveShare(s) }} />,
              <Button key="rm" size="sm" variant="quiet" touch={narrow} aria-label={`Remove ${o?.sku ?? 'substitute'}`} heldReason={busy ? 'Working…' : null}
                onClick={() => void run(() => sendJson('DELETE', `${R}/substitutions/${encodeURIComponent(s.id)}`))}>
                <Trash2 size={14} aria-hidden />
              </Button>,
            ] }
          })} />
      )}
      {adding ? (
        <div className={styles.addForm}>
          <Input size="sm" touch={narrow} aria-label="Substitute SKU" placeholder="Substitute SKU" value={newSku} onChange={(e) => setNewSku(e.target.value)} />
          <Input className={styles.share} fieldClassName={styles.share} size="sm" touch={narrow} inputMode="decimal" suffix="%" aria-label="Share" value={newShare} onChange={(e) => setNewShare(e.target.value)} />
          <Button size="sm" variant="primary" touch={narrow} heldReason={busy ? 'Working…' : null} onClick={add}>Add</Button>
          <Button size="sm" touch={narrow} onClick={() => setAdding(false)}>Cancel</Button>
        </div>
      ) : (
        <div className={styles.row}>
          <Button size="sm" touch={narrow} onClick={() => setAdding(true)}><Plus size={14} aria-hidden /> Add a substitute</Button>
          <span className={styles.small}>Speed is adjusted by these shares{d != null && Number.isFinite(d) && d !== 0 ? ` (${d > 0 ? '+' : '−'}${perDay(Math.abs(d))} here)` : ''}.</span>
        </div>
      )}
    </section>
  )
}
