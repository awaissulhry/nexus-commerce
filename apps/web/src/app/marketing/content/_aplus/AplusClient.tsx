'use client'

/** Content › A+ content and Content › Brand Story: one line for a document, one column for a country. "What did Amazon refuse? Repair it." */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Copy, ExternalLink, History, Languages, Pencil, Plus, RefreshCw, Search, Send, Square, Wrench } from 'lucide-react'
import { Banner, useNarrow } from '@/design-system/components'
import { Button, FilterChip, Input, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { get, send } from '../_lib/api'
import { dayWords, plural, readWords } from '../_lib/words'
import { Picture } from '../_parts/Press'
import { useUndo } from '../_parts/useUndo'
import touch from '../_parts/press.module.css'
import { Editor } from './Editor'
import { TranslateWindow } from './TranslateWindow'
import { NewWindow } from './windows'
import { cellFits, copyFrom, countCells, docsThatFit, FILTERS, STATES, type AplusKind, type AplusList, type CellView, type DocLine, type DocView, type Market, type StateFilter, type Without } from './model'
import s from './aplus.module.css'

const NO_AI = { translate: null, altText: null, voice: null }
interface Copying { from: string; name: string; market: string; into: { id: string; revision: number } | null }

export function AplusClient({ kind }: { kind: AplusKind }) {
  const story = kind === 'story', base = story ? '/story' : '/aplus', { status } = useAuth(), narrow = useNarrow(), params = useSearchParams(), { done, failed, say } = useUndo()
  const [list, setList] = useState<AplusList | null>(null), [error, setError] = useState<string | null>(null), [filter, setFilter] = useState<StateFilter | null>(() => FILTERS.find(f => f.id === params?.get('state'))?.id ?? null), [text, setText] = useState(params?.get('q') ?? ''), [doc, setDoc] = useState<string | null>(params?.get('doc') ?? null), [first, setFirst] = useState<'versions' | 'send' | null>(null), [copying, setCopying] = useState<Copying | null>(null), [making, setMaking] = useState<{ product: Without | null } | null>(params?.get('new') ? { product: null } : null), [reading, setReading] = useState(false), [all, setAll] = useState(false), [busy, setBusy] = useState<string | null>(null)
  const asked = useRef(0), load = useCallback(async () => { const mine = ++asked.current, a = await get<AplusList>(all ? `${base}?without=500` : base); if (mine !== asked.current) return; if (a.data) { setList(a.data); setError(null) } else setError(a.error) }, [base, all])
  useEffect(() => { if (status === 'authed') void load() }, [status, load])
  useEffect(() => { const q = new URLSearchParams(); if (filter) q.set('state', filter); if (text.trim()) q.set('q', text.trim()); if (doc) q.set('doc', doc); const next = `${window.location.pathname}${q.size ? `?${q}` : ''}`; if (next !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', next) }, [filter, text, doc])
  const moving = !!list?.docs.some(d => Object.values(d.cells).some(c => c.state === 'sending')) || reading
  // While something is on its way, the list looks again by itself. "Read again" ends when every country has a newer read (or 90 s are over).
  const before = useRef<{ marks: string; until: number } | null>(null), marks = (markets: readonly Market[]) => markets.map(m => `${m.code}${m.readAt}${m.state}`).join()
  useEffect(() => { if (!moving) return; const t = window.setInterval(() => { if (!document.hidden) void load() }, 5000); return () => window.clearInterval(t) }, [moving, load])
  useEffect(() => { if (!reading || !list || !before.current) return; if ((marks(list.markets) !== before.current.marks && !list.markets.some(m => m.state === 'READING')) || Date.now() > before.current.until) { setReading(false); before.current = null } }, [list, reading])
  const readAgain = async () => { if (!list) return; before.current = { marks: marks(list.markets), until: Date.now() + 90_000 }; setReading(true); const a = await send<{ started: boolean; why: string | null }>('POST', `${base}/read`, {}); if (a.error !== null) { setReading(false); failed(a.error); return } if (!a.data.started) { setReading(false); say(a.data.why ?? 'Amazon is being read already, or was read some seconds ago.', 'info') } void load() }

  const markets = list?.markets ?? [], docs = useMemo(() => docsThatFit(list?.docs ?? [], markets, filter, text), [list, markets, filter, text]), counts = useMemo(() => countCells(list?.docs ?? [], markets), [list, markets]), without = (list?.without ?? []).filter(p => !text.trim() || p.name.toLowerCase().includes(text.trim().toLowerCase())), ai = list?.ai ?? NO_AI
  const lastRead = markets.map(m => m.readAt).filter((r): r is string => !!r).sort()[0], word = story ? 'Brand Story' : 'A+ content', stopped = markets.filter(m => m.error)
  const show = (id: string, what: typeof first = null) => { setFirst(what); setDoc(id) }
  const copyPlain = async (line: DocLine, market: string, from: string) => { setBusy(`${line.id}:${market}`); const a = await send<DocView>('POST', `${base}/docs/${encodeURIComponent(line.cells[from].id)}/copy`, { market }); setBusy(null); if (a.error !== null) failed(a.error); else { void load(); show(a.data.id); done(`The page of ${from} stands in ${market} now, as a draft. Its texts are still in the old language.`) } }
  const stop = async (cell: CellView) => { const d = await get<DocView>(`${base}/docs/${encodeURIComponent(cell.id)}`), last = d.data?.send.last; if (!last) return; const a = await send<{ status: string }>('POST', `${base}/docs/${encodeURIComponent(cell.id)}/send/${encodeURIComponent(last.id)}/stop`); if (a.error !== null) failed(a.error); else say(a.data.status === 'STOPPED' ? 'Stopped. Nothing was sent.' : 'It is too late: it is at Amazon already.', a.data.status === 'STOPPED' ? 'success' : 'warning'); void load() }

  const cellView = (line: DocLine, m: Market) => {
    const cell = line.cells[m.code], from = copyFrom(line.cells, markets, m.code), hot = cellFits(cell, filter) || undefined
    if (!cell) return <div key={m.code} className={s.cell} data-market={m.name} data-hot={hot} role="cell"><span className={s.missing}>Missing</span>{from && <Button className={touch.finger} size="xs" variant="secondary" heldReason={ai.translate} onClick={() => setCopying({ from: line.cells[from].id, name: line.name, market: m.code, into: null })}><Languages size={12} aria-hidden />{narrow ? 'Translate' : 'Translate from'} {from}</Button>}{from && ai.translate && <Button className={touch.finger} size="xs" variant="quiet" heldReason={busy ? 'Copying…' : null} onClick={() => void copyPlain(line, m.code, from)}><Copy size={12} aria-hidden />{narrow ? `Copy ${from}` : `Copy ${from} as it is`}</Button>}</div>
    const st = STATES[cell.state]
    return <div key={m.code} className={s.cell} data-market={m.name} data-state={cell.state} data-hot={hot} role="cell">
      <span className={s.cellTop}><Pill tone={st.tone} dot>{narrow ? st.short : st.word}</Pill>{cell.at && <small>{cell.state === 'checking' ? `since ${dayWords(cell.at)}` : dayWords(cell.at)}</small>}</span>
      {cell.buyersSee && <small className={s.missing}>{cell.buyersSee === 'older' ? 'Buyers see an older one' : `Buyers see the one of ${dayWords(cell.buyersSee)}`}</small>}
      {cell.words.slice(0, 2).map((w, i) => <p key={i}>Amazon: “{w.module !== null && !/module\s*\d/i.test(w.words) ? `Module ${w.module + 1}: ` : ''}{w.words}”</p>)}{cell.words.length > 2 && <p>and {cell.words.length - 2} more</p>}
      {cell.note && <small className={s.missing}>{cell.note}</small>}
      {cell.state === 'refused' ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => show(cell.id)}><Wrench size={12} aria-hidden />Repair and send</Button>
        : cell.state === 'draft' ? <Button className={touch.finger} size="xs" variant="secondary" onClick={() => show(cell.id)}><Send size={12} aria-hidden />Finish and send</Button>
          : cell.state === 'sending' ? <Button className={touch.finger} size="xs" variant="quiet" onClick={() => void stop(cell)}><Square size={11} aria-hidden />Stop</Button>
            : cell.state === 'live' && cell.seeUrl ? <Button className={touch.finger} asChild size="xs" variant="quiet"><a href={cell.seeUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={12} aria-hidden />See on Amazon</a></Button>
              : <Button className={touch.finger} size="xs" variant="quiet" onClick={() => show(cell.id, 'versions')}><History size={12} aria-hidden />History</Button>}
    </div>
  }
  const openOf = (line: DocLine) => { const order = markets.map(m => line.cells[m.code]).filter(Boolean) as CellView[], best = order.find(c => cellFits(c, filter)) ?? order.find(c => ['refused', 'draft', 'unknown'].includes(c.state)) ?? order[0] ?? Object.values(line.cells)[0]; return best.id }
  const newButton = <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={list && !markets.length ? 'No Amazon account is connected.' : null} onClick={() => setMaking({ product: null })}><Plus size={15} aria-hidden />New {word}</Button>
  const columns = { '--markets': String(Math.max(1, markets.length)) } as React.CSSProperties

  return <AreaPage title={word} kind="sheet" actions={newButton}>
    <div className={s.list} data-content-fill=""><PageMark is="blue-states" />
      <div className={s.listTop}>
        {narrow && newButton}
        <Input size="sm" type="search" fieldClassName={s.search} aria-label="Find a document" placeholder="Find by product or name …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={event => setText(event.target.value)} />
        <div className={s.states}>{FILTERS.filter(f => !f.rare || counts[f.id] > 0 || filter === f.id).map(f => <FilterChip key={f.id} className={touch.finger} pressed={filter === f.id} count={counts[f.id]} onClick={() => setFilter(x => (x === f.id ? null : f.id))}>{f.label}</FilterChip>)}</div>
        <span className={s.grow} />
        <span className={s.muted} role="status">{!list ? 'Reading…' : `${plural(docs.length, 'document')} · ${plural(markets.length, 'market')} · ${reading ? 'reading Amazon …' : lastRead ? `read from Amazon ${readWords(lastRead)}` : 'Amazon is not read yet'}`}</span>
        <Button size="sm" touch={narrow} variant="ghost" heldReason={!list || reading ? 'Reading…' : !markets.length ? 'No Amazon account is connected.' : null} onClick={() => void readAgain()}><RefreshCw size={14} aria-hidden />Read again</Button>
      </div>
      <div className={s.scroll}>
        {error && <div className={s.bannerLine}><Banner tone="danger" title="The documents could not be read." action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Banner></div>}
        {stopped.length > 0 && <div className={s.bannerLine}><Banner tone="warning" title={`Amazon did not answer for ${stopped.map(m => m.name).join(', ')}.`}>{stopped[0].error} What you see there is from the last good read.</Banner></div>}
        {!list ? !error && <div className={s.waiting} aria-busy="true">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} height={74} radius={0} />)}</div> : <>
          <div className={s.table} role="table" aria-label={story ? 'Brand Stories' : 'A+ documents'} style={columns}>
            <div className={s.head} role="row"><span role="columnheader">Document</span>{markets.map(m => <span role="columnheader" key={m.code}>{m.name}</span>)}<span role="columnheader" aria-label="Actions" /></div>
            {docs.map(d => <div className={s.doc} role="row" key={d.id}>
              <div className={s.docName} role="cell"><span className={s.docShot}><Picture source={{ url: d.photo }} px={104} /></span><span><b title={d.name}>{d.name}</b><small>{story ? (d.brand ?? 'No brand') : plural(d.products, 'product')} · {plural(d.asins, 'ASIN')} · {plural(d.modules, 'module')}</small>{d.premium && <Tag tone="info">Premium</Tag>}</span></div>
              {markets.map(m => cellView(d, m))}
              <div className={s.docAct} role="cell"><Button size="sm" touch={narrow} variant="secondary" onClick={() => show(openOf(d))}><Pencil size={14} aria-hidden />Open</Button></div>
            </div>)}
            {!docs.length && (filter || text.trim() || story || !without.length) && <div className={s.nothing} role="row"><span role="cell">{list.docs.length ? <>No document fits. <Button size="xs" variant="secondary" onClick={() => { setFilter(null); setText('') }}>Show all</Button></> : !markets.length ? 'No Amazon account is connected. Connect one under Settings › Channels.' : `There is no ${word} yet. Press “New ${word}”.`}</span></div>}
            {!story && (!filter || filter === 'missing') && without.map(p => <div className={s.doc} data-without="" role="row" key={p.productId}>
              <div className={s.docName} role="cell"><span className={s.docShot}><Picture source={{ url: p.photo }} px={104} /></span><span><b title={p.name}>{p.name}</b><small>1 product · {plural(p.asins, 'ASIN')}</small></span></div>
              <div className={s.withoutWords} role="cell">{list.readOnce ? 'No A+ content yet.' : 'Nexus knows no A+ content for it. Press “Read again” to ask Amazon.'} Start from a ready pattern{p.like ? `, or copy the one of ${p.like.name}` : ''}.</div>
              <div className={s.docAct} role="cell"><Button size="sm" touch={narrow} variant="tonal" onClick={() => setMaking({ product: p })}><Plus size={14} aria-hidden />Make</Button></div>
            </div>)}
          </div>
          {!story && !all && list.withoutTotal > list.without.length && (!filter || filter === 'missing') && <p className={s.under}><Button size="sm" variant="secondary" onClick={() => setAll(true)}>Show all {list.withoutTotal} products without A+ content</Button></p>}
          <p className={s.under}>{list.send.why ? `${list.send.why} You can prepare everything here. ` : ''}Amazon checks each document. That takes up to 7 working days. Nexus shows only the state that Amazon gives back.</p>
          {story && <div className={s.storyNote}><Banner tone="info" title="A Brand Story shows on every product of the brand.">It uses the same editor, the same checks and the same “Send to Amazon” as A+ content.</Banner></div>}
        </>}
      </div>
    </div>
    {doc && <Editor key={doc} kind={kind} id={doc} ai={ai} first={first} onClose={() => { setDoc(null); setFirst(null) }} onOpen={id => show(id)} onChanged={() => void load()} onTranslate={(from, market, into) => { const line = list?.docs.find(d => Object.values(d.cells).some(c => c.id === from)); if (ai.translate && !into && line) { const code = Object.keys(line.cells).find(c => line.cells[c].id === from)!; void copyPlain(line, market, code) } else setCopying({ from, name: line?.name ?? '', market, into }) }} />}
    {copying && <TranslateWindow kind={kind} {...copying} marketName={markets.find(m => m.code === copying.market)?.name ?? copying.market} onClose={() => setCopying(null)} onKept={d => { setCopying(null); void load(); setDoc(null); window.setTimeout(() => show(d.id), 0); done(`A draft for ${d.marketName} is ready. Read it before you send it.`) }} />}
    {making && list && <NewWindow kind={kind} markets={markets} brands={list.brands} product={making.product} onClose={() => setMaking(null)} onMade={d => { setMaking(null); void load(); show(d.id) }} />}
  </AreaPage>
}
