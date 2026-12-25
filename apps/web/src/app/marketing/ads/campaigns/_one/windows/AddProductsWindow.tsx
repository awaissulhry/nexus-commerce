'use client'

/** Add products to an ad group of Amazon: find them or paste them at the left, what is picked at the right. Then what Amazon said to each. */
import { useEffect, useState } from 'react'
import { Check, CheckCircle2, Info, Plus, Search, Trash2, X } from 'lucide-react'
import type { AdsManagerCampaignLine, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import { Field, Listbox, Modal, SummaryTable, Thumbnail, ToolbarButton } from '@/design-system/components'
import { Button, Input, SegmentedControl, Tag, Textarea } from '@/design-system/primitives'
import { adsAdd, type AddResult } from '../../../_shared/adsWrite'
import { isTest } from '../../_manager/changes'
import { Go, GoesTo, NotRead, Reading } from '../../_manager/parts'
import { getJson, noteChange } from '../../_manager/read'
import type { Outcome } from '../../_manager/send'
import { isProductNumber } from '../../_manager/small'

interface Found { id: string; sku: string | null; asin?: string | null; name: string | null; imageUrl?: string | null }
interface One { key: string; productId: string | null; sku: string | null; asin: string | null; name: string; imageUrl: string | null }
const oneOf = (p: Found): One => ({ key: p.id, productId: p.id, sku: p.sku, asin: p.asin ?? null, name: p.name || p.sku || p.asin || 'A product', imageUrl: p.imageUrl ?? null })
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
    const stop = new AbortController(), t = window.setTimeout(() => { getJson<{ items: Found[] }>(`/products/search?${new URLSearchParams({ q: q.trim(), limit: '25' })}`, stop.signal).then((x) => setFound({ list: x.items.map(oneOf), error: null })).catch((e: unknown) => { if (!stop.signal.aborted) setFound({ list: null, error: reason(e) }) }) }, 250)
    return () => { stop.abort(); window.clearTimeout(t) }
  }, [q])
  const has = (p: One) => list.some((x) => x.key === p.key), there = (p: One) => inside.has(p.key) || (!!p.sku && inside.has(p.sku)), add = (more: One[]) => setList((l) => [...l, ...more.filter((p) => !l.some((x) => x.key === p.key) && !there(p))])
  const paste = async () => {
    setBusy(true)
    const words = [...new Set(typed.split(/[\n,;\t]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 200), missing: string[] = [], got: One[] = []
    for (const w of words) {
      try { const x = (await getJson<{ items: Found[] }>(`/products/search?${new URLSearchParams({ q: w, limit: '5' })}`)).items, hit = x.find((p) => [p.sku, p.asin, p.name].some((v) => v?.toLowerCase() === w.toLowerCase())) ?? (x.length === 1 ? x[0] : undefined); if (hit) got.push(oneOf(hit)); else if (isProductNumber(w)) got.push({ key: w.toUpperCase(), productId: null, sku: null, asin: w.toUpperCase(), name: w.toUpperCase(), imageUrl: null }); else missing.push(w) } catch { missing.push(w) }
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
    <Modal open onClose={onClose} size="lg" title={[added && `${added} ${test ? 'saved' : 'added'}`, bad.length && `${bad.length} refused`].filter(Boolean).join(', ')} footer={<><span className={`am-check ${bad.length ? 'warn' : 'ok'}`}>{bad.length ? <Info size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}<span>{test ? 'Test mode: nothing went to Amazon.' : 'Amazon looks at a new ad first: that can take a day.'}</span></span><span className="am-grow" />{bad.length > 0 && <Button onClick={() => { setList(bad.map((b) => b.p)); setSaid(null) }}>Back to the {bad.length} refused</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      <SummaryTable label="What happened" density="roomy" stackOnPhone columns={['Product', 'What happened', 'Why']} widths={['44%', '18%', '38%']} align={[undefined, undefined, 'left']} rows={said.map((s) => ({ id: s.p.key, cells: [<span key="n" className="am-two"><b>{s.p.name}</b><em>{code(s.p)}</em></span>, <Tag key="t" tone={s.r.added ? 'positive' : s.r.savedOnly ? 'warning' : 'danger'}>{s.r.added ? 'Added' : s.r.savedOnly ? 'Only in Nexus' : 'Refused'}</Tag>, <span key="y" className="am-sub">{s.r.reason ?? '–'}</span>] }))} />
    </Modal>
  )
  const name = (p: One, under?: string) => <><Thumbnail src={p.imageUrl ?? null} alt="" /><span className="am-pick-name am-two"><b>{p.name}</b><em>{under ?? code(p)}</em></span></>
  return (
    <Modal open onClose={onClose} size="xl" title="Add products" subtitle={`To ${own?.name ?? line.name}`} footer={<><GoesTo to={test ? 'Nexus' : 'Amazon'} /><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!list.length ? 'Pick a product first' : !group ? 'This campaign has no ad group yet' : null} onClick={() => void send()}>Add {list.length || ''} {list.length === 1 ? 'product' : 'products'}</Go></>}>
      <div className="am-col am-gap">
        {!own && (groups?.length ?? 2) > 1 && <Field label="Ad group"><Listbox size="sm" width={260} value={group} emptyIsPlaceholder placeholder="Reading…" onChange={setGroup} options={(groups ?? []).map((g) => ({ value: g.id, label: g.name }))} /></Field>}
        <div className="am-pick">
          <div className="am-pick-l">
            <div className="am-pick-tools"><SegmentedControl size="sm" ariaLabel="From" value={from} onChange={(v) => setFrom(v as 'find')} options={[{ value: 'find', label: 'Find' }, { value: 'type', label: 'Paste' }]} />{from === 'find' ? <><span className="am-pick-find"><Input size="sm" data-autofocus leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, SKU or product number" aria-label="Find a product" /></span><Button size="sm" heldReason={found.list?.length ? null : 'Nothing to add'} onClick={() => add(found.list ?? [])}>Add all</Button></> : <><span className="am-grow" /><Go size="sm" busy={busy} heldReason={typed.trim() ? null : 'Paste something first'} onClick={() => void paste()}>Look them up</Go></>}</div>
            {from === 'type' ? <div className="am-pick-type am-col"><Textarea rows={8} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="One SKU, product number or name on each line" aria-label="SKUs or product numbers" />{notFound.length > 0 && <p className="am-small am-warnword">Not found: {notFound.join(', ')}</p>}</div>
              : found.error ? <div className="am-pick-type"><NotRead what="Your products" why={found.error} /></div> : !found.list ? <Reading rows={5} label="products" />
                : <ul className="am-pick-list">{found.list.map((p) => <li key={p.key} className="am-pick-row">{name(p)}{there(p) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Is in it</span> : has(p) ? <span className="am-pick-added"><Check size={13} aria-hidden /> Added</span> : <Button size="xs" onClick={() => add([p])} aria-label={`Add ${p.name}`}><Plus size={12} aria-hidden /> Add</Button>}</li>)}{!found.list.length && <li className="am-pick-row"><span className="am-sub">No product fits. Type a word of its name or its SKU.</span></li>}</ul>}
          </div>
          <div className="am-pick-r">
            <div className="am-pick-head"><b>{list.length} picked</b><Button size="xs" variant="quiet" heldReason={list.length ? undefined : 'Nothing is picked'} onClick={() => setList([])}><Trash2 size={12} aria-hidden /> Remove all</Button></div>
            <ul className="am-pick-list">{list.map((p) => <li key={p.key} className="am-pick-row">{name(p)}<ToolbarButton icon={<X size={13} />} label={`Remove ${p.name}`} onClick={() => setList((l) => l.filter((x) => x.key !== p.key))} /></li>)}{!list.length && <li className="am-pick-row"><span className="am-sub">Nothing picked yet. Press “Add” at the left.</span></li>}</ul>
          </div>
        </div>
        <p className="am-check"><Info size={14} aria-hidden /><span>A video for a product: <Tag>Planned</Tag> Amazon gets no video from Nexus yet.</span></p>
      </div>
    </Modal>
  )
}
