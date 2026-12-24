'use client'

/** "Make a version": one photo, or many at once, in another shape, with the logo or words on it. Nexus draws it; the originals stay as they are. */
import { useEffect, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { Listbox, Modal } from '@/design-system/components'
import { Button, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { get, picture, send } from '../_lib/api'
import { Press } from '../_parts/Press'
import { Foot, PickFile } from './windows'
import s from './library.module.css'

interface Shape { id: string; name: string; words: string; width: number; height: number }
type Place = 'NE' | 'NW' | 'SE' | 'SW' | 'CENTER'
interface Kit { brand: string; logos: Array<{ name: string; assetId?: string; url: string | null }>; colours: Array<{ name: string; hex: string }>; watermarks: Array<{ id: string; name: string; type: string; config: Record<string, unknown>; enabled: boolean }> }
const PLACES: Array<{ value: Place; label: string }> = [{ value: 'NW', label: 'Top left' }, { value: 'NE', label: 'Top right' }, { value: 'CENTER', label: 'Middle' }, { value: 'SW', label: 'Bottom left' }, { value: 'SE', label: 'Bottom right' }]

export function VersionWindow({ ids, onClose, onDone }: { ids: string[]; onClose(): void; onDone(made: string[], failed: number): void }) {
  const id = ids[0], [ready, setReady] = useState(0)
  const [shapes, setShapes] = useState<Shape[]>([]), [shape, setShape] = useState('white-2000'), [mark, setMark] = useState<'none' | 'logo' | 'band' | 'diagonal'>('none'), [kits, setKits] = useState<Kit[]>([])
  const [logo, setLogo] = useState<{ id: string; name: string } | null>(null), [place, setPlace] = useState<Place>('SE'), [width, setWidth] = useState(18), [text, setText] = useState(''), [ink, setInk] = useState('#ffffff'), [ground, setGround] = useState('#1b2433')
  const [shown, setShown] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [pick, setPick] = useState(false)
  useEffect(() => { void get<{ shapes: Shape[] }>('/library/shapes').then(a => { if (a.data) setShapes(a.data.shapes) })
    // The logos and the kept marks of the brand kits; without the right to see them the page still works.
    void get<{ brands: Array<{ brand: string; hasKit: boolean }> }>('/brand').then(async a => { const all = await Promise.all((a.data?.brands ?? []).filter(b => b.hasKit).slice(0, 6).map(b => get<Kit>(`/brand/kit/${encodeURIComponent(b.brand)}`))); const kits = all.flatMap(k => (k.data ? [k.data] : [])); setKits(kits); const first = kits.flatMap(k => k.logos).find(l => l.assetId); if (first) setLogo(l => l ?? { id: first.assetId!, name: first.name }) }) }, [])
  const body = { shape, mark: mark === 'logo' ? (logo ? { kind: 'logo', file: logo.id, place, width, strength: 100 } : null) : mark === 'band' && text.trim() ? { kind: 'band', text, place: place.startsWith('N') ? 'top' : 'bottom', color: ink, ground } : mark === 'diagonal' && text.trim() ? { kind: 'diagonal', text, color: ink, strength: 35 } : null }, ask = JSON.stringify(body)
  useEffect(() => { const stop = new AbortController(), t = window.setTimeout(() => { setBusy(true); picture(`/library/files/${encodeURIComponent(id)}/version-preview`, JSON.parse(ask), stop.signal).then(a => { setBusy(false); if (a.data) { setError(null); setShown(old => { if (old) URL.revokeObjectURL(old); return a.data }) } else setError(a.error) }, () => undefined) }, 350); return () => { window.clearTimeout(t); stop.abort() } }, [id, ask])
  const save = async () => {
    const made: string[] = []; let failed: string | null = null; setBusy(true)
    for (const one of ids) { const a = await send<{ id: string }>('POST', `/library/files/${encodeURIComponent(one)}/version`, body); if (a.error !== null) failed = a.error; else made.push(a.data.id); setReady(made.length) }
    setBusy(false); if (made.length) onDone(made, ids.length - made.length); else setError(failed)
  }
  const logos = kits.flatMap(k => k.logos.filter(l => l.assetId).map(l => ({ value: l.assetId!, label: `${l.name} · ${k.brand}` }))), kept = kits.flatMap(k => k.watermarks.filter(w => w.enabled))
  const useKept = (w: Kit['watermarks'][number]) => { const c = w.config as { text?: string; position?: string; color?: string; bgColor?: string; widthPct?: number }; if (w.type === 'overlay_band') { setMark('band'); setText(c.text ?? ''); setPlace(c.position === 'top' ? 'NW' : 'SW'); setInk(c.color ?? '#ffffff'); setGround(c.bgColor ?? '#1b2433') } else if (w.type === 'diagonal_text') { setMark('diagonal'); setText(c.text ?? ''); setInk(c.color ?? '#ffffff') } else { setMark('logo'); setPlace(w.type === 'badge' ? 'CENTER' : ((c.position as Place) ?? 'SE')); setWidth(Math.min(50, Math.max(5, c.widthPct ?? 18))) } }
  if (pick) return <Modal open onClose={() => setPick(false)} size="xl" title="Choose the logo"><PickFile onPick={t => { setLogo({ id: t.id, name: t.name }); setPick(false) }} /></Modal>
  return <Modal open onClose={onClose} size="xl" title={ids.length > 1 ? `Make a version of ${ids.length} photos` : 'Make a version'} subtitle={ids.length > 1 ? 'You see the first one. All get the same. The originals stay as they are.' : 'The original stays as it is.'} footer={<Foot busy={busy} onClose={onClose} left={ids.length > 1 && busy && ready ? `${ready} of ${ids.length} ready` : null}><Button variant="primary" heldReason={busy ? 'Drawing…' : error ?? null} onClick={() => void save()}>Save to the library</Button></Foot>}>
    <div className={s.version}>
      <div className={s.form}>
        <h3>Shape</h3><ul className={s.shapes}>{shapes.map(x => <li key={x.id} data-on={shape === x.id || undefined}><Press aria-pressed={shape === x.id} onClick={() => setShape(x.id)}><span className={s.shapeLine}><i style={x.width ? { aspectRatio: `${x.width} / ${x.height}` } : undefined} data-tall={x.height > x.width || undefined} /><span><b>{x.name}</b><small>{x.words}</small></span></span></Press></li>)}</ul>
        <h3>On the picture</h3><SegmentedControl size="sm" ariaLabel="On the picture" value={mark} onChange={v => setMark(v as typeof mark)} options={[{ value: 'none', label: 'Nothing' }, { value: 'logo', label: 'Logo' }, { value: 'band', label: 'Text band' }, { value: 'diagonal', label: 'Text across' }]} />
        {mark === 'logo' && <div className={s.sizeRow}>{logos.length ? <Listbox size="sm" width="auto" ariaLabel="Logo" value={logo?.id ?? ''} onChange={v => setLogo({ id: v, name: logos.find(l => l.value === v)?.label ?? '' })} options={logo && !logos.some(l => l.value === logo.id) ? [{ value: logo.id, label: logo.name }, ...logos] : logos} /> : null}<Button size="sm" variant="secondary" onClick={() => setPick(true)}><ImagePlus size={14} aria-hidden />{logo ? 'Another one' : 'Choose a logo'}</Button><Listbox size="sm" width="auto" ariaLabel="Place" value={place} onChange={v => setPlace(v as Place)} options={PLACES} /><Listbox size="sm" width="auto" ariaLabel="Size" value={String(width)} onChange={v => setWidth(Number(v))} options={[10, 18, 26, 36, 50].concat([10, 18, 26, 36, 50].includes(width) ? [] : [width]).map(n => ({ value: String(n), label: `${n} % wide` }))} /></div>}
        {(mark === 'band' || mark === 'diagonal') && <div className={s.sizeRow}><Input size="sm" aria-label="Text" placeholder="Write the text" value={text} maxLength={mark === 'band' ? 120 : 40} onChange={e => setText(e.target.value)} />{mark === 'band' && <Listbox size="sm" width="auto" ariaLabel="Place" value={place.startsWith('N') ? 'NW' : 'SW'} onChange={v => setPlace(v as Place)} options={[{ value: 'NW', label: 'Top' }, { value: 'SW', label: 'Bottom' }]} />}<Input size="sm" fieldClassName={s.hex} aria-label="Colour of the text" value={ink} onChange={e => setInk(e.target.value)} />{mark === 'band' && <Input size="sm" fieldClassName={s.hex} aria-label="Colour of the band" value={ground} onChange={e => setGround(e.target.value)} />}</div>}
        {kept.length > 0 && <><h3>From the brand kit</h3><div className={s.quick}>{kept.map(w => <Button key={w.id} size="xs" variant="secondary" onClick={() => useKept(w)}>{w.name}</Button>)}</div></>}
      </div>
      <figure className={s.versionShown} aria-busy={busy || undefined}>{error ? <p className={s.wrong} role="alert">{error}</p> : shown ? <img src={shown} alt="How the version looks" /> : <Skeleton height={320} radius={10} />}</figure>
    </div>
  </Modal>
}
