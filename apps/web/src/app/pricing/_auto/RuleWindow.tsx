'use client'

/** One rule: what it does, its numbers, where, for what. Beside it what it would suggest now. Nothing is suggested before "Save". */
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { CommandKey } from '@/lib/command-key'
import { typeName } from '@/lib/type-name'
import { Banner, Listbox, Modal, MultiSelect } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { Hidden } from '../../_shared/hidden/Hidden'
import type { AutoAnswer, RuleField, RuleParams, RulePreview, RuleRow } from '../_lib/answers'
import { at, send } from '../_lib/api'
import { many, money, shortTitle, toType, typedCents, typedNumber } from '../_lib/words'
import { usePriceRows } from '../_prices/usePriceRows'
import { ProductChips } from '../_sales/ProductChips'
import { joinProducts, ProductPicker, type PickedProduct } from '../_sales/ProductPicker'
import { savedProducts } from '../_sales/savedProducts'
import { useOffer } from '../_shell/messages'
import s from './auto.module.css'

const numberOf = (f: RuleField, text: string): number | null => { const n = f.unit === 'money' ? typedCents(text) : typedNumber(text); return n !== null && f.unit === 'days' && !Number.isInteger(n) ? null : n }
const textOf = (f: RuleField, n: number | undefined) => (f.unit === 'money' ? toType(n ?? f.start) : String(n ?? f.start))
const limit = (f: RuleField, n: number) => (f.unit === 'money' ? money(n, 'EUR') : f.unit === 'percent' ? `${n} %` : many(n, 'day'))

