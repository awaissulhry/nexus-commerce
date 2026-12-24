'use client'

/**
 * Purchase orders › an order › Arrivals and costs: what came, the costs on top, the real cost of one piece, what it changes,
 * and the invoice of the supplier. Costs are typed in euro. A number nobody knows says "Not known" and why.
 */
import { useMemo, useRef, useState } from 'react'
import { ExternalLink, FileText, Mail, Save } from 'lucide-react'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, Card, DateField, Field, FileDropzone, FileRow, SummaryTable, useToast } from '@/design-system/components'
import { Button, Input, Pill, Select, Toggle } from '@/design-system/primitives'
import { NOT_AN_AMOUNT, typedAmount, typedCents } from '@/lib/typed-money'
import Link from '@/lib/workspaces/Link'
import { ORDERS_API, openFile, request, wordsOf } from '../_buying/api'
import { amount, currencyName, HIDDEN, longDay, NOT_KNOWN, plural, shortDay } from '../_buying/buyingWords'
import type { Cents, OrderCosts, OrderWindow } from '../_buying/types'
import s from '../_buying/buying.module.css'

type Kind = 'shipping' | 'customs' | 'duties' | 'insurance'
const KINDS: Array<[Kind, string]> = [['shipping', 'Shipping'], ['duties', 'Customs duty'], ['customs', 'Customs fees'], ['insurance', 'Insurance']]
const text = (cents: number | undefined | null) => (cents ? String(cents / 100) : '')
const symbol = (currency: string) => { try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency } catch { return currency } }

