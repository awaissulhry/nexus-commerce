'use client'

/** The windows of the A+ editor and its list: a picture with its alt text, products, module kinds, versions, a pattern, a new document. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Plus, RotateCcw, Search, Sparkles, X } from 'lucide-react'
import { Field, Listbox, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, SegmentedControl, Skeleton, Tag, Textarea, ToolbarButton } from '@/design-system/primitives'
import { get, query } from '../_lib/api'
import { dayWords, languageName, pixelWords, plural } from '../_lib/words'
import { Picture, Press } from '../_parts/Press'
import { Foot, PickFile, useSend } from '../_library/windows'
import type { FileView } from '../_library/model'
import { AmazonPage } from './Preview'
import { Sketch } from './Sketch'
import { fieldWords, pictureKey, picturesOf, pictureUrl, readAt, writeAt, type AplusKind, type DocView, type Json, type Kind, type Market, type Module, type PictureInfo, type Without } from './model'
import type { OpenDoc } from './useDoc'
import s from './aplus.module.css'

/** The pictures of one module: choose, read the alt text, write it. A choice stands on the page at once. */
export function PictureWindow({ open, kind, module, path, payload, held, onPath, onChange, onClose }: { open: OpenDoc; kind: Kind | undefined; module: number; path: string; payload: Record<string, Json>; held: string | null; onPath(path: string): void; onChange(payload: Record<string, Json>, tag: string | null): void; onClose(): void }) {
  const doc = open.doc!, all = picturesOf(kind?.fields ?? [], payload), here = all.find(p => p.path === path), value = (readAt(payload, path) ?? {}) as Record<string, Json>, url = pictureUrl(value, open.pictures), key = pictureKey(value), info = key ? open.pictures[key] : undefined, alt = String(value.altText ?? ''), slot = here?.slot, foreign = doc.language !== 'en'
  const { busy, error, run } = useSend(), [says, setSays] = useState(''), [pick, setPick] = useState(!url), box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { setSays(''); setPick(!url) }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  const put = (next: Record<string, Json>, tag: string | null = null) => onChange(writeAt(payload, path, next), tag)
  const take = async (id: string, tile: { url: string; width: number | null; height: number | null; name: string }) => {
    open.addPicture(id, { url: tile.url, width: tile.width, height: tile.height, name: tile.name })
    // The words belong to the picture: the library's alt text comes with it, an old one never stays under another photo.
    const file = await get<FileView>(`/library/files/${encodeURIComponent(id)}`), words = file.data?.alt[doc.language] ?? ''
    put({ altText: words, assetId: id }); setPick(false); window.setTimeout(() => box.current?.focus(), 60)
  }
  const write = async () => { const near = Object.values((readAt(payload, path.split('.').slice(0, -1).join('.')) ?? payload) as object).flatMap(v => (typeof (v as { value?: unknown })?.value === 'string' ? [(v as { value: string }).value] : [])).join('. '); const r = await run<{ text: string; english: string }>('POST', `${open.path}/alt-text`, { name: info?.name, words: near.slice(0, 2000) || undefined }); if (r) { put({ ...value, altText: r.text }); setSays(r.english) } }
  const name = (p: string) => { const at = all.findIndex(x => x.path === p); return all.length > 1 ? `Picture ${at + 1}` : fieldWords(all[at]?.name ?? 'image') }
  return <Modal open onClose={onClose} size="xl" title={`${here ? fieldWords(here.name) : 'Picture'}${all.length > 1 ? ` · ${all.findIndex(p => p.path === path) + 1} of ${all.length}` : ''}`} subtitle={slot ? `Amazon needs ${slot.minWidth} × ${slot.minHeight} px or more. A bigger one is cut to the middle.` : undefined} footer={<><span className={s.grow} /><Button variant="primary" onClick={onClose}>Done</Button></>}>
    {all.length > 1 && <div className={s.pictureTabs}>{all.map(p => { const v = p.value, u = pictureUrl(v, open.pictures); return <Press key={p.path} className={s.pictureTab} aria-pressed={p.path === path} aria-label={`${name(p.path)}${u ? (String(v.altText ?? '').trim() ? '' : ', no alt text') : ', empty'}`} onClick={() => onPath(p.path)}><span className={s.pictureThumb} data-open={!u || !String(v.altText ?? '').trim() || undefined}>{u ? <Picture source={{ url: u }} px={120} /> : <ImagePlus size={16} aria-hidden />}</span></Press> })}</div>}
    <div className={s.pictureNow}>
      <div className={s.pictureBig} style={slot ? { aspectRatio: `${slot.minWidth} / ${slot.minHeight}` } : undefined}>{url ? <Picture source={{ url }} px={700} alt={alt} /> : <ImagePlus size={24} aria-hidden />}</div>
      <div className={s.form}>
        <div className={s.row}><Button size="sm" variant={url ? 'secondary' : 'primary'} onClick={() => setPick(x => !x)}><ImagePlus size={14} aria-hidden />{url ? 'Another picture' : 'Choose a picture'}</Button>{url && <Button size="sm" variant="quiet" onClick={() => { put({ altText: '' }); setPick(true) }}><X size={14} aria-hidden />Take it out</Button>}</div>
        {info && <span className={s.muted}>{info.name} · {pixelWords(info.width, info.height)}</span>}
        <Field label={`Alt text in ${languageName(doc.language)}`} hint="Words for people who cannot see the picture. Amazon refuses a picture without them."><Textarea ref={box} rows={2} honourRows lang={doc.language} limit={100} value={alt} placeholder="No text yet" onChange={event => { setSays(''); put({ ...value, altText: event.target.value }, `alt:${module}:${path}`) }} /></Field>
        {foreign && says && <span className={s.sendEn}>English: {says}</span>}
        <div className={s.row}><Button size="sm" variant="tonal" heldReason={held ?? (busy ? 'Writing…' : !url ? 'Choose a picture first.' : null)} onClick={() => void write()}><Sparkles size={14} aria-hidden />Write it with AI</Button>{held && <span className={s.muted}>{held}</span>}</div>
        {error && <p className={s.wrong} role="alert">{error}</p>}
      </div>
    </div>
    {pick && <PickFile big={slot ? { width: slot.minWidth, height: slot.minHeight } : undefined} not={typeof value.assetId === 'string' ? value.assetId : undefined} onPick={t => void take(t.id, t)} />}
  </Modal>
}

