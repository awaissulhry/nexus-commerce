'use client'

/** "What would happen?" The rules answer for one product, channel, day and reason; nothing is changed by it. */
import { useEffect, useState } from 'react'
import { Check, Hand, X } from 'lucide-react'
import { REASON_IDS, REASONS, type ReasonId, type ReturnRules, type TryAnswer } from '@nexus/shared/returns'
import { Banner, Field, Listbox, SuggestField, useNarrow } from '@/design-system/components'
import { get } from '../../../messages/_lib/api'
import { moneyWords } from '../../_lib/money'
import { useQuestion } from '../_asks/ask'
import { DESK, press } from '../_lib/api'
import { Box } from '../_parts/Box'
import s from './rules.module.css'

interface Hit { id: string; sku: string; name: string; basePrice: number | null }
const CHANNELS = [{ value: 'SHOPIFY', label: 'Shopify' }, { value: 'EBAY', label: 'eBay' }, { value: 'AMAZON', label: 'Amazon' }, { value: 'ETSY', label: 'Etsy' }]
const COUNTRIES = [['IT', 'Italy'], ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['UK', 'United Kingdom'], ['AT', 'Austria'], ['NL', 'Netherlands']].map(([value, label]) => ({ value, label }))
const SIGN = { ok: Check, ask: Hand, no: X } as const

export function TryIt({ last, version, lines }: { last: ReturnRules['last']; version: number; lines: ReturnRules['lines'] }) {
  const narrow = useNarrow()
  const size = narrow ? 'md' as const : 'sm' as const
  const [channel, setChannel] = useState('SHOPIFY')
  const [country, setCountry] = useState('IT')
  const [day, setDay] = useState('9')
  const [reason, setReason] = useState<ReasonId>('small')
  const [typed, setTyped] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [product, setProduct] = useState<Hit | null>(null)
  // One product, by name or SKU. Empty = the rules for any product.
  useEffect(() => {
    if (product || typed.trim().length < 2) { setHits(null); return }
    let gone = false
    const timer = window.setTimeout(() => void get<{ items: Hit[] }>(`/products/search?search=${encodeURIComponent(typed.trim())}&includeChildren=true&limit=6`).then((answer) => { if (!gone) setHits(answer.data?.items ?? []) }), 250)
    return () => { gone = true; window.clearTimeout(timer) }
  }, [typed, product])
  const body = { channel, country, day: Number(day) || 0, reason, ...(product ? { productId: product.id } : {}) }
  // The rules changed: the answer changes with them.
  const { data, error } = useQuestion<TryAnswer>(JSON.stringify([body, version, lines]), () => press<TryAnswer>(`${DESK}/rules/try`, body))
  return (
    <Box title="Try it" sub="what would happen?">
      <div className={s.test}>
        <div><span className={s.lbl}>Product</span><SuggestField className={s.suggest} touch={narrow} value={typed} ariaLabel="Product" placeholder="Any product: type a name or a SKU" onChange={(text) => { setProduct(null); setTyped(text) }} open={!product} note={hits?.length === 0 ? 'No product matches' : null} items={(product ? [] : hits ?? []).map((one) => ({ id: one.id, name: one.name, desc: `${one.sku}${one.basePrice ? ` · ${moneyWords(one.basePrice, 'EUR')}` : ''}`, onSelect: () => { setProduct(one); setTyped(`${one.name}${one.basePrice ? ` · ${moneyWords(one.basePrice, 'EUR')}` : ''}`) } }))} /></div>
        <div className={s.tryTwo}>
          <Field label="Sold on"><Listbox size={size} width="100%" value={channel} onChange={(v) => setChannel(String(v))} options={CHANNELS} ariaLabel="Sold on" searchable={false} /></Field>
          <Field label="Asked on day"><Listbox size={size} width="100%" value={day} onChange={(v) => setDay(String(v))} options={['3', '9', '14', '21', '30', '45', '70'].map((d) => ({ value: d, label: `Day ${d}` }))} ariaLabel="Asked on day" searchable={false} /></Field>
        </div>
        <div className={s.tryTwo}>
          <Field label="Country"><Listbox size={size} width="100%" value={country} onChange={(v) => setCountry(String(v))} options={COUNTRIES} ariaLabel="Country" searchable={false} /></Field>
          <Field label="Why"><Listbox size={size} width="100%" value={reason} onChange={(v) => setReason(v as ReasonId)} options={REASON_IDS.filter((id) => id !== 'none').map((id) => ({ value: id, label: REASONS[id] }))} ariaLabel="Why" searchable={false} /></Field>
        </div>
        {error && <Banner tone="danger" title="The rules did not answer">{error}</Banner>}
        <ul className={s.res} aria-live="polite">{(data?.lines ?? []).map((line) => { const Icon = SIGN[line.tone]; return <li key={line.words} data-tone={line.tone}><Icon size={15} aria-hidden /><span>{line.words}<small>{line.sub}</small></span></li> })}</ul>
        {last.of > 0 && <span className={s.sub}>{last.yes} of the last {last.of} returns: yes by itself. {last.of - last.yes} asked you first.</span>}
      </div>
    </Box>
  )
}