export function CostsTab({ w, narrow, held, onChanged, onAsk }: { w: OrderWindow; narrow: boolean; held: string | null; onChanged: () => void; onAsk: () => void }) {
  const { toast } = useToast()
  const [fresh, setFresh] = useState<OrderCosts | null>(null)
  const costs = fresh ?? w.costs
  const extras = costs.extrasEuroCents
  const hidden = extras === undefined
  const [typed, setTyped] = useState<Partial<Record<Kind | 'rate', string>>>({})
  const [split, setSplit] = useState(costs.split)
  const [use, setUse] = useState(true)
  const [busy, setBusy] = useState(false)
  const value = (k: Kind) => typed[k] ?? text(extras?.[k])
  const rateText = typed.rate ?? (costs.rate.perEuro == null ? '' : String(Math.round(costs.rate.perEuro * 10_000) / 10_000))
  const changed = Object.keys(typed).length > 0 || split !== costs.split
  const bad = KINDS.some(([k]) => typedCents(value(k)) === undefined) || typedAmount(rateText) === undefined
  const body = () => ({ ...Object.fromEntries(KINDS.flatMap(([k]) => (typed[k] === undefined ? [] : [[k, typedCents(typed[k]!) ?? null]]))), ...(typed.rate === undefined || !typedAmount(typed.rate) ? {} : { perEuro: typedAmount(typed.rate) }), split })

  // While they type, the picture follows: the same sum as the server's, only over the whole order.
  const piece = useMemo(() => {
    if (!costs.piece || hidden) return costs.piece
    if (!changed || bad || split === 'weight') return costs.piece
    const rate = typedAmount(rateText)
    const goods = w.currency === 'EUR' || !rate || !costs.rate.perEuro ? costs.piece.goods : (costs.piece.goods * costs.rate.perEuro) / rate
    const part = (k: Kind) => (typed[k] === undefined ? costs.piece![k] : (typedCents(typed[k]!) ?? 0) / Math.max(1, costs.pieces))
    const out = { goods, shipping: part('shipping'), customs: part('customs'), duties: part('duties'), insurance: part('insurance') }
    return { ...out, total: out.goods + out.shipping + out.customs + out.duties + out.insurance }
  }, [costs, hidden, changed, bad, split, rateText, typed, w.currency])

  const save = async () => {
    setBusy(true)
    try {
      const done = await request<{ costs: OrderCosts; used: { products: number; changed: number } | null }>('PUT', `${ORDERS_API}/${w.id}/costs`, { ...body(), ...(use && canUse ? { use: true } : {}) })
      setFresh(done.costs); setTyped({}); setSplit(done.costs.split)
      toast(done.used ? `Saved. ${plural(done.used.changed, 'product')} count with the new cost from now on.` : 'Saved. The new cost is not used yet.', 'success')
      onChanged()
    } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) } finally { setBusy(false) }
  }
  const first = costs.arrivals[0]
  const came = costs.arrivals.reduce((n, a) => n + a.received, 0)
  const canUse = came > 0
  const why = costs.rate.missing.length ? `There is no rate for ${costs.rate.missing.map(currencyName).join(', ')}. Type the rate of the day, then Nexus can work out the cost.` : costs.noWeight.length ? `No weight is known for ${costs.noWeight.slice(0, 4).join(', ')}. Split by value or by pieces, or set the weight on the product.` : w.totalCents === null ? 'A line has no price yet.' : 'A number is missing.'
  const step = (id: Kind) => ({ id, kind: 'step' as const, label: KINDS.find(([k]) => k === id)![1], amount: piece ? piece[id] : null })
  const steps = piece ? [{ id: 'goods', kind: 'start' as const, label: 'Goods', amount: piece.goods }, ...(['shipping', 'duties', 'customs', 'insurance'] as Kind[]).filter((k) => k !== 'customs' || piece.customs > 0).map(step), { id: 'all', kind: 'total' as const, label: 'Real cost', amount: piece.total }] : []
  // One line in "What this changes" says what the whole change is worth.
  const more = costs.changes.reduce<{ cents: number; pieces: number } | null>((sum, c) => (sum && c.differenceCents != null ? { cents: sum.cents + c.differenceCents * c.pieces, pieces: sum.pieces + c.pieces } : null), { cents: 0, pieces: 0 })
  return (
    <div className={s.two}>
      <div className={s.col}>
        <div className={s.bar} role="group" aria-label="Arrivals">
          <h2>Arrivals</h2>
          {costs.arrivals.length === 0 ? <><Pill tone="neutral" size="sm" dot>Nothing expected</Pill><span className={s.muted}>{w.group === 'to-send' ? 'A delivery is expected when the order is sent.' : 'No delivery stands in Inbound.'}</span></> : (
            <>
              {came ? <Pill tone={came + w.closedShort >= w.pieces ? 'success' : 'warning'} size="sm" dot>{came + w.closedShort >= w.pieces ? 'All here' : 'Partly here'}</Pill> : <Pill tone="neutral" size="sm" dot>Not here yet</Pill>}
              <span className={s.stackLines}>{costs.arrivals.slice(0, 4).map((a) => <span key={a.id}><b>{a.reference ?? 'Delivery'}</b> · {a.arrivedAt ? `came ${longDay(a.arrivedAt)}` : a.expectedAt ? `expected ${longDay(a.expectedAt)}` : 'no day yet'} · {a.received} of {a.expected} pieces{a.trackingUrl ? <> · <a href={a.trackingUrl} target="_blank" rel="noopener noreferrer">{a.carrier ?? 'Track'}</a></> : a.tracking ? ` · ${[a.carrier, a.tracking].filter(Boolean).join(' ')}` : ''}</span>)}</span>
              <span className={s.grow} />
              <Button size="sm" touch={narrow} asChild><Link href={`/fulfillment/inbound?stage=all&shipment=${first.id}`}><ExternalLink size={13} aria-hidden /> Open in Inbound</Link></Button>
            </>
          )}
        </div>
        <Card header="Costs on top" description={`For the whole order. Nexus splits them by ${split === 'value' ? 'value' : split === 'pieces' ? 'pieces' : 'weight'}.`} headerAction={<Select size="sm" touch={narrow} aria-label="Split the costs" value={split} disabled={!!held || hidden} onChange={(e) => setSplit(e.target.value as OrderCosts['split'])}><option value="value">Split by value</option><option value="pieces">Split by pieces</option><option value="weight">Split by weight</option></Select>}>
          <div className={s.fields}>
            {KINDS.map(([k, label]) => <Field key={k} label={label} error={typedCents(value(k)) === undefined ? NOT_AN_AMOUNT : undefined}><Input size="sm" touch={narrow} prefix="€" inputMode="decimal" readOnly={!!held || hidden} placeholder={hidden ? HIDDEN : '0.00'} value={hidden ? '' : value(k)} onChange={(e) => setTyped((x) => ({ ...x, [k]: e.target.value }))} /></Field>)}
            {w.currency !== 'EUR' && <Field label="Rate of the day" hint={costs.rate.perEuro == null ? 'Type how much 1 euro is' : costs.rate.source === 'delivery' ? 'typed on this order' : costs.rate.at ? `rate of ${shortDay(costs.rate.at)}` : undefined} error={typedAmount(rateText) === undefined ? NOT_AN_AMOUNT : undefined}><Input size="sm" touch={narrow} inputMode="decimal" suffix={w.currency} readOnly={!!held} placeholder={NOT_KNOWN} value={rateText} onChange={(e) => setTyped((x) => ({ ...x, rate: e.target.value }))} /></Field>}
          </div>
        </Card>
        <Invoice w={w} narrow={narrow} held={held} onChanged={onChanged} onAsk={onAsk} />
      </div>
      <div className={s.col}>
        <Card header="Real cost of one piece" description={piece ? `Goods and all costs on top, for ${plural(costs.pieces, 'piece')}${costs.counted === 'received' ? ' that came' : ''}` : undefined}>
          {piece === undefined ? <span className={s.muted}>{HIDDEN}: you need the right to see what we pay suppliers.</span> : piece === null ? <Banner tone="info" title="Not known yet">{why}</Banner> : <Waterfall label="Real cost of one piece" good="none" format={(x) => amount(Math.round(x), 'EUR')} steps={steps} />}
        </Card>
        <Card header="What this changes">
          <div className={s.col}>
            <SummaryTable label="New cost by product" columns={['Product', 'Cost now', 'New cost', 'Profit of one sale']} align={[undefined, 'right', 'right', 'right']} widths={['40%']} rows={costs.changes.map((c) => ({
              id: c.key, cells: [<span key="p" className={s.stack}><b>{c.name}</b><span className={s.sub}>{c.colour}</span></span>, amount(c.nowCents, 'EUR'), <b key="n">{amount(c.newCents, 'EUR')}</b>, <Profit key="m" now={c.profitNowCents} next={c.profitNewCents} />],
            }))} />
            <span className={s.row}><Toggle checked={use && canUse} disabled={!canUse || !!held} onChange={setUse} aria-label="Use the new cost" /><span className={s.stack}><b>Use the new cost</b><span className={`${s.sub} ${s.whole}`}>{canUse ? 'In Profit, Pricing and Replenishment. Old orders keep their cost.' : 'Possible when the first pieces are here. Until then the costs are only kept.'}</span></span></span>
            <Button touch={narrow} heldReason={held ?? (busy ? 'Saving…' : hidden ? 'You need the right to see what we pay suppliers.' : bad ? NOT_AN_AMOUNT : costs.piece === null && !typed.rate ? why : !changed && !(use && canUse) ? 'Nothing was changed' : null)} onClick={() => void save()}><Save size={14} aria-hidden /> {busy ? 'Saving…' : 'Save costs'}</Button>
            {costs.piecesAtOldCost > 0 && costs.usedAt && <span className={s.sub}>{plural(costs.piecesAtOldCost, 'piece')} still count without the costs on top. Press Save costs again.</span>}
            {costs.usedAt && costs.piecesAtOldCost === 0 && <span className={s.sub}>The new cost is used since {shortDay(costs.usedAt)}.</span>}
            {more && more.cents !== 0 && <span className={s.sub}>No price changes by itself. {amount(Math.abs(Math.round(more.cents / Math.max(1, more.pieces))), 'EUR')} {more.cents > 0 ? 'more' : 'less'} per piece on {plural(more.pieces, 'piece')} is about {amount(Math.abs(more.cents), 'EUR', 'whole')}.</span>}
          </div>
        </Card>
      </div>
    </div>
  )
}

