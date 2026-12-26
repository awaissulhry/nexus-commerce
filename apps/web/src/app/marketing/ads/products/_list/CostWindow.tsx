'use client'

/** Every missing cost in one table. The other sizes of a product often have one already: a press copies it. They are saved in Commerce, and only where there is none: just before the save it is looked at again. */
import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import type { AdsProductCosts } from '@nexus/shared/ads-products'
import { Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { serverWords } from '../../_shared/serverWords'
import { plural } from '../../_today/values'
import { money } from '../../campaigns/_manager/format'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { stillEmpty } from '../../_overview/_model/gaps'
import { costTyped } from './model'
import { NotDone } from '../../_parts/NotDone'

const SHOWN = 25
export function CostWindow({ product, name, held, onClose, onDone }: { product: string | null; name?: string; held: string | null; onClose: () => void; onDone: (saved: number, kept: number) => void }) {
  const path = `products/costs${product ? `?product=${encodeURIComponent(product)}` : ''}`, read = useRead<AdsProductCosts>(path), [typed, setTyped] = useState<Readonly<Record<string, string>>>({}), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), [many, setMany] = useState(SHOWN)
  const lines = useMemo(() => read.data?.lines ?? [], [read.data]), filled = lines.flatMap((l) => { const c = costTyped(typed[l.id] ?? ''); return c === null ? [] : [{ l, c }] }), wrong = filled.find((x) => Number.isNaN(x.c)), near = lines.filter((l) => l.nearCents !== null), shown = lines.slice(0, many)
  const copy = (list: typeof lines) => setTyped((t) => ({ ...t, ...Object.fromEntries(list.filter((l) => l.nearCents !== null && !(t[l.id] ?? '').trim()).map((l) => [l.id, (l.nearCents! / 100).toFixed(2)])) }))
  const save = async () => {
    setBusy(true); setBad(null)
    // Somebody may have typed one since the window was opened: a cost that is there is never written over.
    const now = await call<AdsProductCosts>('GET', path)
    if (!now.ok || !now.body) { setBusy(false); setBad('Nexus could not look at the costs again. Nothing was saved: press Save once more.'); return }
    const { save: free, kept } = stillEmpty(filled, (x) => x.l.id, new Set(now.body.lines.map((l) => l.id)))
    const a = free.length ? await call<{ updated?: number; error?: string }>('PATCH', '../products/costs', { updates: free.map(({ l, c }) => ({ productId: l.id, costPrice: c / 100 })) }) : null
    setBusy(false)
    if (a && !a.ok) setBad(serverWords(a.error, { status: a.status })); else onDone(free.length, kept.length)
  }
  const total = read.data?.total ?? 0
  return (
    <Modal open sheet onClose={() => { if (!busy) onClose() }} size="xl" title={!read.data ? 'Missing costs' : total ? `${plural(total, 'cost')} ${total === 1 ? 'is' : 'are'} missing${name ? ` in ${name}` : ''}` : 'No cost is missing'} subtitle="What does one piece cost you, without tax, until it lies on your shelf? Without it nobody can know if an ad earns."
      footer={<><span className="ads-sub">{filled.length ? `${filled.length} of ${total} filled in. They are saved in Commerce too.` : 'You can also leave a row empty.'}</span><span className="ads-grow" /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={held ?? (wrong ? `${wrong.l.sku}: type a price, for example 12.50` : filled.length ? null : 'Fill in at least one cost')} onClick={() => void save()}>{busy ? 'Saving…' : `Save ${filled.length || ''} ${filled.length === 1 ? 'cost' : 'costs'}`.replace('  ', ' ')}</Button></>}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title="Not saved" words={bad} />}
        {read.error && !read.data ? <NotRead what="The missing costs" onRetry={() => void read.again()}>{read.error}</NotRead> : !read.data ? <ReadingLines rows={6} label="the missing costs" /> : !lines.length ? <p className="ads-check ok"><Check size={14} aria-hidden /><span>Every size has a cost.</span></p> : <>
          {near.length > 0 && <div className="ads-row"><span className="ads-sub ads-grow">Other sizes of {near.length === lines.length ? 'these products' : `${near.length} of them`} have a cost already. You can copy it, and change it.</span><Button size="sm" variant="tonal" onClick={() => copy(near)}>Copy for all {near.length}</Button></div>}
          <Table narrow label="Missing costs" density="roomy" stackOnPhone columns={['Product', 'Size and colour', 'Other sizes cost', 'Cost of one piece']} widths={['38%', '24%', '16%', '22%']} align={[undefined, undefined, 'right', 'left']} rows={shown.map((l) => ({ id: l.id, cells: [
            <span key="p" className="ads-two-line ads-wraps"><b>{l.product.name}</b><em>{l.sku}</em></span>, [l.colour, l.size].filter(Boolean).join(', ') || 'One size', l.nearCents === null ? <span key="n" className="ads-muted">None</span> : <Button key="n" size="xs" variant="link" aria-label={`Copy ${money(l.nearCents, 'EUR')} for ${l.sku}`} onClick={() => setTyped((t) => ({ ...t, [l.id]: (l.nearCents! / 100).toFixed(2) }))}>{money(l.nearCents, 'EUR')}</Button>,
            <span key="i" className="ads-p-cost"><Input size="sm" prefix="€" inputMode="decimal" value={typed[l.id] ?? ''} placeholder="0.00" aria-label={`Cost of ${l.sku}`} aria-invalid={Number.isNaN(costTyped(typed[l.id] ?? '')) || undefined} onChange={(e) => setTyped((t) => ({ ...t, [l.id]: e.target.value }))} /></span>] }))} />
          {lines.length > shown.length && <div><Button size="sm" onClick={() => setMany((n) => n + 100)}>Show {Math.min(100, lines.length - shown.length)} more</Button></div>}
          {total > lines.length && <p className="ads-sub">Only {lines.length} of {total} are shown. Save these first, then the next ones come.</p>}</>}
      </div>
    </Modal>
  )
}