export function RuleWindow({ rule, data, touch, onClose, onSaved }: { rule: RuleRow | null; data: AutoAnswer; touch: boolean; onClose: () => void; onSaved: () => void }) {
  const offer = useOffer()
  const old = !!rule && rule.kind === null
  const [opened] = useState(rule?.seen)
  const [kind, setKind] = useState(rule?.kind ?? data.kinds[0].kind)
  const info = data.kinds.find((k) => k.kind === kind)
  const [name, setName] = useState(rule?.name && rule.name !== rule.words ? rule.name : '')
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries((info?.fields ?? []).map((f) => [f.key, textOf(f, rule?.params[f.key])])))
  const places = data.places.filter((p) => !info || info.channels.includes(p.channel))
  const [markets, setMarkets] = useState<string[]>(rule?.markets ?? [])
  const [types, setTypes] = useState<string[]>(rule?.types ?? [])
  const read = usePriceRows(0, !old)
  // "All of them" and "Only these" are two answers: an empty list never means the first one.
  const [only, setOnly] = useState(!!rule?.productIds.length)
  // null: the products of the rule are not found in the list of Prices yet. Nothing is saved before that.
  const [products, setProducts] = useState<PickedProduct[] | null>(rule?.productIds.length ? null : [])
  const [lost, setLost] = useState<string[]>([])
  const [picking, setPicking] = useState(false)
  const [preview, setPreview] = useState<{ data: RulePreview; key: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const command = useRef(new CommandKey())
  const rows = read.data?.rows
  useEffect(() => {
    if (products !== null || !rows || read.wait || !rule) return
    const saved = savedProducts(rule.productIds, rows, false)
    setProducts(saved.products); setLost(saved.lost)
  }, [products, rows, read.wait, rule])

  const pickKind = (next: string) => {
    const k = data.kinds.find((x) => x.kind === next)
    setKind(next)
    setTexts(Object.fromEntries((k?.fields ?? []).map((f) => [f.key, textOf(f, undefined)])))
    setMarkets((was) => was.filter((m) => k?.channels.includes(m.split(':')[0])))
  }
  const params: RuleParams = {}
  let missing: string | null = null
  for (const f of info?.fields ?? []) {
    const n = numberOf(f, texts[f.key] ?? '')
    if (n === null || n < f.from || n > f.to) missing ??= `${f.label}: from ${limit(f, f.from)} to ${limit(f, f.to)}`
    else params[f.key] = n
  }
  const none = only && !!products && !products.length && !lost.length
  if (!old && only) {
    if (products === null) missing = read.wait ?? 'The products are read…'
    else if (none) missing ??= 'Add products, or choose “All of them”'
  }
  const body = { kind, params, markets, types, ...(only ? { productIds: [...(products ?? []).map((p) => p.id), ...lost] } : { allProducts: true, productIds: [] }) }
  const key = missing || old ? '' : JSON.stringify(body)
  useEffect(() => {
    if (!key) return
    let gone = false
    const timer = window.setTimeout(() => { void send<RulePreview>('POST', at('/auto/rules/check'), JSON.parse(key)).then((a) => { if (gone) return; if (a.data === null) setError(a.error); else { setError(null); setPreview({ data: a.data, key }) } }) }, 300)
    return () => { gone = true; window.clearTimeout(timer) }
  }, [key])

  const save = async () => {
    setBusy(true)
    // The list behind the window may be read again meanwhile: what counts is the rule that the fields were filled with.
    const answer = old ? await send('PATCH', at(`/auto/rules/${encodeURIComponent(rule!.id)}`), { name, seen: opened })
      : rule ? await send('PATCH', at(`/auto/rules/${encodeURIComponent(rule.id)}`), { ...body, name: name.trim(), seen: opened }) : await send<{ id: string }>('POST', at('/auto/rules'), { ...body, name: name.trim(), on: true }, command.current)
    setBusy(false)
    // 409: somebody changed it meanwhile. The list is read again, so that the next window opens with what stands.
    if (answer.data === null) { setError(answer.error); if (answer.status === 409 && rule) onSaved(); return }
    const id = rule?.id ?? (answer.data as { id: string }).id
    // Its Undo: a new rule goes away again, a changed one gets back what it was.
    const was = rule && (old ? { name: rule.name } : { kind: rule.kind, params: rule.params, markets: rule.markets, types: rule.types, productIds: rule.productIds, allProducts: !rule.productIds.length, name: rule.name })
    offer(rule ? 'The rule is changed.' : `The rule is on. It looks at the prices in ${data.everyMinutes} minutes.`, async () => {
      const back = was ? await send('PATCH', at(`/auto/rules/${encodeURIComponent(id)}`), { ...was, seen: (answer.data as { seen?: string }).seen }) : await send('POST', at(`/auto/rules/${encodeURIComponent(id)}/remove`), {})
      onSaved()
      return back.error
    })
    onSaved(); onClose()
  }
  const remove = async () => {
    const id = rule!.id
    const answer = await send('POST', at(`/auto/rules/${encodeURIComponent(id)}/remove`), {})
    if (answer.data === null) { setError(answer.error); return }
    offer(`“${rule!.words}” is taken away.`, async () => { const back = await send('POST', at(`/auto/rules/${encodeURIComponent(id)}/put-back`), {}); onSaved(); return back.error })
    onSaved(); onClose()
  }
  const order = data.rules.map((r) => r.id), place = rule ? order.indexOf(rule.id) : -1
  const [stands, setStands] = useState(place)
  const move = async (by: 1 | -1) => {
    const next = order.filter((id) => id !== rule!.id)
    next.splice(stands + by, 0, rule!.id)
    setStands(stands + by)
    const answer = await send('POST', at('/auto/rules/order'), { ids: next })
    if (answer.data === null) { setError(answer.error); setStands(stands) } else onSaved()
  }
  const size = touch ? undefined : 'sm' as const
  const look = none ? undefined : preview?.data
  return (
    <Modal open onClose={onClose} size={old ? 'md' : 'xl'} title={rule ? 'Change the rule' : 'New rule'} subtitle="A rule only suggests. No price changes before you say yes." footer={(
      <>
        {rule && <Button size={size} touch={touch} variant="danger-outline" onClick={() => void remove()}><Trash2 size={13} aria-hidden /> Take away</Button>}
        <span className={s.missing} role="status">{missing}</span>
        <span className="grow" />
        {!touch && <Button size="sm" onClick={onClose}>Cancel</Button>}
        <Button size={size} touch={touch} variant="primary" heldReason={busy ? 'It is being saved' : missing} onClick={() => void save()}>{rule ? 'Save' : 'Switch it on'}</Button>
      </>
    )}>
      {error && <div className={s.refused}><Banner tone="danger" title={error} onDismiss={() => setError(null)} /></div>}
      <div className={s.ruleForm} style={old ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}>
        <div>
          {old ? <Banner tone="info" title={rule!.words}>This rule is from before, for one product. It can be switched on and off, or taken away. Make a new rule for more.</Banner> : (
            <>
              <div className={s.field}>
                <span>What it does</span>
                {info ? <Listbox size={size ?? 'md'} width="100%" ariaLabel="What it does" searchable={false} value={kind} onChange={pickKind} options={data.kinds.map((k) => ({ value: k.kind, label: k.name, ...(k.held ? { disabled: true, title: k.held, trailing: <Hidden why={k.held} /> } : {}) }))} /> : <b>{rule!.words}</b>}
                {info && <small>{info.never.charAt(0).toUpperCase() + info.never.slice(1)}.</small>}
              </div>
              {!!info?.fields.length && <div className={s.numbers}>{info.fields.map((f) => <label key={f.key} className={s.field}><span>{f.label}</span><Input size={size} touch={touch} inputMode="decimal" prefix={f.unit === 'money' ? '€' : undefined} suffix={f.unit === 'percent' ? '%' : f.unit === 'days' ? 'days' : undefined} value={texts[f.key] ?? ''} onChange={(e) => setTexts((t) => ({ ...t, [f.key]: e.target.value }))} /></label>)}</div>}
              <div className={s.field}>
                <span>Where{markets.length ? '' : ': every place'}</span>
                <div className={s.checks}>{places.map((p) => <Checkbox key={p.key} label={p.name} checked={markets.includes(p.key)} onChange={(e) => setMarkets((was) => (e.target.checked ? [...was, p.key] : was.filter((k) => k !== p.key)))} />)}</div>
              </div>
              <div className={s.field}>
                <span>For which types</span>
                <MultiSelect ariaLabel="Types" options={data.types.map((t) => ({ value: t, label: typeName(t) }))} value={types} onChange={setTypes} placeholder="All types" />
              </div>
              <div className={s.field}>
                <span>For which products</span>
                <span><SegmentedControl size="sm" touch={touch} ariaLabel="For which products" value={only ? 'ONLY' : 'ALL'} onChange={(v) => { setOnly(v === 'ONLY'); if (v === 'ONLY' && products && !products.length && !lost.length) setPicking(true) }} options={[{ value: 'ALL', label: 'All of them' }, { value: 'ONLY', label: 'Only these' }]} /></span>
                {only && <ProductChips products={products} lost={lost} touch={touch} onChange={setProducts} onLost={setLost} />}
                {only && <span><Button size={size} touch={touch} variant="ghost" heldReason={products === null ? missing : null} onClick={() => setPicking(true)}><Plus size={12} aria-hidden /> Add products</Button></span>}
              </div>
            </>
          )}
          <label className={s.field}><span>Name, only you see it</span><Input size={size} touch={touch} value={name} placeholder={old ? rule!.name : look?.words ?? info?.name} onChange={(e) => setName(e.target.value)} /></label>
          {rule && order.length > 1 && (
            <div className={s.field}>
              <span>Its place: {stands + 1} of {order.length}. The first rule that wants a price wins.</span>
              <span className={s.actions}><Button size={size} touch={touch} heldReason={stands === 0 ? 'It is the first one' : null} onClick={() => void move(-1)}><ArrowUp size={13} aria-hidden /> Up</Button><Button size={size} touch={touch} heldReason={stands === order.length - 1 ? 'It is the last one' : null} onClick={() => void move(1)}><ArrowDown size={13} aria-hidden /> Down</Button></span>
            </div>
          )}
        </div>
        {!old && (
          <div className={s.preview} aria-live="polite" aria-busy={!!key && preview?.key !== key}>
            {none ? <p>Add the products first. Then you see here what the rule would suggest now.</p> : !look ? <><Skeleton height={20} width="80%" /><Skeleton height={14} width="60%" /></> : (
              <>
                <p><b>{look.words}.</b> It looks at {many(look.prices, 'price')} of {many(look.sizes, 'size')}: {look.forWhat}.</p>
                <p><b>{look.count === 0 ? 'Now it would suggest nothing.' : `Now it would suggest ${many(look.count, 'price')}.`}</b></p>
                <ul className={s.wishes}>
                  {look.wishes.map((w, i) => <li key={i}><span className={s.what}><b>{shortTitle(w.name)}{w.size ? `, ${w.size}` : ''}</b><small title={w.reason}>{w.where} · {w.reason}</small></span><span>{money(w.oldCents, w.currency)} → <b>{money(w.newCents, w.currency)}</b></span></li>)}
                </ul>
                {look.count > look.wishes.length && <p>And {(look.count - look.wishes.length).toLocaleString('en-GB')} more.</p>}
              </>
            )}
          </div>
        )}
      </div>
      {picking && <ProductPicker data={read.data} error={read.error} touch={touch} taken={new Set((products ?? []).map((p) => p.id))} onClose={() => setPicking(false)} onAdd={(more) => setProducts((was) => joinProducts(was ?? [], more, rows ?? []))} />}
    </Modal>
  )
}