function Profit({ now, next }: { now: Cents; next: Cents }) {
  if (now === undefined || next === undefined) return <>{HIDDEN}</>
  if (now === null || next === null) return <span className={s.muted}>{NOT_KNOWN}</span>
  const d = next - now
  return <span className={s.stack} style={{ alignItems: 'flex-end' }}><b>{amount(next, 'EUR')}</b>{d !== 0 && <span className={`${s.sub} ${d < 0 ? s.bad : s.good}`}>{d < 0 ? '−' : '+'}{amount(Math.abs(d), 'EUR')}</span>}</span>
}

function Invoice({ w, narrow, held, onChanged, onAsk }: { w: OrderWindow; narrow: boolean; held: string | null; onChanged: () => void; onAsk: () => void }) {
  const { toast } = useToast()
  const f = w.invoiceForm
  const hidden = f.cents === undefined
  const [typed, setTyped] = useState<{ number?: string; cents?: string; date?: string; dueAt?: string }>({})
  const [busy, setBusy] = useState(false)
  const replace = useRef<HTMLInputElement>(null)
  const cents = typed.cents ?? (f.cents == null ? '' : (f.cents / 100).toFixed(2))
  const bad = typedCents(cents) === undefined
  const changed = Object.keys(typed).length > 0
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); onChanged() } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) } finally { setBusy(false) } }
  const save = () => run(async () => {
    await request('PUT', `${ORDERS_API}/${w.id}/invoice`, { ...(typed.number === undefined ? {} : { number: typed.number }), ...(typed.cents === undefined ? {} : { cents: typedCents(typed.cents) }), ...(typed.date === undefined ? {} : { date: typed.date || null }), ...(typed.dueAt === undefined ? {} : { dueAt: typed.dueAt || null }) })
    setTyped({}); toast('The invoice is saved', 'success')
  })
  const upload = (file: File | undefined) => { if (file) void run(async () => { const form = new FormData(); form.append('file', file); await request('POST', `${ORDERS_API}/${w.id}/invoice/file`, form); toast(`${file.name} is added`, 'success') }) }
  const d = f.differenceCents
  const early = w.group === 'to-send' ? 'Send the order first' : null
  const readOnly = !!held || !!early
  const who = w.supplierCard?.contact ?? 'the supplier'
  return (
    <Card header="Invoice from the supplier" headerAction={f.state === 'missing' ? <Pill tone="neutral" size="sm">No invoice yet</Pill> : f.state === 'matches' ? <Pill tone="success" size="sm" dot>Matches the order</Pill> : f.state === 'checked' ? <Pill tone="success" size="sm" dot>Checked{f.checkedBy ? ` by ${f.checkedBy}` : ''}</Pill> : <Pill tone="warning" size="sm" dot>{d == null ? 'Differs from the order' : `${amount(Math.abs(d), w.currency)} ${d > 0 ? 'more' : 'less'} than the order`}</Pill>}>
      <div className={s.col}>
        <div className={s.fields}>
          <Field label="Invoice number"><Input size="sm" touch={narrow} readOnly={readOnly} placeholder="Type it" value={typed.number ?? f.number ?? ''} onChange={(e) => setTyped((x) => ({ ...x, number: e.target.value }))} /></Field>
          <Field label="Amount" error={bad ? NOT_AN_AMOUNT : undefined}><Input size="sm" touch={narrow} prefix={symbol(w.currency)} inputMode="decimal" readOnly={readOnly || hidden} placeholder={hidden ? HIDDEN : '0.00'} value={hidden ? '' : cents} onChange={(e) => setTyped((x) => ({ ...x, cents: e.target.value }))} /></Field>
          <Field label="Invoice date"><DateField size="sm" ariaLabel="Invoice date" disabled={readOnly} value={typed.date ?? f.date?.slice(0, 10) ?? ''} onChange={(date) => setTyped((x) => ({ ...x, date }))} /></Field>
          <Field label="Pay by"><DateField size="sm" ariaLabel="Pay by" disabled={readOnly} value={typed.dueAt ?? f.dueAt?.slice(0, 10) ?? ''} onChange={(dueAt) => setTyped((x) => ({ ...x, dueAt }))} /></Field>
        </div>
        {early ? <span className={s.sub}>{early}. The invoice comes with the goods or after them.</span> : f.fileHeld ? <span className={s.sub}>{f.fileHeld}</span> : f.file ? (
          <FileRow name={f.file.name ?? 'Invoice'} size={f.file.bytes ?? undefined} status={`Added${f.file.by ? ` by ${f.file.by}` : ''}, ${shortDay(f.file.at)}`} onReplace={held ? undefined : () => replace.current?.click()} onRemove={held ? undefined : () => void run(async () => { await request('DELETE', `${ORDERS_API}/${w.id}/invoice/file`); toast('The file is removed', 'info') })} actions={<Button size="sm" touch={narrow} onClick={() => openFile(f.file!.href)}><FileText size={13} aria-hidden /> Open</Button>} />
        ) : held ? null : <FileDropzone onFiles={(files) => upload(files[0])} accept=".pdf,.jpg,.jpeg,.png,.webp,.heic" disabled={busy} hint="PDF or photo of the invoice" />}
        <input ref={replace} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.heic" aria-label="Another file of the invoice" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
        {changed && <div className={s.tools}><span className={s.grow} /><Button size="sm" touch={narrow} onClick={() => setTyped({})}>Undo</Button><Button size="sm" variant="primary" touch={narrow} heldReason={busy ? 'Saving…' : bad ? NOT_AN_AMOUNT : null} onClick={() => void save()}><Save size={13} aria-hidden /> Save invoice</Button></div>}
        {f.state === 'differs' && !changed && (
          <Banner tone="warning" title={`Order ${amount(f.expectedCents, w.currency)} · invoice ${amount(f.cents, w.currency)}`} action={<Button size="sm" touch={narrow} onClick={onAsk}><Mail size={13} aria-hidden /> Ask {who}</Button>}>
            {d == null ? 'The two differ.' : `The invoice has ${amount(Math.abs(d), w.currency)} ${d > 0 ? 'more than' : 'less than'} the order.`} Press "The invoice is right" when you agree.
          </Banner>
        )}
      </div>
    </Card>
  )
}