export function KindsWindow({ kinds, tier, full, onClose, onPick }: { kinds: readonly Kind[]; tier: Kind['tier'] | null; full: string | null; onClose(): void; onPick(type: string): void }) {
  const [show, setShow] = useState<Kind['tier']>(tier === 'PREMIUM' ? 'PREMIUM' : 'STANDARD'), mixed = tier && tier !== show ? `This page has ${tier === 'PREMIUM' ? 'Premium' : 'Standard'} modules. Amazon does not mix them.` : null
  return <Modal open onClose={onClose} size="xl" title="Add a module" subtitle={show === 'PREMIUM' ? 'Premium modules are for accounts that Amazon has let in. Amazon says no to others.' : undefined}>
    <div className={s.form}><div className={s.row}><SegmentedControl size="sm" ariaLabel="Kind of page" value={show} onChange={v => setShow(v as Kind['tier'])} options={(['STANDARD', 'PREMIUM'] as const).map(t => ({ value: t, label: `${t === 'PREMIUM' ? 'Premium' : 'Standard'} ${kinds.filter(k => k.tier === t).length}` }))} /></div>
      {(full ?? mixed) && <p className={s.muted}>{full ?? mixed}</p>}
      <div className={s.kinds}>{kinds.filter(k => k.tier === show).map(k => <Press key={k.type} className={s.kind} heldReason={full ?? mixed} onClick={() => onPick(k.type)}><span><Sketch type={k.type} /><b>{k.name}</b></span></Press>)}</div></div>
  </Modal>
}

