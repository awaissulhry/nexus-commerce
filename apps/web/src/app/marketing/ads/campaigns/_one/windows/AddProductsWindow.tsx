'use client'

/** Add products to an ad group of Amazon: find them or paste them at the left, what is picked at the right. Then what Amazon said to each. */
import { useEffect, useState } from 'react'
import { Check, CheckCircle2, ChevronDown, ChevronRight, Info, Plus, Search, Trash2, X } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import { Field, Listbox, Modal, SummaryTable, Thumbnail, ToolbarButton } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, SegmentedControl, Tag, Textarea } from '@/design-system/primitives'
import { adsAdd, type AddResult } from '../../../_shared/adsWrite'
import { isTest } from '../../_manager/changes'
import { count } from '../../_manager/format'
import { Go, GoesTo, NotRead, Reading, KeepFocus } from '../../_manager/parts'
import { getJson, noteChange } from '../../_manager/read'
import type { Outcome } from '../../_manager/send'
import { isProductNumber } from '../../_manager/small'
import { addedWords } from '../../../_shared/serverWords'

interface Found { id: string; sku: string | null; asin?: string | null; name: string | null; imageUrl?: string | null; totalStock?: number; childCount?: number }
/** `kids`: a family; its variations get the ads, never the family itself. */
interface One { key: string; productId: string | null; sku: string | null; asin: string | null; name: string; imageUrl: string | null; stock: number | null; kids: number }
const oneOf = (p: Found): One => ({ key: p.id, productId: p.id, sku: p.sku, asin: p.asin ?? null, name: p.name || p.sku || p.asin || 'A product', imageUrl: p.imageUrl ?? null, stock: p.totalStock ?? null, kids: p.childCount ?? 0 })
/** Only what Amazon can show in this market. */
const path = (market: string | null, more: Record<string, string>) => `/products/search?${new URLSearchParams({ limit: '25', ...(market ? { advertisableOn: `AMAZON_${market}` } : {}), ...more })}`
const code = (p: One) => [p.sku, p.asin].filter(Boolean).join(' · ')
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function AddProductsWindow({ line, group: own, onClose, onChanged }: { line: AdsManagerCampaignLine; group?: { id: string; name: string } | null; onClose: () => void; onChanged: (o: readonly Outcome[]) => void }) {
  const test = isTest(line), [groups, setGroups] = useState<Array<{ id: string; name: string }> | null>(own ? [own] : null), [group, setGroup] = useState(own?.id ?? '')
  const [from, setFrom] = useState<'find' | 'type'>('find'), [q, setQ] = useState(''), [found, setFound] = useState<{ list: One[] | null; error: string | null }>({ list: null, error: null }), [typed, setTyped] = useState('')
  const [list, setList] = useState<One[]>([]), [inside, setInside] = useState<ReadonlySet<string>>(new Set()), [notFound, setNotFound] = useState<string[]>([]), [busy, setBusy] = useState(false), [said, setSaid] = useState<Array<{ p: One; r: AddResult }> | null>(null)
  useEffect(() => { if (own) return; getJson<{ lines: AdsManagerGroupLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'groups', campaign: line.id, size: '200', status: 'on,sleeping,paused' })}`).then((a) => { setGroups(a.lines); setGroup((g) => g || (a.lines[0]?.id ?? '')) }).catch(() => setGroups([])) }, [line.id, own])
  // What the ad group has already is not offered a second time.
  useEffect(() => { if (!group) return; getJson<{ lines: Array<{ product: { id: string } | null; sku: string | null }> }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: line.id, group, size: '200', status: 'on,sleeping,paused' })}`).then((a) => setInside(new Set(a.lines.flatMap((x) => [x.product?.id, x.sku].filter((y): y is string => !!y))))).catch(() => setInside(new Set())) }, [group, line.id])
  useEffect(() => {
    const stop = new AbortController(), t = window.setTimeout(() => { getJson<{ items: Found[] }>(path(line.market, q.trim() ? { search: q.trim(), includeChildren: '1' } : {}), stop.signal).then((x) => setFound({ list: x.items.map(oneOf), error: null })).catch((e: unknown) => { if (!stop.signal.aborted) setFound({ list: null, error: reason(e) }) }) }, 250)
    return () => { stop.abort(); window.clearTimeout(t) }
  }, [q, line.market])
  // A family opens to its variations: they are read once.
  const [kids, setKids] = useState<Record<string, One[] | 'reading'>>({}), [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const variations = async (p: One): Promise<One[]> => {
    const has0 = kids[p.key]
    if (Array.isArray(has0)) return has0
    setKids((k) => ({ ...k, [p.key]: 'reading' }))
    try { const list0 = (await getJson<{ items: Found[] }>(path(line.market, { parentId: p.key, limit: '500' }))).items.map(oneOf); setKids((k) => ({ ...k, [p.key]: list0 })); return list0 } catch (e) { setKids(({ [p.key]: _gone, ...k }) => k); setFound((f) => ({ ...f, error: reason(e) })); return [] }
  }
  const flip = (p: One) => { setOpen((s) => { const n = new Set(s); if (!n.delete(p.key)) n.add(p.key); return n }); void variations(p) }
  const addAll = async (ps: readonly One[]) => { const all: One[] = []; for (const p of ps) all.push(...(p.kids ? await variations(p) : [p])); add(all) }
  const has = (p: One) => list.some((x) => x.key === p.key), there = (p: One) => inside.has(p.key) || (!!p.sku && inside.has(p.sku)), add = (more: One[]) => setList((l) => [...l, ...more.filter((p) => !l.some((x) => x.key === p.key) && !there(p))])
  const paste = async () => {
    setBusy(true)
    const words = [...new Set(typed.split(/[\n,;\t]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 200), missing: string[] = [], got: One[] = []
    for (const w of words) {
      try { const x = (await getJson<{ items: Found[] }>(path(line.market, { search: w, includeChildren: '1' }))).items.filter((p) => !p.childCount), hit = x.find((p) => [p.sku, p.asin, p.name].some((v) => v?.toLowerCase() === w.toLowerCase())) ?? (x.length === 1 ? x[0] : undefined); if (hit) got.push(oneOf(hit)); else if (isProductNumber(w)) got.push({ key: w.toUpperCase(), productId: null, sku: null, asin: w.toUpperCase(), name: w.toUpperCase(), imageUrl: null, stock: null, kids: 0 }); else missing.push(w) } catch { missing.push(w) }
    }
    add(got); setNotFound(missing); setTyped(''); setBusy(false)
  }
  const send = async () => {
    setBusy(true)
    const left = [...list], out: Array<{ p: One; r: AddResult }> = []
    await Promise.all(Array.from({ length: 4 }, async () => { for (let p = left.shift(); p; p = left.shift()) out.push({ p, r: await adsAdd('/api/advertising/product-ads/create', { adGroupId: group, sku: p.sku, asin: p.asin, productId: p.productId }) }) }))
    noteChange(); setBusy(false); setSaid(out.sort((a, b) => Number(a.r.added || a.r.savedOnly) - Number(b.r.added || b.r.savedOnly)))
    const good = out.filter((o) => o.r.added || o.r.savedOnly)
    if (good.length) onChanged(good.map(({ p }) => ({ step: { id: p.key, kind: 'name', line, now: '', next: '', to: 'shop', req: { method: 'POST', path: '', body: {} } }, state: 'saved' })))
  }
  const bad = said?.filter((s) => !s.r.added && !s.r.savedOnly) ?? [], added = (said?.length ?? 0) - bad.length
  if (said) return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={[added && `${added} ${test ? 'saved' : 'added'}`, bad.length && `${bad.length} refused`].filter(Boolean).join(', ')} footer={<><KeepFocus /><span className={`am-check ${bad.length ? 'warn' : 'ok'}`}>{bad.length ? <Info size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}<span>{test ? 'Test mode: nothing went to Amazon.' : 'Amazon looks at a new ad first: that can take a day.'}</span></span><span className="am-grow" />{bad.length > 0 && <Button onClick={() => { setList(bad.map((b) => b.p)); setSaid(null) }}>Back to the {bad.length} refused</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      <SummaryTable label="What happened" density="roomy" stackOnPhone columns={['Product', 'What happened', 'Why']} widths={['44%', '18%', '38%']} align={[undefined, undefined, 'left']} rows={said.map((s) => ({ id: s.p.key, cells: [<span key="n" className="am-two"><b>{s.p.name}</b><em>{code(s.p)}</em></span>, <Tag key="t" tone={s.r.added ? 'positive' : s.r.savedOnly ? 'warning' : 'danger'}>{s.r.added ? 'Added' : s.r.savedOnly ? 'Only in Nexus' : 'Refused'}</Tag>, <span key="y" className="am-sub">{addedWords(s.r, { currency: line.currency })}</span>] }))} />
    </Modal>
  )
  const stockWords = (p: One) => [code(p), p.stock != null && (p.stock > 0 ? `${count(p.stock)} in stock` : 'no stock: shows when it is back')].filter(Boolean).join(' · ')
  const row = (p: One, kid = false) => <li key={p.key} className={`am-pick-row${kid ? ' am-pick-kid' : ''}`}>{name(p, stockWords(p))}{there(p) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Is in it</span> : has(p) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={() => add([p])} aria-label={`Add ${p.name}`}><Plus size={12} aria-hidden /> Add</Button>}</li>
  const family = (p: One) => { const list0 = kids[p.key], n = Array.isArray(list0) ? list0.filter(has).length : 0, all = Array.isArray(list0) && list0.length > 0 && list0.every((k) => has(k) || there(k)); return <li key={p.key} className="am-pick-row"><ToolbarButton icon={open.has(p.key) ? <ChevronDown size={14} /> : <ChevronRight size={14} />} label={`${open.has(p.key) ? 'Close' : 'Open'} ${p.name}`} aria-expanded={open.has(p.key)} onClick={() => flip(p)} />{name(p, `${p.sku ?? ''} · ${p.kids} variations`)}<Tag tone="positive">Can be shown</Tag>{all ? <span className="am-pick-added"><Check size={13} aria-hidden /> {n ? `${n} added` : 'All in it'}</span> : <Go size="xs" busy={list0 === 'reading'} onClick={() => void addAll([p])} aria-label={`Add all of ${p.name}`}><Plus size={12} aria-hidden /> Add all</Go>}</li> }
  const name = (p: One, under?: string) => <><GridDensityProvider value="compact"><Thumbnail src={p.imageUrl ?? null} alt="" /></GridDensityProvider><span className="am-pick-name am-two"><b title={p.name}>{p.name}</b><em>{under ?? code(p)}</em></span></>
  return (
    <Modal className="am-win" open onClose={onClose} size="xl" title="Add products" subtitle={`To ${own?.name ?? line.name}`} footer={<><GoesTo to={test ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!list.length ? 'Pick a product first' : !group ? 'This campaign has no ad group yet' : null} onClick={() => void send()}>Add {list.length || ''} {list.length === 1 ? 'product' : 'products'}</Go></>}>
      <div className="am-col am-gap">
        {!own && (groups?.length ?? 2) > 1 && <Field label="Ad group"><span className="am-w240" title={groups?.find((g) => g.id === group)?.name}><Listbox size="sm" width="100%" value={group} emptyIsPlaceholder placeholder="Reading…" onChange={setGroup} options={(groups ?? []).map((g) => ({ value: g.id, label: g.name }))} /></span></Field>}
        <div className="am-pick">
          <div className="am-pick-l">
            <div className="am-pick-tools"><SegmentedControl size="sm" ariaLabel="From" value={from} onChange={(v) => setFrom(v as 'find')} options={[{ value: 'find', label: 'Find' }, { value: 'type', label: 'Paste' }]} />{from === 'find' ? <><span className="am-pick-find"><Input size="sm" data-autofocus leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or SKU" aria-label="Find a product" /></span><Button size="sm" heldReason={found.list?.length ? null : 'Nothing to add'} onClick={() => void addAll(found.list ?? [])}>Add all</Button></> : <><span className="am-grow" /><Go size="sm" busy={busy} heldReason={typed.trim() ? null : 'Paste something first'} onClick={() => void paste()}>Look them up</Go></>}</div>
            {from === 'type' ? <div className="am-pick-type am-col"><Textarea rows={8} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="One SKU, product number or name on each line" aria-label="SKUs or product numbers" />{notFound.length > 0 && <p className="am-small am-warnword">Not found: {notFound.join(', ')}</p>}</div>
              : found.error ? <div className="am-pick-type"><NotRead what="Your products" why={found.error} /></div> : !found.list ? <Reading rows={5} label="products" />
                : <ul className="am-pick-list">{found.list.flatMap((p) => (p.kids ? [family(p), ...(open.has(p.key) ? (Array.isArray(kids[p.key]) ? (kids[p.key] as One[]).map((k) => row(k, true)) : [<li key={`${p.key}r`} className="am-pick-row am-pick-kid"><span className="am-sub">Reading its variations…</span></li>]) : [])] : [row(p)]))}{!found.list.length && <li className="am-pick-row"><span className="am-sub">No product fits. Type a word of its name or its SKU.</span></li>}</ul>}
          </div>
          <div className="am-pick-r">
            <div className="am-pick-head"><b>{list.length} picked</b><Button size="xs" variant="quiet" heldReason={list.length ? undefined : 'Nothing is picked'} onClick={() => setList([])}><Trash2 size={12} aria-hidden /> Remove all</Button></div>
            <ul className="am-pick-list">{list.map((p) => <li key={p.key} className="am-pick-row">{name(p)}<ToolbarButton icon={<X size={13} />} label={`Remove ${p.name}`} onClick={() => setList((l) => l.filter((x) => x.key !== p.key))} /></li>)}{!list.length && <li className="am-pick-row"><span className="am-sub">Nothing picked yet. Press “Add” beside a product.</span></li>}</ul>
          </div>
        </div>
        <p className="am-check"><Info size={14} aria-hidden /><span>A video for a product: <Tag>Planned</Tag> Amazon gets no video from Nexus yet.</span></p>
      </div>
    </Modal>
  )
}
