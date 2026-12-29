'use client'

/** The editor of one document: its modules left, a copy of Amazon's page in the middle, what to repair at the right. It saves by itself. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleHelp, Copy, GripVertical, History, Languages, Package, Plus, Printer, Redo2, RotateCcw, Send, Trash2, Undo2, X } from 'lucide-react'
import { Banner, Field, Listbox, Modal, useNarrow } from '@/design-system/components'
import { useSortableDrag } from '@/design-system/components/useSortableDrag'
import { Button, Input, Pill, SegmentedControl, Skeleton, Tag, Toggle, ToolbarButton } from '@/design-system/primitives'
import { get, send } from '../_lib/api'
import { clock, dayWords, plural } from '../_lib/words'
import { Picture, Press } from '../_parts/Press'
import { useUndo } from '../_parts/useUndo'
import touch from '../_parts/press.module.css'
import { AmazonPage, type Tools } from './Preview'
import { Sketch } from './Sketch'
import { KindsWindow, PatternWindow, PictureWindow, ProductsWindow, VersionsWindow } from './windows'
import { SendWindow } from './SendWindow'
import { copyFrom, moduleTitle, moved, openWord, picturesOf, readAt, STATES, writeAt, type AiState, type AplusKind, type Check, type DocView, type Draft, type Kind, type Kinds } from './model'
import { useDoc } from './useDoc'
import s from './aplus.module.css'

type Open = { what: 'kinds' | 'products' | 'versions' | 'pattern' | 'send' } | { what: 'picture'; module: number; path: string } | null
const FAVOURITES: Record<AplusKind, string[]> = { aplus: ['STANDARD_IMAGE_TEXT_OVERLAY', 'STANDARD_SINGLE_SIDE_IMAGE', 'STANDARD_FOUR_IMAGE_TEXT', 'STANDARD_SINGLE_IMAGE_HIGHLIGHTS', 'STANDARD_TEXT', 'STANDARD_COMPANY_LOGO'], story: ['BRAND_STORY_IMAGE_WITH_LOGO', 'BRAND_STORY_ABOUT', 'BRAND_STORY_MEDIA_ASSET', 'BRAND_STORY_FOUR_ASIN', 'BRAND_STORY_QUESTIONS'] }

export function Editor({ kind, id, ai, first, onClose, onOpen, onTranslate, onChanged }: { kind: AplusKind; id: string; ai: AiState; first?: 'versions' | 'send' | null; onClose(): void; onOpen(id: string): void; onTranslate(from: string, market: string, into: { id: string; revision: number } | null): void; onChanged(): void }) {
  const open = useDoc(kind, id), { doc, draft, change, pictures } = open, narrow = useNarrow(), { done, failed, say } = useUndo(false)
  const [kinds, setKinds] = useState<Kinds | null>(null), [on, setOn] = useState<number | null>(null), [device, setDevice] = useState<'desk' | 'phone'>(narrow ? 'phone' : 'desk'), [english, setEnglish] = useState(true), [lines, setLines] = useState<Record<string, string>>({}), [show, setShow] = useState<Open>(first ? { what: first } : null), [part, setPart] = useState<'page' | 'modules' | 'checks'>('page'), [lifted, setLifted] = useState('')
  const latest = useRef<DocView['modules']>([]), stage = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), story = kind === 'story', touched = useRef(false)
  const [noKinds, setNoKinds] = useState<string | null>(null), readKinds = useCallback(() => { setNoKinds(null); void get<Kinds>(`${open.base}/kinds`).then(a => { if (a.data) setKinds(a.data); else setNoKinds(a.error ?? 'No answer from Nexus.') }) }, [open.base])
  useEffect(readKinds, [readKinds])
  const kindOf = useCallback((type: string): Kind | undefined => kinds?.kinds.find(k => k.type === type), [kinds]), modules = draft?.modules ?? [], checks = doc?.checks ?? [], bad = checks.filter(c => c.tone === 'bad')
  latest.current = modules

  const put = useCallback((next: (d: Draft) => Draft, tag: string | null = null) => { touched.current = true; change(next, tag) }, [change])
  const see = (module: number) => { setOn(module); if (narrow) setPart('page'); window.setTimeout(() => stage.current?.querySelector(`[data-module="${module}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30) }
  const drop = (module: number) => { const was = modules[module]; put(d => ({ ...d, modules: d.modules.filter((_, i) => i !== module) })); setOn(null); done('The module is out.', async () => { put(d => ({ ...d, modules: [...d.modules.slice(0, module), was, ...d.modules.slice(module)] })); return null }) }
  const add = (type: string, at?: number) => { const k = kindOf(type); if (!k) return; const to = at ?? modules.length; put(d => ({ ...d, modules: [...d.modules.slice(0, to), { type, payload: structuredClone(k.empty) }, ...d.modules.slice(to)] })); setShow(null); see(to) }
  const tier = modules.map(m => kindOf(m.type)?.tier).find(t => t && t !== 'BRAND_STORY') ?? (story ? 'BRAND_STORY' : 'STANDARD'), most = kinds?.most[tier] ?? (story ? 20 : 7), full = modules.length >= most ? `Amazon takes ${most} modules at most. Take one out first.` : null
  const tools: Tools = {
    on, select: setOn, change: (i, payload, tag) => put(d => ({ ...d, modules: d.modules.map((m, x) => (x === i ? { ...m, payload } : m)) }), tag), picture: (module, path) => { const all = picturesOf(kindOf(modules[module]?.type)?.fields ?? [], modules[module]?.payload); if (path || all.length) setShow({ what: 'picture', module, path: path || all[0].path }) },
    move: (i, by) => { put(d => ({ ...d, modules: moved(d.modules, i, i + by) })); see(i + by) }, copy: i => { if (full) { say(full, 'warning'); return } put(d => ({ ...d, modules: [...d.modules.slice(0, i + 1), structuredClone(d.modules[i]), ...d.modules.slice(i + 1)] })); see(i + 1) }, drop,
    marks: (module, path) => bad.flatMap(c => (c.module === module && c.fix?.kind === 'word' && c.path && (c.path === path || c.path.startsWith(`${path}.`) || c.path.startsWith(`${path}[`)) ? [c.fix.from] : c.module === module && c.id.startsWith('word:') && c.path?.startsWith(path) ? [c.title.split(/[“”]/)[1] ?? ''] : [])),
  }
  const sort = useSortableDrag({ onMove: (from, to) => { put(d => ({ ...d, modules: moved(d.modules, from, to) })); see(to) }, onDragState: d => setLifted(d ? `Module ${d.from + 1} goes to place ${d.to + 1}.` : '') })

  /** "Use robuste": the word is changed in its place, like the word around it (big or small first letter). Its Undo puts back this text only. */
  const useWord = (c: Check) => {
    if (c.fix?.kind !== 'word' || c.module === null || !c.path) return
    const { from, to } = c.fix, at = c.module, path = c.path, was = readAt(modules[at]?.payload, path); if (typeof was !== 'string') return
    const now = was.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), hit => (hit[0] === hit[0].toUpperCase() && hit[0] !== hit[0].toLowerCase() ? to.replace(/^./, x => x.toUpperCase()) : to)), write = (text: string) => put(d => ({ ...d, modules: d.modules.map((m, i) => (i === at ? { ...m, payload: writeAt(m.payload, path, text) } : m)) }))
    write(now); done(`“${from}” is now “${to}”.`, async () => { if (readAt(latest.current[at]?.payload, path) !== now) return 'this text was changed since then.'; write(was); return null })
  }
  const repair = (c: Check) => (c.fix?.kind === 'word' ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => useWord(c)}>Use “{c.fix.to}”</Button> : c.fix?.kind === 'alt' && c.module !== null && c.path ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => setShow({ what: 'picture', module: c.module!, path: c.path! })}>Write it</Button> : c.fix?.kind === 'products' ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => setShow({ what: 'products' })}>Choose</Button> : c.module !== null ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => see(c.module!)}>Show</Button> : null)

  const close = async () => { const good = await open.flush(); if (!good && open.state === 'failed') return; if (touched.current) onChanged(); onClose() }
  const ask = async () => { if (await open.flush()) setShow({ what: 'send' }) }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (show || document.querySelectorAll('[aria-modal="true"]').length > 1) return
      if ((event.metaKey || event.ctrlKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) { event.preventDefault(); if (event.key.toLowerCase() === 'y' || event.shiftKey) open.again(); else open.back() }
      if (event.altKey && on !== null && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { const by = event.key === 'ArrowUp' ? -1 : 1; if (on + by >= 0 && on + by < modules.length) { event.preventDefault(); tools.move(on, by) } }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  })
  // The English lines that are missing are asked once; without a key only the known ones stand there.
  const known = useMemo(() => ({ ...(doc?.english ?? {}), ...lines }), [doc?.english, lines]), foreign = !!doc && doc.language !== 'en', asked = useRef('')
  useEffect(() => { if (!doc || !foreign || !english || ai.translate || open.state !== 'saved' || asked.current === `${doc.id}:${doc.revision}`) return; asked.current = `${doc.id}:${doc.revision}`; void send<{ english: Record<string, string> }>('POST', `${open.path}/english`).then(a => { if (a.data) setLines(a.data.english) }) }, [doc, foreign, english, ai.translate, open.state, open.path])
  const print = () => {
    const from = page.current; if (!from) return
    const sheet = document.createElement('div'); sheet.setAttribute('data-aplus-paper', ''); sheet.className = s.paper; sheet.append(from.cloneNode(true)); document.body.append(sheet); document.body.toggleAttribute('data-aplus-prints', true)
    const after = () => { sheet.remove(); document.body.removeAttribute('data-aplus-prints'); window.removeEventListener('afterprint', after) }; window.addEventListener('afterprint', after); window.print()
  }
  const removeDoc = async () => { await open.flush(); const a = await send('DELETE', open.path); if (a.error !== null) { failed(a.error); return } onChanged(); onClose(); done(`The draft for ${doc!.marketName} is gone.`, async () => { const back = await send('POST', `${open.path}/undo-delete`); onChanged(); return back.error }) }
  const dropDraft = async () => { await open.flush(); const a = await send<DocView>('POST', `${open.path}/drop-draft`); if (a.error !== null) { failed(a.error); return } open.take(a.data); touched.current = true; setOn(null); done('The draft is gone. Here is the one Amazon has. The draft stays in “Versions”.') }

  const cell = doc?.cell, state = cell ? STATES[cell.state] : null, word = story ? 'Brand Story' : 'A+ content', from = doc ? copyFrom(Object.fromEntries(doc.countries.filter(c => c.id && c.state).map(c => [c.market, { state: c.state! } as never])), doc.countries.map(c => ({ code: c.market })), doc.market) : null, source = doc?.countries.find(c => c.market === from)
  const saved = open.state === 'failed' ? 'not saved' : open.state !== 'saved' ? 'saving…' : doc?.changedAt ? `saved ${new Date(doc.changedAt).toDateString() === new Date().toDateString() ? clock(doc.changedAt) : dayWords(doc.changedAt)}` : null
  const subtitle = !doc || !cell ? 'Reading…' : [cell.state === 'live' ? `Live in ${doc.marketName} since ${dayWords(cell.at)}` : cell.state === 'checking' ? `Amazon ${doc.marketName} checks it since ${dayWords(cell.at)}` : cell.state === 'refused' ? `Amazon ${doc.marketName} refused it on ${dayWords(cell.at)}` : cell.state === 'sending' ? `On its way to Amazon ${doc.marketName}` : `${state!.word} for ${doc.marketName}`, saved, cell.buyersSee ? (cell.buyersSee === 'older' ? 'buyers see an older one' : `buyers see the one of ${dayWords(cell.buyersSee)}`) : null].filter(Boolean).join(' · ')
  const goMarket = (market: string) => { const c = doc!.countries.find(x => x.market === market)!; if (c.id === id) return; void open.flush().then(good => { if (!good) return; if (touched.current) onChanged(); if (c.id) onOpen(c.id); else onTranslate(id, market, null) }) }
  const countries = doc?.countries.map(c => ({ value: c.market, label: `${c.market} · ${c.state ? STATES[c.state].short : 'Missing'}` })) ?? []
  const actions = doc && <>
    {/* The list box where the row of countries would take the room of the title: a phone, a small desktop, many countries. */}
    <span className={s.countryBox} data-always={narrow || countries.length > 5 || undefined}><Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Country" value={doc.market} onChange={goMarket} options={countries} /></span>
    {!narrow && countries.length <= 5 && <span className={s.countryRow}><SegmentedControl size="sm" ariaLabel="Country" value={doc.market} onChange={goMarket} options={countries} /></span>}
    <ToolbarButton className={touch.finger} icon={<Undo2 size={15} />} label="Undo" shortcut="⌘Z" disabled={!open.canUndo} onClick={open.back} /><ToolbarButton className={touch.finger} icon={<Redo2 size={15} />} label="Redo" shortcut="⇧⌘Z" disabled={!open.canRedo} onClick={open.again} />
    {source?.id && <Button variant="secondary" touch={narrow} heldReason={ai.translate} onClick={() => void open.flush().then(good => { if (good) onTranslate(source.id!, doc.market, { id: doc.id, revision: open.doc!.revision }) })}><Languages size={15} aria-hidden />Translate from {from}</Button>}
    <Button variant="primary" touch={narrow} heldReason={cell?.state === 'sending' ? 'It is on its way to Amazon already.' : doc.changedAt || open.canUndo ? null : cell?.state === 'checking' ? 'Amazon still checks this version. Wait for its answer.' : cell?.state === 'live' || cell?.state === 'approved' ? 'Amazon has this version already. Change something first.' : null} onClick={() => void ask()}><Send size={15} aria-hidden />Send to Amazon</Button>
  </>

  const left = <div className={s.left} data-part={part === 'modules' || undefined}>
    <h3>Modules · {modules.length} of {most}</h3>
    <ul className={s.mods} ref={sort.listRef as never} data-dragging={!!sort.drag || undefined}>{modules.map((m, i) => { const k = kindOf(m.type), wrong = openWord(checks, i), p = sort.itemProps(i); return <li key={i} {...(p as object)} data-current={on === i || undefined}><span className={s.grip} data-nds-sort-handle aria-hidden><GripVertical size={14} /></span><Press aria-current={on === i ? 'true' : undefined} aria-description="Alt and an arrow key moves it" onClick={() => see(i)}><span className={s.modLine}><Sketch type={m.type} /><span><b>{moduleTitle(k, m.payload)}</b>{wrong ? <em>{wrong}</em> : <small>{k?.name ?? m.type}</small>}</span></span></Press></li> })}</ul>
    <span className={s.hiddenWords} role="status">{lifted}</span>
    <h3>Add a module</h3>
    <div className={s.types}>{FAVOURITES[kind].map(t => { const k = kindOf(t); return k && <Press key={t} className={s.type} heldReason={full ?? (tier === 'PREMIUM' && k.tier === 'STANDARD' ? 'This page has Premium modules. Amazon does not mix them with Standard ones.' : null)} onClick={() => add(t)}><span><Sketch type={t} />{k.name}</span></Press> })}</div>
    {!story && <div className={s.moreTypes}><Button size="sm" variant="secondary" block onClick={() => setShow({ what: 'kinds' })}><Plus size={14} aria-hidden />All {kinds?.kinds.length ?? ''} kinds</Button></div>}
  </div>
  const right = doc && draft && <div className={s.right} data-part={part === 'checks' || undefined}>
    {cell!.state === 'refused' && <div className={s.refused}><h3>Amazon says</h3>{cell!.words.length ? <ul>{cell!.words.map((w, i) => <li key={i}>“{w.words}”{w.module !== null && <Button size="xs" variant="secondary" onClick={() => see(w.module!)}>Show module {w.module + 1}</Button>}</li>)}</ul> : <p>{cell!.note}</p>}</div>}
    {cell!.state !== 'refused' && cell!.note && <p className={s.cellNote}>{cell!.note}</p>}
    <h3>Checks {bad.length ? <Pill tone="warning" dot>{bad.length} to repair</Pill> : <Pill tone="success" dot>All good</Pill>}</h3>
    <ul className={s.checkList}>{checks.map(c => <li key={c.id}>{c.tone === 'ok' ? <CheckCircle2 size={16} data-tone="ok" aria-label="Fine" /> : c.tone === 'note' ? <CircleHelp size={16} aria-label="Not known" /> : <AlertTriangle size={16} data-tone="bad" aria-label="To repair" />}<span><b>{c.title}</b>{c.words}</span>{c.tone === 'bad' && repair(c)}</li>)}</ul>
    <h3>Shown on <Tag>{plural(draft.asins.length, 'ASIN')}</Tag></h3>
    {doc.shownOn.map(p => <div className={s.asins} key={p.productId ?? p.name}><span className={s.asinShot}><Picture source={{ url: p.photo }} px={64} /></span><span className={s.asinWords}><b title={p.name}>{p.name}</b><small>{plural(p.asins.length, 'ASIN')} on Amazon.{doc.host.replace(/^amazon\./, '')}</small></span><ToolbarButton className={touch.finger} icon={<X size={13} />} label={`Take ${p.name} off`} onClick={() => { put(d => ({ ...d, asins: d.asins.filter(a => !p.asins.includes(a)) })); done(`${p.name} does not show it any more, once it is sent.`, async () => { put(d => ({ ...d, asins: [...new Set([...d.asins, ...p.asins])] })); return null }) }} /></div>)}
    <Button size="sm" touch={narrow} variant="secondary" block onClick={() => void open.flush().then(() => setShow({ what: 'products' }))}><Plus size={14} aria-hidden />Add products</Button>
    <div className={s.rightBlock}>
      <h3>What happens after “Send”</h3>
      <ul className={s.checkList}><li><Send size={15} aria-hidden /><span><b>Amazon checks it</b>Up to 7 working days. The list shows the answer in Amazon’s words.</span></li></ul>
      <div className={s.row}><Button size="sm" touch={narrow} variant="secondary" onClick={() => void open.flush().then(() => setShow({ what: 'versions' }))}><History size={14} aria-hidden />Versions</Button><Button size="sm" touch={narrow} variant="secondary" heldReason={modules.length ? null : 'There is no module yet.'} onClick={() => void open.flush().then(() => setShow({ what: 'pattern' }))}><Copy size={14} aria-hidden />Keep as pattern</Button><Button size="sm" touch={narrow} variant="secondary" onClick={print}><Printer size={14} aria-hidden />Print</Button></div>
    </div>
    <div className={s.rightBlock}>
      <Field label="Name" hint="Only you and Amazon see it."><Input size="sm" fieldClassName={s.wide} value={draft.name} maxLength={100} onChange={event => { const name = event.target.value; put(d => ({ ...d, name }), 'name') }} /></Field>
      {doc.changedAt && doc.atAmazon && <Button size="sm" touch={narrow} variant="danger-outline" onClick={() => void dropDraft()}><RotateCcw size={14} aria-hidden />Go back to Amazon’s version</Button>}
      {!doc.atAmazon && <Button size="sm" touch={narrow} variant="danger-outline" onClick={() => void removeDoc()}><Trash2 size={14} aria-hidden />Delete the draft</Button>}
    </div>
  </div>

  return <>
    <Modal open onClose={() => void close()} size={narrow ? 'detail' : 'full'} className={s.window} initialFocus="dialog" title={doc ? `${draft?.name || doc.name} · ${word}` : word} subtitle={subtitle} headerActions={narrow ? undefined : actions} footer={narrow && doc ? <div className={s.phoneFoot}>{actions}</div> : undefined}
      subheader={narrow && doc ? <SegmentedControl size="sm" touch ariaLabel="Part" value={part} onChange={v => setPart(v as typeof part)} options={[{ value: 'page', label: 'Page' }, { value: 'modules', label: `Modules ${modules.length}` }, { value: 'checks', label: bad.length ? `Repair ${bad.length}` : 'Checks' }]} /> : undefined}>
      {!doc || !draft || !kinds ? !open.error && !noKinds && <div className={s.editorWait} aria-busy="true"><Skeleton height={420} radius={10} /><Skeleton height={420} radius={10} /><Skeleton height={420} radius={10} /></div> : <div className={s.editor}>
        {left}
        <div className={s.stage} ref={stage} data-keeps-words="" data-part={part === 'page' || undefined}>
          <div className={s.stageBar}><SegmentedControl size="sm" ariaLabel="Screen" value={device} onChange={v => setDevice(v as typeof device)} options={[{ value: 'desk', label: 'Computer' }, { value: 'phone', label: 'Phone' }]} />{!narrow && <span className={s.hint}>Click a text or a picture to change it.</span>}<span className={s.grow} />
            {foreign && <span className={s.switch} title={ai.translate && !Object.keys(known).length ? ai.translate : undefined}><Toggle checked={english} onChange={setEnglish} aria-label="English line below" />English line below{ai.translate && english && modules.length > 0 && !Object.keys(known).length ? <small> · {ai.translate}</small> : null}</span>}</div>
          <div ref={page}><AmazonPage kinds={kinds.kinds} modules={modules} pictures={pictures} language={doc.language} phone={device === 'phone'} english={foreign && english ? known : null} tools={tools} story={story} /></div>
          {!modules.length && <div className={s.emptyPage}><Package size={22} aria-hidden /><b>Add the first module.</b><span>Choose a kind on the left{narrow ? ', under “Modules”' : ''}.</span></div>}
        </div>
        {right}
      </div>}
      {/* Under the page: above it, it would push the text down that a person writes. */}
      {open.error && <div className={s.bannerLine}><Banner tone="danger" title={open.clash ? 'Not saved.' : doc ? 'The change is not saved.' : 'The document could not be read.'} action={<Button size="sm" onClick={() => void (open.clash || !doc ? open.load() : open.flush())}>{open.clash ? 'Load the newest' : 'Try again'}</Button>}>{open.error}</Banner></div>}
      {noKinds && !open.error && <div className={s.bannerLine}><Banner tone="danger" title="The modules could not be read." action={<Button size="sm" onClick={readKinds}>Try again</Button>}>{noKinds}</Banner></div>}
    </Modal>
    {show?.what === 'kinds' && kinds && <KindsWindow kinds={kinds.kinds} tier={modules.length ? tier : null} full={full} onClose={() => setShow(null)} onPick={add} />}
    {show?.what === 'picture' && doc && draft && <PictureWindow open={open} kind={kindOf(modules[show.module]?.type)} module={show.module} path={show.path} payload={modules[show.module]?.payload ?? {}} held={ai.altText} onPath={path => setShow({ what: 'picture', module: show.module, path })} onChange={(payload, tag) => tools.change(show.module, payload, tag)} onClose={() => setShow(null)} />}
    {show?.what === 'products' && doc && draft && <ProductsWindow base={open.base} doc={doc} asins={draft.asins} story={story} onClose={() => setShow(null)} onDone={asins => { put(d => ({ ...d, asins })); setShow(null) }} />}
    {show?.what === 'versions' && doc && kinds && <VersionsWindow open={open} kinds={kinds.kinds} story={story} onClose={() => setShow(null)} onBack={next => { open.take(next); touched.current = true; setShow(null); done('The old version is the draft now. Look at it, then send it.') }} />}
    {show?.what === 'pattern' && doc && <PatternWindow path={open.path} name={draft?.name ?? doc.name} onClose={() => setShow(null)} onDone={name => { setShow(null); done(`“${name}” is a pattern now. You find it under “New”.`) }} />}
    {show?.what === 'send' && doc && draft && kinds && <SendWindow open={open} kinds={kinds.kinds} story={story} modules={modules} checks={checks} held={ai.altText} onWord={useWord} onRepair={c => { setShow(c.fix?.kind === 'alt' && c.module !== null && c.path ? { what: 'picture', module: c.module, path: c.path } : c.fix?.kind === 'products' ? { what: 'products' } : null); if (c.module !== null) see(c.module) }} onAlt={(module, path, text) => put(d => ({ ...d, modules: d.modules.map((m, i) => (i === module ? { ...m, payload: writeAt(m.payload, `${path}.altText`, text) } : m)) }))} onClose={() => setShow(null)} onSent={() => { setShow(null); onChanged(); onClose(); say('It is on its way to Amazon. The list shows the answer.', 'success') }} />}
  </>
}