interface Choice { productId: string; name: string; sku: string; photo: string | null; asins: string[]; on: string | null }
export function ProductsWindow({ base, doc, asins, story, onClose, onDone }: { base: string; doc: DocView; asins: string[]; story: boolean; onClose(): void; onDone(asins: string[]): void }) {
  const [text, setText] = useState(''), [list, setList] = useState<Choice[] | null>(null), [error, setError] = useState<string | null>(null), [picked, setPicked] = useState(() => new Set(asins)), [typed, setTyped] = useState(''), word = story ? 'Brand Story' : 'A+ content'
  useEffect(() => { const stop = new AbortController(), t = window.setTimeout(() => { get<{ products: Choice[] }>(query(`${base}/products`, { market: doc.market, q: text }), stop.signal).then(a => { if (a.data) { setList(a.data.products); setError(null) } else setError(a.error) }, () => undefined) }, text ? 220 : 0); return () => { window.clearTimeout(t); stop.abort() } }, [base, doc.market, text])
  const flip = (set: string[]) => setPicked(old => { const next = new Set(old), all = set.every(a => next.has(a)); for (const a of set) if (all) next.delete(a); else next.add(a); return next })
  const codes = [...new Set(typed.toUpperCase().match(/\b[A-Z0-9]{10}\b/g) ?? [])], fresh = codes.filter(c => !picked.has(c)), shown = (list ?? []).flatMap(p => p.asins)
  return <Modal open onClose={onClose} size="lg" title="Which products show it?" subtitle={`Products on Amazon ${doc.marketName}. A product shows one ${word}: this one takes the place of the other.`} footer={<Foot busy={false} onClose={onClose} left={plural(picked.size, 'ASIN')}><Button variant="primary" onClick={() => onDone([...picked])}>Use {plural(picked.size, 'ASIN')}</Button></Foot>}>
    <div className={s.form}><Input data-autofocus type="search" aria-label="Find a product" placeholder="Find by name, SKU or ASIN …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={event => setText(event.target.value)} />
      <div className={s.row}><Button size="xs" variant="secondary" heldReason={shown.length ? null : 'No product fits.'} onClick={() => setPicked(p => new Set([...p, ...shown]))}>Tick all {list?.length ?? ''}</Button><Button size="xs" variant="quiet" onClick={() => setPicked(p => new Set([...p].filter(a => !shown.includes(a))))}>Untick all</Button></div>
      {error && <p className={s.wrong} role="alert">{error}</p>}
      {!list ? !error && <Skeleton height={220} radius={8} /> : <ul className={s.choices}>{list.map(p => { const n = p.asins.filter(a => picked.has(a)).length; return <li key={p.productId}><Checkbox checked={n === p.asins.length && n > 0} ref={box => { if (box) box.indeterminate = n > 0 && n < p.asins.length }} onChange={() => flip(p.asins)} aria-label={`Tick ${p.name}`} /><Press tabIndex={-1} onClick={() => flip(p.asins)}><span className={s.choice}><span className={s.asinShot}><Picture source={{ url: p.photo }} px={64} /></span><span className={s.asinWords}><b title={p.name}>{p.name}</b><small>{n && n < p.asins.length ? `${n} of ` : ''}{plural(p.asins.length, 'ASIN')}{p.on && p.on !== doc.name ? ` · shows “${p.on}” now` : ''}</small></span></span></Press></li> })}{!list.length && <li className={s.muted}>No product with an ASIN in {doc.marketName} fits.</li>}</ul>}
      <Field label="Or write ASINs" hint="Any text with ASINs in it: Nexus takes them out."><Textarea rows={2} honourRows value={typed} onChange={event => setTyped(event.target.value)} /></Field>
      {codes.length > 0 && <div><Button size="sm" variant="secondary" heldReason={fresh.length ? null : 'They are all ticked already.'} onClick={() => { setPicked(p => new Set([...p, ...fresh])); setTyped('') }}><Plus size={13} aria-hidden />Add {plural(fresh.length, 'ASIN')}</Button></div>}
    </div>
  </Modal>
}

