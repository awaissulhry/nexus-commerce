'use client'

/**
 * AI texts, step 2: read them. Left what stands there now, right the new one, both with an English line. Each field has its own
 * "Keep the old / Take the new". A claim that is not in the facts of the product stops until a person says what is true. There is
 * no button that takes all: a person reads each place.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, ChevronUp, Circle, Languages, LoaderCircle, RefreshCw, Send, ShieldCheck, TriangleAlert, Undo2 } from 'lucide-react'
import { EmptyState, ProgressBar, useNarrow } from '@/design-system/components'
import { Button, Input, SegmentedControl, Tag, Textarea } from '@/design-system/primitives'
import { ProductsPublishDialog } from '../_publication/dialog/ProductsPublishDialog'
import { send } from '../_tabs/api'
import { ChannelMark } from '../_tabs/ChannelMark'
import { marketWord, placeWord, plural } from '../_tabs/places'
import { useSay } from '../_tabs/useUndoBar'
import { Pic } from './Choose'
import { isOpen, kindLabel, letters, nextOpen, without, type Claim, type Draft, type Kind, type Run } from './model'
import s from './texts.module.css'

interface Work { texts: Partial<Record<Kind, string>>; take: Partial<Record<Kind, 'old' | 'new'>>; claims: Claim[] | null; keep: string[]; wish: string }
const ROWS: Record<Kind, number> = { title: 2, bullets: 6, text: 5, words: 2 }
const place = (d: Draft) => `${placeWord(d.channel, d.market)}${marketWord(d.market) ? '' : ` ${d.language.toUpperCase()}`}`

export function Read({ run, onPatch, writeHeld, takeHeld, onBack, onTaken }: { run: Run; onPatch: (d: Draft) => void; writeHeld: string | null; takeHeld: string | null; onBack: () => void; onTaken: (productIds: readonly string[]) => void }) {
  const narrow = useNarrow(), say = useSay(), drafts = run.drafts, size = narrow ? 'md' as const : 'sm' as const
  const [at, setAt] = useState<string | null>(null), [work, setWork] = useState<Record<string, Work>>({}), [busy, setBusy] = useState<string | null>(null), [publishing, setPublishing] = useState(false)
  const d = drafts.find((x) => x.id === at) ?? drafts.find((x) => x.state === 'READY') ?? drafts.find(isOpen) ?? null
  const w: Work = (d && work[d.id]) || { texts: {}, take: {}, claims: null, keep: [], wish: '' }
  const set = useCallback((id: string, patch: Partial<Work> | ((was: Work) => Partial<Work>)) => setWork((all) => { const was = all[id] ?? { texts: {}, take: {}, claims: null, keep: [], wish: '' }; return { ...all, [id]: { ...was, ...(typeof patch === 'function' ? patch(was) : patch) } } }), [])
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { top.current?.scrollTo({ top: 0 }) }, [d?.id])

  const text = (k: Kind) => w.texts[k] ?? d?.texts[k]?.text ?? '', take = (k: Kind) => w.take[k] ?? 'new'
  const claims = (w.claims ?? d?.claims ?? []).filter((c) => take(c.kind) === 'new' && !w.keep.includes(c.word))
  // A person changes a text: its claims are looked up again half a second later.
  const changed = d ? JSON.stringify(w.texts) : ''
  useEffect(() => {
    if (!d || changed === '{}' || d.state !== 'READY') return
    const id = d.id, timer = window.setTimeout(() => { void send<{ claims: Claim[] }>(`/products-tabs/texts/drafts/${id}/check`, { texts: Object.fromEntries(d.kinds.map((k) => [k, work[id]?.texts[k] ?? d.texts[k]?.text ?? ''])) }).then((a) => { if (a.data) set(id, { claims: a.data.claims }) }) }, 500)
    return () => window.clearTimeout(timer)
  }, [changed, d?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = (id: string | null) => { setAt(id) }
  const undo = useCallback((x: Draft) => async () => {
    const a = await send<{ stays: number }>(`/products-tabs/texts/drafts/${x.id}/undo`)
    if (a.data === null) return a.error
    onPatch({ ...x, state: 'READY', taken: 0, left: 0, canUndo: false }); setAt(x.id); onTaken([x.productId])
    return a.data.stays ? `${plural(a.data.stays, 'text')} was changed by a person since. It stays.` : null
  }, [onPatch, onTaken])
  const over = async () => {
    if (!d) return
    const chosen = Object.fromEntries(d.kinds.map((k) => [k, take(k)])), n = d.kinds.filter((k) => take(k) === 'new').length, texts = Object.fromEntries(d.kinds.map((k) => [k, text(k)]))
    const done: Draft = { ...d, state: n ? 'TAKEN' : 'LEFT', taken: n, left: d.kinds.length - n, canUndo: n > 0 }
    onPatch(done); go(nextOpen(drafts, d.id, new Set([d.id])))
    const a = await send<{ taken: number; ownStay: number }>(`/products-tabs/texts/drafts/${d.id}/take`, { take: chosen, texts, keep: w.keep })
    if (a.data === null) { onPatch(d); setAt(d.id); if (Array.isArray(a.body?.claims) && a.body.claims.length) set(d.id, { claims: a.body.claims as Claim[] }); say.failed(a.error); return }
    onTaken([d.productId])
    say.done(`${plural(n, 'text')} ${n === 1 ? 'is' : 'are'} in Nexus for ${place(d)}. Buyers see ${n === 1 ? 'it' : 'them'} after you publish.${a.data.ownStay ? ` ${plural(a.data.ownStay, 'size')} ${a.data.ownStay === 1 ? 'keeps its' : 'keep their'} own words.` : ''}`, undo(done))
  }
  const leave = async () => { if (!d) return; const done: Draft = { ...d, state: 'LEFT', taken: 0, left: d.kinds.length }; onPatch(done); go(nextOpen(drafts, d.id, new Set([d.id]))); const a = await send(`/products-tabs/texts/drafts/${d.id}/leave`); if (a.error !== null) { onPatch(d); setAt(d.id); say.failed(a.error) } else say.done(`${d.name}, ${place(d)}: nothing was changed.`, undo(done)) }
  const again = async () => {
    if (!d) return
    const id = d.id
    setBusy(id)
    const a = await send<Draft>(`/products-tabs/texts/drafts/${id}/write`, d.state === 'READY' ? { wish: w.wish.trim() || 'Write it in another way.', texts: Object.fromEntries(d.kinds.map((k) => [k, text(k)])) } : {})
    setBusy(null)
    if (a.data === null) { say.failed(a.error); return }
    onPatch(a.data)
    if (a.data.problem) say.failed(a.data.problem); else set(id, { texts: {}, claims: null, keep: [], wish: '' })
  }
  const takeOut = (c: Claim) => { if (d) set(d.id, (was) => ({ texts: { ...was.texts, [c.kind]: without(text(c.kind), c.word) }, claims: (was.claims ?? d.claims).filter((x) => !(x.kind === c.kind && x.word === c.word)) })) }
  const isTrue = async (c: Claim) => {
    if (!d) return
    setBusy(d.id)
    const a = await send<{ fact: string; undo: { productId: string; features: unknown } }>(`/products-tabs/texts/drafts/${d.id}/fact`, { claim: c.id, word: c.word })
    setBusy(null)
    if (a.data === null) { say.failed(a.error); return }
    const back = a.data.undo, before = w.claims ?? d.claims
    set(d.id, { claims: before.filter((x) => x.id !== c.id) }); onTaken([d.productId])
    say.done(`“${a.data.fact}” is a fact of ${d.name} now.`, async () => { const b = await send('/products-tabs/texts/fact/undo', back); if (b.error === null) set(d.id, { claims: before }); return b.error })
  }

  const read = drafts.filter((x) => !isOpen(x)), groups = useMemo(() => [...new Set(drafts.map((x) => x.productId))].map((id) => drafts.filter((x) => x.productId === id)), [drafts])
  const icon = (x: Draft) => (x.state === 'TAKEN' ? <Check size={14} className={s.ok} aria-label="taken over" /> : x.state === 'LEFT' ? <Check size={14} aria-label="left as it was" /> : x.state === 'FAILED' ? <TriangleAlert size={14} className={s.look} aria-label="not written" /> : x.state === 'READY' ? (x.claims.length ? <TriangleAlert size={14} className={s.look} aria-label="look at a word" /> : <Circle size={10} aria-label="not read" />) : <LoaderCircle size={13} className={s.spin} aria-label="is written" />)
  const small = (x: Draft) => (x.state === 'TAKEN' ? 'taken' : x.state === 'LEFT' ? 'left' : x.state === 'FAILED' ? 'not written' : x.state === 'READY' ? (x.claims.length ? `${x.claims.length} to look at` : '') : 'is written')
  const i = d ? drafts.indexOf(d) : -1, n = d ? d.kinds.filter((k) => take(k) === 'new').length : 0
  const long = d?.kinds.find((k) => take(k) === 'new' && letters(text(k), d.limits[k]?.unit ?? '') > (d.limits[k]?.max ?? Infinity)), blank = d?.kinds.find((k) => take(k) === 'new' && !text(k).trim())
  const taken = [...new Set(drafts.filter((x) => x.state === 'TAKEN').map((x) => x.productId))]
  return (
    <div className={s.read}>
      <aside className={s.listCol} aria-label="What is written">
        <div className={s.listHead}><b>{read.length} of {drafts.length} read</b><ProgressBar value={drafts.length ? (read.length / drafts.length) * 100 : 0} height={6} ariaLabel="Read" /><span className={s.quiet}>{plural(read.reduce((k, x) => k + x.taken, 0), 'text')} taken over, {read.reduce((k, x) => k + x.left, 0)} left as they were</span></div>
        <div className={s.scroll}>
          {groups.map((g) => (
            <div className={s.group} key={g[0].productId}>
              <span className={s.prod}><Pic src={g[0].photo} /><span><b title={g[0].name}>{g[0].name}</b></span></span>
              {g.map((x) => <Button variant="quiet" inline key={x.id} className={s.where} aria-current={d?.id === x.id ? 'true' : undefined} onClick={() => go(x.id)}>{icon(x)}<span>{place(x)}</span><small>{small(x)}</small></Button>)}
            </div>
          ))}
        </div>
      </aside>
      {!d ? (
        <section className={s.main}><EmptyState title={read.length ? 'You have read all of them' : 'There is nothing to read'} description={read.length ? `${plural(read.reduce((k, x) => k + x.taken, 0), 'text')} are in Nexus. Buyers see them after you publish.` : undefined}
          action={<span className={s.ends}>{taken.length > 0 && <Button variant="primary" onClick={() => setPublishing(true)}><Send size={14} aria-hidden /> Publish {taken.length === 1 ? 'the product' : plural(taken.length, 'product')}…</Button>}<Button onClick={onBack}>Back to choosing</Button></span>} /></section>
      ) : (
        <section className={s.main} aria-label={`${d.name}, ${place(d)}`}>
          <header className={s.top}>
            <Pic src={d.photo} />
            <div className={s.min0}>
              <h2>{[d.name, d.colours].filter(Boolean).join(', ')} <ChannelMark channel={d.channel} market={marketWord(d.market) || d.language.toUpperCase()} /></h2>
              <span className={s.facts}><ShieldCheck size={13} aria-hidden /> {d.facts.length ? <>Facts it used: {d.facts.slice(0, 7).map((f) => <Tag key={f.key} title={`${f.label}: ${f.value}`}>{f.value.length > 34 ? `${f.value.slice(0, 33)}…` : f.value}</Tag>)}{d.facts.length > 7 && ` +${d.facts.length - 7}`}</> : 'It named no fact of the product. Read it with care.'}</span>
            </div>
            {(d.state === 'READY' || d.state === 'FAILED') && <form className={s.again} onSubmit={(e) => { e.preventDefault(); void again() }}>{d.state === 'READY' && <Input size={size} touch={narrow} value={w.wish} onChange={(e) => set(d.id, { wish: e.target.value })} placeholder={narrow ? 'What to change' : 'What to change: shorter, the fit…'} aria-label="Say what to change" />}<Button type="submit" size={size} touch={narrow} heldReason={writeHeld ?? (busy === d.id ? 'Nexus writes it now.' : null)}><RefreshCw size={13} aria-hidden /> Write again</Button></form>}
          </header>
          <div className={s.fields} ref={top}>
            {d.state === 'WAITS' || d.state === 'WRITING' ? <EmptyState title="Nexus writes these texts now" description="It takes a few seconds. You can read another place meanwhile." />
              : d.state === 'FAILED' ? <EmptyState title="These texts were not written" description={d.problem ?? undefined} action={<Button heldReason={writeHeld ?? (busy === d.id ? 'Nexus writes it now.' : null)} onClick={() => void again()}>Try again</Button>} /> : <>
                {!isOpen(d) && <p className={s.doneNote}>{d.state === 'TAKEN' ? `You took over ${plural(d.taken, 'text')} here.` : 'You left everything as it was here.'} <Button size="sm" heldReason={takeHeld} onClick={() => void undo(d)().then((no) => { if (no) say.failed(no) })}><Undo2 size={13} aria-hidden /> Undo</Button></p>}
                <div className={s.colHead}><span>Stands there now</span><span>New, from AI. You can change it here</span></div>
                {d.kinds.map((k) => {
                  const f = d.texts[k], v = text(k), limit = d.limits[k], used = letters(v, limit?.unit ?? ''), too = !!limit && used > limit.max, edited = w.texts[k] !== undefined && w.texts[k] !== f?.text
                  return (
                    <section className={s.field} key={k} data-old={take(k) === 'old' || undefined} aria-label={kindLabel(k)}>
                      <header className={s.fieldHead}><b>{kindLabel(k)}</b><span className={too ? s.look : undefined}>{limit ? `${used} of ${limit.max} ${limit.unit}` : used}</span><span className={s.push}><SegmentedControl size={narrow ? 'md' : 'sm'} touch={narrow} ariaLabel={`${kindLabel(k)}: which one`} value={take(k)} onChange={(x) => set(d.id, (was) => ({ take: { ...was.take, [k]: x as 'old' } }))} options={[{ value: 'old', label: f?.old ? 'Keep the old' : 'Leave it empty' }, { value: 'new', label: 'Take the new' }]} /></span></header>
                      <div className={s.pair}>
                        <div className={s.old}>{f?.old ? <><p lang={d.language}>{f.old.replace(/<[^>]*>/g, ' ')}</p>{f.oldEnglish && <p className={s.en}>{f.oldEnglish}</p>}</> : <p className={s.empty}>Empty</p>}</div>
                        <div className={s.new}>
                          <Textarea lang={d.language} aria-label={`New ${kindLabel(k).toLowerCase()}`} rows={ROWS[k]} honourRows value={v} readOnly={!isOpen(d)} onChange={(e) => set(d.id, (was) => ({ texts: { ...was.texts, [k]: e.target.value } }))} />
                          {f?.english && <p className={s.en}>{f.english}{edited && ' (the English line of the text before your change)'}</p>}
                          {claims.filter((c) => c.kind === k).map((c) => (
                            <div className={s.check} role="alert" key={c.id + c.word}><TriangleAlert size={14} aria-hidden /><span>{c.why === 'BRAND' ? <>“{c.word}” is a word that your brand never uses.</> : <>“{c.word}” ({c.english}) is not in the facts of this product.</>}</span>
                              <Button size="xs" touch={narrow} onClick={() => takeOut(c)}>Take it out</Button>
                              {c.fact ? <Button size="xs" touch={narrow} heldReason={takeHeld ?? (busy === d.id ? 'One moment…' : null)} onClick={() => void isTrue(c)}>It is true: add the fact</Button> : <Button size="xs" touch={narrow} onClick={() => set(d.id, (was) => ({ keep: [...was.keep, c.word] }))}>Use it here</Button>}</div>
                          ))}
                        </div>
                      </div>
                    </section>
                  )
                })}
                {d.pages > 1 && d.kinds.includes('title') && <p className={s.quiet}>On Amazon each size has its own page: Nexus puts the colour and the size after the title. A size with its own words keeps them.</p>}
              </>}
          </div>
          <footer className={s.foot}>
            <Button variant="primary" touch={narrow} heldReason={takeHeld ?? (d.state !== 'READY' ? (isOpen(d) ? 'These texts are not ready.' : 'You have answered this one.') : claims.length ? `First look at the word “${claims[0].word}”.` : long ? `${kindLabel(long)} is too long.` : blank ? `${kindLabel(blank)} is empty.` : null)} onClick={() => void over()}><Check size={14} aria-hidden /> {n ? `Take over ${n} and go on` : 'Keep the old and go on'} <ArrowRight size={14} aria-hidden /></Button>
            <Button touch={narrow} heldReason={isOpen(d) ? null : 'You have answered this one.'} onClick={() => void leave()}>Leave all as it is</Button>
            <Button variant="quiet" className="icon" aria-label="The one before" heldReason={i > 0 ? null : 'This is the first one.'} onClick={() => go(drafts[i - 1].id)}><ChevronUp size={15} aria-hidden /></Button><Button variant="quiet" className="icon" aria-label="The next one" heldReason={i < drafts.length - 1 ? null : 'This is the last one.'} onClick={() => go(drafts[i + 1].id)}><ChevronDown size={15} aria-hidden /></Button>
            <span className={s.saved}><Languages size={14} aria-hidden className={s.inline} /> Saved in Nexus only. Buyers see it after “Publish”.</span>
            <Button variant="link" className={`${s.push} ${s.saved}`} onClick={onBack}>Back to choosing</Button>
          </footer>
        </section>
      )}
      {publishing && <ProductsPublishDialog productIds={taken} familyCount={taken.length} onClose={() => setPublishing(false)} />}
    </div>
  )
}
