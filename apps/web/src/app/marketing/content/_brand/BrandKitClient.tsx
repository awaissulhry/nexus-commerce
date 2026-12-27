'use client'

/** Content › Brand kit: how the brand looks and speaks. The AI, the A+ editor and the checks read this page. It saves by itself. */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CheckCircle2, FlaskConical, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Banner, Listbox, useNarrow } from '@/design-system/components'
import { Button, Input, Pill, SegmentedControl, Skeleton, Textarea, Toggle, ToolbarButton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { get, send } from '../_lib/api'
import { clock, dayWords, languageName } from '../_lib/words'
import { Picture, Press } from '../_parts/Press'
import { useUndo } from '../_parts/useUndo'
import touch from '../_parts/press.module.css'
import { ColourWindow, FollowWindow, FontWindow, LogoWindow, MarkWindow, VoiceWindow, WordWindow } from './windows'
import { followHref, MARKS, together, withChange, type AvoidWord, type Brand, type Follow, type Kit, type KitChange, type Mark, type UseWord, type Word } from './model'
import s from './brand.module.css'

type Open = { what: 'logo' | 'colour' | 'font'; at: number | null } | { what: 'word'; kind: Word['kind']; word: Word | null } | { what: 'mark'; mark: Mark | null } | { what: 'voice' } | { what: 'follow'; line: Follow } | null

export function BrandKitClient() {
  const { status } = useAuth(), narrow = useNarrow(), params = useSearchParams(), { done, failed, say } = useUndo()
  const [brands, setBrands] = useState<Brand[] | null>(null), [brand, setBrand] = useState(params?.get('brand') ?? ''), [kit, setKit] = useState<Kit | null>(null), [follow, setFollow] = useState<Follow[] | null>(null), [error, setError] = useState<string | null>(null), [language, setLanguage] = useState('it'), [open, setOpen] = useState<Open>(null), [state, setState] = useState<'saved' | 'waits' | 'saves' | 'failed'>('saved'), [savedAt, setSavedAt] = useState<string | null>(null), [reading, setReading] = useState(false)
  const waits = useRef<KitChange | null>(null), timer = useRef<number | null>(null), running = useRef<Promise<void> | null>(null), asked = useRef('')
  const base = `/brand/kit/${encodeURIComponent(brand)}`
  const checks = useCallback(async (of: string) => { const a = await get<{ lines: Follow[] }>(`/brand/kit/${encodeURIComponent(of)}/follows`); if (asked.current === of) setFollow(a.data?.lines ?? null) }, [])
  const load = useCallback(async (of: string) => { asked.current = of; setKit(null); setFollow(null); const a = await get<Kit>(`/brand/kit/${encodeURIComponent(of)}`); if (asked.current !== of) return; if (a.data) { const k = a.data; setKit(k); setSavedAt(k.savedAt); setError(null); setLanguage(l => (k.languages.includes(l) || l === 'all' ? l : k.languages[0] ?? 'en')); void checks(of) } else setError(a.error) }, [checks])
  useEffect(() => { if (status !== 'authed') return; void get<{ brands: Brand[] }>('/brand').then(a => { if (a.data) { setBrands(a.data.brands); setBrand(b => b || a.data!.brands[0]?.brand || '') } else setError(a.error) }) }, [status])
  useEffect(() => { if (status !== 'authed' || !brand) return; void load(brand); const q = new URLSearchParams(window.location.search); if (q.get('brand') !== brand) { q.set('brand', brand); window.history.replaceState(window.history.state, '', `${window.location.pathname}?${q}`) } }, [status, brand, load])

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null }
    if (running.current) { await running.current; return flush() }
    const what = waits.current; if (!what) return
    waits.current = null; setState('saves')
    running.current = send<{ savedAt: string }>('PUT', base, what).then(a => { if (a.data) { setSavedAt(a.data.savedAt); setState(waits.current ? 'waits' : 'saved'); setKit(k => k && { ...k, exists: true }); setBrands(all => all?.map(b => (b.brand === brand ? { ...b, hasKit: true, name: what.name?.trim() || b.name } : b)) ?? null); void checks(brand) } else { waits.current = together(what, waits.current ?? {}); setState('failed'); failed(a.error) } })
    await running.current; running.current = null
  }, [base, brand, checks, failed])
  const change = useCallback((next: KitChange, soon = false) => { setKit(k => k && withChange(k, next)); waits.current = together(waits.current ?? {}, next); setState('waits'); if (timer.current !== null) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), soon ? 0 : 900) }, [flush])
  useEffect(() => { const leave = () => { if (waits.current) void send('PUT', base, waits.current, { keepalive: true }) }; window.addEventListener('pagehide', leave); return () => { window.removeEventListener('pagehide', leave); if (waits.current) void send('PUT', base, waits.current) ; waits.current = null } }, [base])
  /** A list of the kit (logos, colours, fonts) with one changed: said with its Undo. */
  const put = <K extends 'logos' | 'colours' | 'fonts'>(key: K, next: Kit[K], words: string) => { const before = kit![key]; change({ [key]: next } as KitChange, true); done(words, async () => { change({ [key]: before } as KitChange, true); return null }); setOpen(null) }
  const readWords = async () => { const a = await get<Kit>(base); if (a.data && asked.current === brand) { setKit(k => k && { ...k, words: a.data!.words, watermarks: a.data!.watermarks }); void checks(brand) } }
  const dropWord = async (w: Word) => { const a = await send<{ undo: unknown }>('DELETE', `/brand/words/${encodeURIComponent(w.id)}`); if (a.error !== null) { failed(a.error); return } setOpen(null); void readWords(); done(`“${w.kind === 'USE' ? w.say : w.word}” is out of the list.`, async () => { const back = await send('POST', '/brand/words/restore', { undo: a.data.undo }); void readWords(); return back.error }) }
  const dropKit = async () => { await flush(); const a = await send<{ undo: unknown }>('DELETE', base); if (a.error !== null) { failed(a.error); return } void load(brand); setBrands(all => all?.map(b => (b.brand === brand ? { ...b, hasKit: false } : b)) ?? null); done('The kit is gone. Its voice and its words stay.', async () => { const back = await send('POST', `${base}/restore`, { undo: a.data.undo }); void load(brand); return back.error }) }
  const readAgain = async () => { setReading(true); const r = await fetch(`${getBackendUrl()}/api/brand-brain/ingest`, { method: 'POST' }).catch(() => null); setReading(false); if (r?.ok) { void load(brand); say('The texts of your brands are read again.', 'success') } else failed('The texts could not be read. Try again.') }
  const copy = (hex: string) => void navigator.clipboard.writeText(hex).then(() => say(`${hex} is copied.`, 'success'), () => failed('The colour could not be copied.'))
  const show = (line: Follow) => { if (line.link?.kind === 'here') document.getElementById(`kit-${line.link.part}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); else setOpen({ what: 'follow', line }) }

  const uses = (kit?.words ?? []).filter((w): w is UseWord => w.kind === 'USE' && w.language === language), avoids = (kit?.words ?? []).filter((w): w is AvoidWord => w.kind === 'AVOID' && w.language === language), voice = kit?.voices[language], small = narrow ? 'md' as const : 'sm' as const, code = language.toUpperCase()
  const add = (label: string, onClick: () => void, icon = <Plus size={14} aria-hidden />) => <Button size={small} touch={narrow} variant="secondary" onClick={onClick}>{icon}{label}</Button>
  const actions = kit && <>
    <span className={s.muted} role="status">{state === 'failed' ? <Button size="xs" variant="danger-outline" onClick={() => void flush()}>Not saved. Try again</Button> : state !== 'saved' ? 'Saving…' : savedAt ? `Saved ${new Date(savedAt).toDateString() === new Date().toDateString() ? clock(savedAt) : dayWords(savedAt)}` : ''}</span>
    <Listbox size={small} width="auto" ariaLabel="Brand" value={brand} onChange={next => void flush().then(() => setBrand(next))} options={(brands ?? []).map(b => ({ value: b.brand, label: b.hasKit ? (b.brand === brand ? `Brand: ${kit.name || b.name}` : b.name) : `${b.name} · no kit yet` }))} />
    <Button size={small} touch={narrow} variant="secondary" heldReason={kit.voiceTest} onClick={() => void flush().then(() => setOpen({ what: 'voice' }))}><FlaskConical size={15} aria-hidden />Test the voice</Button>
  </>
  return <AreaPage title="Brand kit" kind="sheet" actions={actions || undefined}>
    <div className={s.page} data-content-fill=""><PageMark is="blue-states" />
      {narrow && actions && <div className={s.phoneTop}>{actions}</div>}
      {error && <div className={s.line}><Banner tone="danger" title="The brand kit could not be read." action={<Button size="sm" onClick={() => (brand ? void load(brand) : window.location.reload())}>Try again</Button>}>{error}</Banner></div>}
      {brands && !brands.length && <div className={s.line}><Banner tone="info" title="There is no brand yet.">Give a product a brand first. Then its kit starts here.</Banner></div>}
      {!kit ? !error && !(brands && !brands.length) && <div className={s.kit} aria-busy="true"><div className={s.col}><Skeleton height={400} radius={10} /></div><div className={s.col}><Skeleton height={400} radius={10} /></div><div className={s.col}><Skeleton height={300} radius={10} /></div></div> : <div className={s.kit}>
        <div className={s.col}>
          <section><h2>Name</h2><div className={s.stack}><Input aria-label="Name of the brand" value={kit.name} maxLength={120} onChange={e => change({ name: e.target.value })} /><Input aria-label="One line about the brand" placeholder="One line about the brand" value={kit.line} maxLength={200} onChange={e => change({ line: e.target.value })} /></div></section>
          <section id="kit-logos"><h2>Logos <small>From the library</small>{add('Add a logo', () => setOpen({ what: 'logo', at: null }), <Upload size={14} aria-hidden />)}</h2>
            {kit.logos.length ? <div className={s.logos}>{kit.logos.map((l, i) => <Press key={i} className={s.logo} aria-label={`Change the logo ${l.name}`} onClick={() => setOpen({ what: 'logo', at: i })}><span><span className={s.logoShot}><Picture source={{ url: l.url ?? null }} px={280} fit="contain" /></span><b>{l.name}</b><small data-gone={l.gone || undefined}>{l.gone ? 'Not in the library any more' : l.words || (l.width ? `${l.width} px` : '')}</small></span></Press>)}</div> : <p className={s.muted}>No logo yet. “Make a version” and the A+ editor use it.</p>}</section>
          <section id="kit-colours"><h2>Colours <small>Click a colour to copy it</small>{add('Add', () => setOpen({ what: 'colour', at: null }))}</h2>
            {kit.colours.length ? <div className={s.colours}>{kit.colours.map((c, i) => <figure key={i}><Press aria-label={`Copy ${c.name}, ${c.hex}`} onClick={() => copy(c.hex)}><i style={{ background: c.hex }} /></Press><figcaption><span><b>{c.name}</b><small>{c.hex}</small>{c.words && <small>{c.words}</small>}</span><ToolbarButton className={touch.finger} icon={<Pencil size={12} />} label={`Change ${c.name}`} onClick={() => setOpen({ what: 'colour', at: i })} /></figcaption></figure>)}</div> : <p className={s.muted}>No colour yet.</p>}</section>
          <section><h2>Fonts <small>For banners and A+ pictures</small>{add('Add a font', () => setOpen({ what: 'font', at: null }))}</h2>
            {kit.fonts.length ? <div className={s.fonts}>{kit.fonts.map((f, i) => <Press key={i} aria-label={`Change the font ${f.name}`} onClick={() => setOpen({ what: 'font', at: i })}><span className={s.font}><span style={{ fontFamily: `"${f.family}", var(--nds-font-sans)`, fontWeight: /bold|[6-9]00/i.test(f.weight ?? '') ? 700 : 400, fontSize: f.role === 'body' ? 16 : 21 }}>{f.sample || (f.role === 'body' ? 'Waterproof and warm, with armour inside.' : 'Built for rain')}</span><small>{[f.name, `${f.family}${f.weight ? ` ${f.weight}` : ''}`].filter(Boolean).join(' · ')}</small></span></Press>)}</div> : <p className={s.muted}>No font yet.</p>}</section>
          <section><h2>Marks on photos <small>For “Make a version”</small>{add('Add a mark', () => setOpen({ what: 'mark', mark: null }))}</h2>
            {kit.watermarks.length ? <ul className={s.marks}>{kit.watermarks.map(m => <li key={m.id}><Press onClick={() => setOpen({ what: 'mark', mark: m })}><span className={s.markLine}><b>{m.name}</b><small>{MARKS.find(x => x.id === m.type)?.label ?? 'Mark'}{typeof m.config.text === 'string' && m.config.text ? ` · “${m.config.text}”` : ''}</small></span></Press><Toggle size="sm" checked={m.enabled} aria-label={`Offer ${m.name}`} onChange={enabled => void fetch(`${getBackendUrl()}/api/brand-watermarks/${encodeURIComponent(m.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }).then(r => { if (r.ok) void readWords(); else failed('This could not be saved. Try again.') }, () => failed('This could not be saved. Try again.'))} /></li>)}</ul> : <p className={s.muted}>None yet.</p>}</section>
          <section><h2>Notes <small>For your team</small></h2><Textarea rows={2} honourRows aria-label="Notes" placeholder="What else must people know?" value={kit.notes} onChange={e => change({ notes: e.target.value })} /></section>
          {kit.exists && <Button size="sm" touch={narrow} variant="danger-outline" onClick={() => void dropKit()}><Trash2 size={14} aria-hidden />Delete this kit</Button>}
        </div>

        <div className={s.col}>
          <section><h2>Voice <span className={s.grow} /><SegmentedControl size="sm" touch={narrow} ariaLabel="Language" value={language} onChange={setLanguage} options={[...kit.languages.map(l => ({ value: l, label: l.toUpperCase() })), { value: 'all', label: 'All' }]} /></h2>
            {language === 'all' ? <div className={s.stack}><Textarea rows={3} honourRows aria-label="Voice for every language" placeholder="How does the brand speak, in every language?" value={kit.everyVoice} onChange={e => change({ everyVoice: e.target.value })} /><span className={s.muted}>The AI reads it where a language has no voice of its own.</span></div>
              : <div className={s.stack}><Textarea key={language} rows={narrow ? 5 : 3} honourRows lang={language} aria-label={`Voice in ${languageName(language)}`} placeholder={`How does the brand speak in ${languageName(language)}?`} value={voice?.text ?? ''} onChange={e => change({ voices: { [language]: { text: e.target.value, english: voice?.english ?? '' } } })} />{language !== 'en' && <Textarea rows={narrow ? 4 : 2} honourRows className={s.english} aria-label="The same in English" placeholder="The same in English, for you" value={voice?.english ?? ''} onChange={e => change({ voices: { [language]: { text: voice?.text ?? '', english: e.target.value } } })} />}</div>}</section>
          {language !== 'all' && <>
            <section><h2>Words to use <small>{uses.length} in {code}</small>{add('Add a word', () => setOpen({ what: 'word', kind: 'USE', word: null }))}</h2>
              {uses.length ? <div role="table" aria-label="Words to use" className={s.pairs}><div role="row" className={s.pairHead}><span role="columnheader">We say</span><span role="columnheader">We do not say</span><span role="columnheader">English</span></div>{uses.map(w => <div role="row" key={w.id}><span role="cell"><Press className={touch.finger} aria-label={`Change “${w.say}”`} onClick={() => setOpen({ what: 'word', kind: 'USE', word: w })}><b lang={language}>{w.say}</b></Press></span><span role="cell" lang={language}>{w.not.join(', ')}</span><span role="cell"><small>{language === 'en' ? '' : w.english || '—'}</small></span></div>)}</div> : <p className={s.muted}>No word yet in {languageName(language)}.</p>}</section>
            <section><h2>Words to avoid <small>{avoids.length} in {code}</small>{add('Add a word', () => setOpen({ what: 'word', kind: 'AVOID', word: null }))}</h2>
              {avoids.length ? <div role="table" aria-label="Words to avoid" className={s.pairs} data-two=""><div role="row" className={s.pairHead}><span role="columnheader">Word</span><span role="columnheader">Why</span></div>{avoids.map(w => <div role="row" key={w.id}><span role="cell"><Press className={touch.finger} aria-label={`Change “${w.word}”`} onClick={() => setOpen({ what: 'word', kind: 'AVOID', word: w })}><b lang={language}>{w.word}</b></Press></span><span role="cell">{w.why || (w.instead ? <>We say “{w.instead}”</> : '—')}</span></div>)}</div> : <p className={s.muted}>No word yet in {languageName(language)}.</p>}</section>
          </>}
        </div>

        <div className={s.col}>
          <section><h2>The AI knows your brand</h2>
            <div className={s.ai}>{kit.brain.on ? <><p><b>{kit.brain.texts} {kit.brain.texts === 1 ? 'text' : 'texts'}</b> of this brand {kit.brain.texts === 1 ? 'is' : 'are'} read.{kit.brain.at && ` Last time: ${dayWords(kit.brain.at)}${new Date(kit.brain.at).toDateString() === new Date().toDateString() ? '' : ` ${clock(kit.brain.at)}`}.`}</p>{kit.brain.sample && <blockquote>“{kit.brain.sample}”</blockquote>}</> : <p>{kit.brain.why}</p>}
              <div className={s.row}>{kit.brain.on && <Button size="sm" touch={narrow} variant="secondary" heldReason={reading ? 'Reading…' : null} onClick={() => void readAgain()}><RefreshCw size={14} aria-hidden />Read again</Button>}<Button size="sm" touch={narrow} variant="secondary" heldReason={kit.voiceTest} onClick={() => void flush().then(() => setOpen({ what: 'voice' }))}><FlaskConical size={14} aria-hidden />Test</Button></div></div></section>
          <section><h2>Does our content follow it?</h2>
            {!follow ? <Skeleton height={140} radius={8} /> : follow.length ? <ul className={s.checkList}>{follow.map(l => <li key={l.id}>{l.tone === 'ok' ? <CheckCircle2 size={16} data-tone="ok" aria-label="Fine" /> : <Pill tone={l.tone === 'bad' ? 'warning' : 'neutral'} dot>{l.count}</Pill>}<span><b>{l.title}</b><span className={s.clamp}>{l.words}</span></span>{l.link && (l.link.kind === 'here' || l.items.length > 1 ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => show(l)}>Show</Button> : <Button className={touch.finger} asChild size="xs" variant="secondary"><Link href={followHref(l.link)!}>Show</Link></Button>)}</li>)}</ul> : <p className={s.muted}>There is no content of this brand to check yet.</p>}</section>
          <section><h2>Where it is used</h2><p className={s.muted}>AI texts · A+ editor · Brand Story · answers to buyers · “Make a version” with your logo in the Library.</p>
            <p className={s.muted}>Rules that write texts for many products stand on their old page. They start only when somebody presses “Run now”. <Link href="/marketing/automation">Open the rules</Link></p></section>
        </div>
      </div>}
    </div>
    {kit && open?.what === 'logo' && <LogoWindow logo={open.at === null ? null : kit.logos[open.at]} onClose={() => setOpen(null)} onSave={l => put('logos', open.at === null ? [...kit.logos, l] : kit.logos.map((x, i) => (i === open.at ? l : x)), open.at === null ? `The logo “${l.name}” is in the kit.` : `The logo “${l.name}” is changed.`)} onDrop={() => put('logos', kit.logos.filter((_, i) => i !== open.at), 'The logo is out of the kit. It stays in the library.')} />}
    {kit && open?.what === 'colour' && <ColourWindow colour={open.at === null ? null : kit.colours[open.at]} onClose={() => setOpen(null)} onSave={c => put('colours', open.at === null ? [...kit.colours, c] : kit.colours.map((x, i) => (i === open.at ? c : x)), `“${c.name}” is ${open.at === null ? 'in the kit' : 'changed'}.`)} onDrop={() => put('colours', kit.colours.filter((_, i) => i !== open.at), 'The colour is out of the kit.')} />}
    {kit && open?.what === 'font' && <FontWindow font={open.at === null ? null : kit.fonts[open.at]} onClose={() => setOpen(null)} onSave={f => put('fonts', open.at === null ? [...kit.fonts, f] : kit.fonts.map((x, i) => (i === open.at ? f : x)), `“${f.family}” is ${open.at === null ? 'in the kit' : 'changed'}.`)} onDrop={() => put('fonts', kit.fonts.filter((_, i) => i !== open.at), 'The font is out of the kit.')} />}
    {kit && open?.what === 'word' && <WordWindow base={base} kind={open.kind} word={open.word} language={language} onClose={() => setOpen(null)} onSaved={words => { setOpen(null); void readWords(); done(words) }} onDrop={() => open.word && void dropWord(open.word)} />}
    {kit && open?.what === 'mark' && <MarkWindow brand={brand} mark={open.mark} onClose={() => setOpen(null)} onSaved={words => { setOpen(null); void readWords(); done(words) }} />}
    {kit && open?.what === 'voice' && <VoiceWindow base={base} languages={kit.languages} first={language === 'all' ? kit.languages[0] : language} onClose={() => setOpen(null)} />}
    {open?.what === 'follow' && <FollowWindow line={open.line} onClose={() => setOpen(null)} />}
  </AreaPage>
}