interface Version { id: string; number: number; reason: string; name: string; modules: number; asins: number | null; at: string }
const WHY: Record<string, string> = { live: 'Live at Amazon', pre_submit: 'Sent to Amazon', pre_rollback: 'Before a change', manual_save: 'Kept by hand' }
export function VersionsWindow({ open, kinds, story, onClose, onBack }: { open: OpenDoc; kinds: readonly Kind[]; story: boolean; onClose(): void; onBack(doc: DocView): void }) {
  const doc = open.doc!, base = `${open.path}/versions`, [list, setList] = useState<Version[] | null>(null), [on, setOn] = useState<string | null>(null), [seen, setSeen] = useState<{ id: string; modules: Module[]; pictures: Record<string, PictureInfo> } | null>(null), [error, setError] = useState<string | null>(null), { busy, error: wrong, run } = useSend(), narrow = useNarrow()
  const read = () => void get<{ versions: Version[] }>(base).then(a => { if (a.data) { setList(a.data.versions); setOn(o => o ?? a.data!.versions[0]?.id ?? null) } else setError(a.error) })
  useEffect(read, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!on) return; const stop = new AbortController(); get<{ modules: Module[]; pictures?: Record<string, PictureInfo> }>(`${base}/${encodeURIComponent(on)}`, stop.signal).then(a => { if (a.data) setSeen({ id: on, modules: a.data.modules, pictures: { ...open.pictures, ...a.data.pictures } }); else setError(a.error) }, () => undefined); return () => stop.abort() }, [base, on]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Modal open onClose={onClose} size="xl" title="Versions" subtitle={`${doc.name} · ${doc.marketName}`} footer={<Foot busy={busy} onClose={onClose} left={<Button size="sm" variant="secondary" onClick={() => void run('POST', base).then(r => { if (r) read() })}><Plus size={14} aria-hidden />Keep the one of now</Button>}><Button variant="primary" heldReason={busy ? 'Working…' : seen ? null : 'Choose a version first.'} onClick={() => void run<DocView>('POST', `${base}/${encodeURIComponent(on!)}/restore`).then(r => { if (r) onBack(r) })}><RotateCcw size={14} aria-hidden />Make it the draft</Button></Foot>}>
    {(error ?? wrong) && <p className={s.wrong} role="alert">{error ?? wrong}</p>}
    {!list ? !error && <Skeleton height={260} radius={8} /> : !list.length ? <p className={s.muted}>There is no older version yet. Nexus keeps one each time you send, and each time Amazon shows a new one.</p> : <div className={s.versions}>
      <ul>{list.map(v => <li key={v.id} data-on={v.id === on || undefined}><Press aria-pressed={v.id === on} onClick={() => setOn(v.id)}><span className={s.versionLine}><b>{WHY[v.reason] ?? 'Kept'}</b><small>{dayWords(v.at)} · {plural(v.modules, 'module')}{v.asins !== null && ` · ${plural(v.asins, 'ASIN')}`}</small></span></Press></li>)}</ul>
      {!narrow && <div className={s.versionPage}>{seen ? <div className={s.half}><AmazonPage kinds={kinds} modules={seen.modules} pictures={seen.pictures} language={doc.language} story={story} /></div> : <Skeleton height={260} radius={8} />}</div>}
    </div>}
  </Modal>
}

export function PatternWindow({ path, name: first, onClose, onDone }: { path: string; name: string; onClose(): void; onDone(name: string): void }) {
  const [name, setName] = useState(first.slice(0, 60)), { busy, error, run } = useSend(), save = async () => { const r = await run('POST', `${path}/pattern`, { name: name.trim() }); if (r) onDone(name.trim()) }
  return <Modal open onClose={onClose} size="sm" sheet title="Keep as pattern" subtitle="The next page starts from these modules, with their texts and pictures." footer={<Foot busy={busy} onClose={onClose}><Button variant="primary" heldReason={busy ? 'Working…' : name.trim() ? null : 'Give it a name.'} onClick={() => void save()}>Keep it</Button></Foot>}>
    <form className={s.form} onSubmit={event => { event.preventDefault(); void save() }}><Field label="Name"><Input data-autofocus value={name} maxLength={100} onChange={event => setName(event.target.value)} /></Field>{error && <p className={s.wrong} role="alert">{error}</p>}</form>
  </Modal>
}

interface Patterns { ready: Array<{ id: string; name: string; words: string; types: string[] }>; kept: Array<{ id: string; name: string; types: string[] }> }
/** A new document: the country, the product, then one press on a pattern makes it and opens it. */
export function NewWindow({ kind, markets, brands, product, onClose, onMade }: { kind: AplusKind; markets: readonly Market[]; brands: readonly string[]; product: Without | null; onClose(): void; onMade(doc: DocView): void }) {
  const base = kind === 'aplus' ? '/aplus' : '/story', story = kind === 'story', here = product ? markets.filter(m => product.markets.includes(m.code)) : markets
  const [market, setMarket] = useState(here[0]?.code ?? markets[0]?.code ?? ''), [found, setFound] = useState<Choice[] | null>(null), [text, setText] = useState(''), [chosen, setChosen] = useState<{ id: string; name: string } | null>(product ? { id: product.productId, name: product.name } : null), [brand, setBrand] = useState(brands[0] ?? ''), [patterns, setPatterns] = useState<Patterns | null>(null), { busy, error, run } = useSend()
  useEffect(() => { void get<Patterns>(`${base}/patterns`).then(a => { if (a.data) setPatterns(a.data) }) }, [base])
  useEffect(() => { if (story || chosen || !market) return; const stop = new AbortController(), t = window.setTimeout(() => { get<{ products: Choice[] }>(query(`${base}/products`, { market, q: text }), stop.signal).then(a => { if (a.data) setFound(a.data.products) }, () => undefined) }, text ? 220 : 0); return () => { window.clearTimeout(t); stop.abort() } }, [story, chosen, base, market, text])
  const make = async (from: { pattern?: string; copyOf?: string }) => { const r = await run<DocView>('POST', `${base}/docs`, { market, ...(story ? { brand: brand || null } : chosen ? { productId: chosen.id } : {}), ...from }); if (r) onMade(r) }
  const held = busy ? 'Making it…' : !story && !chosen ? 'Choose the product first.' : null
  const dropPattern = async (id: string) => { const r = await run('DELETE', `${base}/patterns/${encodeURIComponent(id)}`); if (r) setPatterns(p => p && { ...p, kept: p.kept.filter(x => x.id !== id) }) }
  const sorted = useMemo(() => (found ?? []).slice().sort((a, b) => Number(!!a.on) - Number(!!b.on)), [found])
  return <Modal open onClose={onClose} size="xl" title={story ? 'New Brand Story' : 'New A+ content'} subtitle={chosen && !story ? chosen.name : undefined}>
    <div className={s.form}>
      <div className={s.row}><Listbox size="sm" width="auto" ariaLabel="Country" value={market} onChange={setMarket} options={here.map(m => ({ value: m.code, label: `Amazon ${m.name}` }))} />
        {story ? brands.length > 0 && <Listbox size="sm" width="auto" ariaLabel="Brand" value={brand} onChange={setBrand} options={brands.map(b => ({ value: b, label: b }))} /> : chosen && !product && <Button size="sm" variant="secondary" onClick={() => setChosen(null)}><X size={13} aria-hidden />Another product</Button>}</div>
      {story && <p className={s.muted}>It will stand on every product of {brand || 'the brand'} in this country. You can change that before you send it.</p>}
      {!story && !chosen && <><h3>1. For which product?</h3><Input data-autofocus size="sm" type="search" aria-label="Find a product" placeholder="Find by name, SKU or ASIN …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={event => setText(event.target.value)} />
        {!found ? <Skeleton height={180} radius={8} /> : <ul className={s.choices}>{sorted.map(p => <li key={p.productId}><Press onClick={() => setChosen({ id: p.productId, name: p.name })}><span className={s.choice}><span className={s.asinShot}><Picture source={{ url: p.photo }} px={64} /></span><span className={s.asinWords}><b title={p.name}>{p.name}</b><small>{plural(p.asins.length, 'ASIN')}</small></span>{p.on ? <Pill tone="neutral">Has one</Pill> : null}</span></Press></li>)}{!sorted.length && <li className={s.muted}>No product with an ASIN there fits.</li>}</ul>}</>}
      {(story || chosen) && <>
        <h3>{story || product ? 'Start from' : '2. Start from'}</h3>
        {!patterns ? <Skeleton height={120} radius={8} /> : <div className={s.patterns}>
          {product?.like && !story && <Press className={s.pattern} heldReason={held} onClick={() => void make({ copyOf: product.like!.id })}><span><b>The one of {product.like.name}</b><small>All its modules, texts and pictures. Then change what is different.</small></span></Press>}
          {[...patterns.kept.map(p => ({ ...p, words: 'Your own pattern', mine: true })), ...patterns.ready.map(p => ({ ...p, mine: false }))].map(p => <div className={s.patternBox} key={p.id}><Press className={s.pattern} heldReason={held} onClick={() => void make({ pattern: p.id })}><span><span className={s.patternRow}>{p.types.slice(0, 5).map((t, i) => <Sketch key={i} type={t} />)}</span><b>{p.name}</b><small>{p.words}</small></span></Press>{p.mine && <span className={s.patternDrop}><ToolbarButton icon={<X size={13} />} label={`Delete the pattern ${p.name}`} onClick={() => void dropPattern(p.id)} /></span>}</div>)}
          <Press className={s.pattern} heldReason={held} onClick={() => void make({})}><span><b>An empty page</b><small>You add the modules one by one.</small></span></Press>
        </div>}
      </>}
      {error && <p className={s.wrong} role="alert">{error}</p>}
    </div>
  </Modal>
}
export const Premium = () => <Tag tone="info">Premium</Tag>
