'use client'

/**
 * "Make ready": one product for one place. Everything the channel asks in one window; what is missing is open and has a
 * suggestion. The category and the facts go into a draft; "Publish…" opens the publish window, and that one asks one last time.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, ImageOff, Lock, Plus, Search, Send, Sparkles } from 'lucide-react'
import { EmptyState, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Select, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { AiFacts } from '../../products/_ai-facts/AiFacts'
import { read, send } from '../../products/_tabs/api'
import { ChannelMark } from '../../products/_tabs/ChannelMark'
import { CHANNEL_NAME, placeWord, plural, textsFor } from '../../products/_tabs/places'
import { useSay } from '../../products/_tabs/useUndoBar'
import { asksWords, keptTyped, rulesOf, studioAt, type AskedFact, type CategoryOption, type ReadyCheck, type ReadyView } from './model'
import s from './listings.module.css'

export function MakeReady({ id, spot, name, held, onClose, onChanged, onPublish }: { id: string; spot: string; name: string; held: string | null; onClose: () => void; onChanged: () => void; onPublish: (productIds: string[], spots: Array<{ spot: string; accountId: string }>) => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, router = useRouter(), say = useSay(), { has } = useAuth()
  const [view, setView] = useState<ReadyView | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), [asking, setAsking] = useState<string | null>(null), [noWord, setNoWord] = useState<{ field: string; words: string } | null>(null), [also, setAlso] = useState(false)
  const [cat, setCat] = useState<CategoryOption | null>(null), [facts, setFacts] = useState<Record<string, string>>({}), [seek, setSeek] = useState<string | null>(null), [hits, setHits] = useState<{ items: Array<{ id: string; name: string; path: string }>; known: boolean } | null>(null), [ai, setAi] = useState(false)
  const take = useCallback((v: ReadyView) => { setView(v); setProblem(null); setFacts(Object.fromEntries(v.facts.map((f) => [f.field, f.value]))); setCat((was) => was ?? (v.category && !v.category.current ? v.category.options[0] ?? null : null)) }, [])
  const load = useCallback(async () => { const a = await read<ReadyView>(`/products-tabs/missing/${id}?place=${spot}`); if (a.data) take(a.data); else setProblem(a.error) }, [id, spot, take])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (seek === null || seek.trim().length < 2) { setHits(null); return }
    const timer = window.setTimeout(() => { void read<typeof hits>(`/products-tabs/categories?${new URLSearchParams({ place: spot, q: seek.trim() })}`).then((a) => { if (a.data) setHits(a.data) }) }, 300)
    return () => window.clearTimeout(timer)
  }, [seek, spot])

  /** The AI's window saved something: the open part is read again, and what the person typed here stays. */
  const again = async () => { onChanged(); const mine = facts, a = await read<ReadyView>(`/products-tabs/missing/${id}?place=${spot}`); if (a.data) { take(a.data); setFacts(keptTyped(a.data.facts, mine)) } }
  const aiHelps = !!view && ['AMAZON', 'EBAY'].includes(view.channel) && (view.facts.length > 0 || (!!view.category && !view.category.current))
  /** Saves what is chosen here into the draft. Answers a problem, or null. */
  const save = async (): Promise<string | null> => {
    if (!view) return 'Nexus is still reading.'
    const chosen = cat && cat.id !== view.category?.current?.id ? cat.id : undefined, typed = Object.fromEntries(Object.entries(facts).filter(([, v]) => v.trim()))
    if (!chosen && !view.facts.length) return null
    const a = await send<{ undo: unknown }>(`/products-tabs/missing/${id}`, { place: spot, categoryId: chosen, facts: typed })
    if (a.data === null) return a.error
    const undo = a.data.undo
    onChanged()
    say.done(`${name}: saved as a draft for ${placeWord(view.channel, view.market)}. Nothing was sent.`, async () => { const b = await send('/products-tabs/missing/undo', { undo }); onChanged(); void load(); return b.error })
    return null
  }
  /** The AI proposes the word of this market; the person reads it in the box before it is saved. */
  const translate = async (f: AskedFact) => {
    if (!view || !f.other) return
    setAsking(f.field); setNoWord(null)
    const a = await send<{ words: Record<string, string> }>(`/products-tabs/copy/${id}/words`, { items: [{ key: f.field, label: f.label, value: f.other.words, spot, options: f.options, max: f.max ?? null }] })
    setAsking(null)
    const word = a.data?.words[f.field]
    if (a.data !== null && word) setFacts((x) => ({ ...x, [f.field]: word }))
    else setNoWord({ field: f.field, words: a.data === null ? a.error : `The AI found no word that means the same. ${f.options ? 'Choose' : 'Type'} it yourself.` })
  }
  const later = async () => { setBusy(true); const no = await save(); setBusy(false); if (no) setProblem(no); else onClose() }
  const publish = async () => {
    if (!view) return
    setBusy(true)
    const no = await save()
    if (no) { setBusy(false); setProblem(no); return }
    // What was just chosen can ask for more: the window looks again before it goes on.
    const a = await read<ReadyView>(`/products-tabs/missing/${id}?place=${spot}`)
    setBusy(false)
    if (!a.data) { setProblem(a.error); return }
    if (a.data.checks.some((c) => !c.ok)) { take(a.data); setProblem('Something is still missing. It is open below.'); return }
    onPublish(view.productIds, [{ spot, accountId: view.accountId }, ...(also && view.also[0] ? [{ spot: view.also[0].spot, accountId: view.also[0].accountId }] : [])])
  }
  const act = (c: ReadyCheck) => {
    if (!view || !c.act) return
    if (c.act.to === 'texts') router.push(c.ok ? studioAt(id, view) : textsFor([id], spot))
    else if (c.act.to === 'mapping') router.push(rulesOf(view))
    else if (c.act.to === 'codes') router.push(`/products/${id}/edit/studio?tab=sheet`)
    else router.push(c.act.to === 'images' ? studioAt(id, view, 'images') : studioAt(id, view))
  }
  const channel = view ? CHANNEL_NAME[view.channel] ?? view.channel : '', place = placeWord(spot.split(':')[0], spot.split(':')[1])
  const willDo = !!view && view.checks.every((c) => c.ok || (c.id === 'category' && !!(cat || view.category?.current) && view.facts.every((f) => (facts[f.field] ?? '').trim())))
  const other = view?.also[0], money = view && view.preview.priceCents !== null ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: view.preview.currency }).format(view.preview.priceCents / 100) : null
  const open = (c: ReadyCheck) => c.id === 'category' && !c.ok && !!view?.category
  const ordered = view ? [...view.checks].sort((a, b) => Number(a.ok) - Number(b.ok)) : []
  const options = view?.category ? [...view.category.options, ...(cat && !view.category.options.some((o) => o.id === cat.id) ? [cat] : [])] : []
  if (ai && view) return <AiFacts target={{ productId: id, channel: view.channel, market: view.market, accountId: view.accountId, place }} onClose={() => setAi(false)} onSaved={() => void again()} />
  return (
    <Modal open onClose={onClose} size="xxl" sheet={narrow} title={view ? `${name} on ${view.place}` : name} subtitle={view ? `${view.colours ? `${plural(view.colours, 'colour')}, ` : ''}${plural(view.sizes, 'size')}. ${asksWords(channel, view.checks)}` : undefined}
      footer={<>{other && <Checkbox label={`Also on ${other.place}, with the ${other.language} text`} checked={also} disabled={!other.ready} onChange={() => setAlso((x) => !x)} />}<span className="grow" /><Button touch={narrow} heldReason={held ?? (busy ? 'Saving…' : !view ? 'Nexus is still reading.' : null)} onClick={() => void later()}>Save, publish later</Button><Button touch={narrow} variant="primary" heldReason={held ?? (busy ? 'Saving…' : !view ? 'Nexus is still reading.' : !willDo ? `First: ${view.checks.filter((c) => !c.ok).map((c) => c.label.toLowerCase()).join(', ')}.` : null)} onClick={() => void publish()}><Send size={14} aria-hidden /> Publish on {place}…</Button></>}>
      {problem && <p className={s.problem} role="alert">{problem}</p>}
      {!view ? (problem ? <EmptyState title="Nexus could not read this" action={<Button size="sm" onClick={() => void load()}>Try again</Button>} /> : <div className={s.col} aria-busy="true">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} height={38} />)}</div>) : (
        <div className={s.two}>
          <div className={s.checks}>
            {ordered.map((c) => (open(c) ? (
              <div className={s.check} data-open="" key={c.id}>
                <i className={s.sign} role="img" aria-label="missing"><Plus size={13} aria-hidden /></i><b>{c.label}</b>
                <div>
                  {aiHelps && <div className={s.aiAsk}><span>{view.category!.current ? `The AI can look for the ${view.facts.length === 1 ? 'fact' : 'facts'} in what the product says.` : `The AI can look for the ${view.channel === 'AMAZON' ? 'kind' : 'category'} and the facts.`} You see the cost first, and you tick what is right.</span><Button size={size} touch={narrow} heldReason={has('ai.run') ? held ?? (busy ? 'Saving…' : null) : 'You do not have the right to use the AI. Ask an owner.'} onClick={() => setAi(true)}><Sparkles size={13} aria-hidden /> AI fills the facts…</Button></div>}
                  {view.category!.current && !view.facts.length ? null : options.map((o) => <RadioCard key={o.id} name="cat" title={o.name} description={[o.path.split(/\s*[›>]\s*/).slice(0, -1).join(' › '), o.of ? `${o.like} of ${o.of} like this one ${o.like === 1 ? 'is' : 'are'} here` : ''].filter(Boolean).join(' · ') || undefined} checked={(cat?.id ?? view.category!.current?.id) === o.id} selected={(cat?.id ?? view.category!.current?.id) === o.id} onChange={() => setCat(o)} />)}
                  {!options.length && <span className={s.quiet}>No product like this one is on {view.place} yet, so Nexus has no suggestion.</span>}
                  {view.channel === 'AMAZON' && <p className={s.note}>A product has one kind on Amazon. What you choose here counts for this product on ALL Amazon markets, not only on {view.place}.</p>}
                  {seek === null ? <Button variant="link" size="sm" onClick={() => setSeek('')}>Look for {options.length ? 'another' : 'a'} {view.channel === 'AMAZON' ? 'kind' : 'category'}</Button> : (
                    <div className={s.seek}>
                      <Input size={size} touch={narrow} autoFocus type="search" leadingIcon={<Search size={13} aria-hidden />} aria-label="Look for a category" placeholder={view.channel === 'EBAY' && view.market === 'DE' ? 'Motorradhose…' : 'What is it?'} value={seek} onChange={(e) => setSeek(e.target.value)} />
                      {hits && (hits.items.length ? <ul>{hits.items.map((h) => <li key={h.id}><Button variant="quiet" block wrap className={s.hit} onClick={() => { setCat({ id: h.id, name: h.name, path: h.path, like: 0, of: 0 }); setSeek(null) }}><b>{h.name}</b><small>{h.path}</small></Button></li>)}</ul> : <span className={s.quiet}>{hits.known ? 'Nothing matches.' : `The categories of ${view.place} are not downloaded yet. Do it in Channels, Field mapping.`}</span>)}
                    </div>
                  )}
                  {view.facts.length > 0 && <>
                    <span className={s.quiet}><Sparkles size={13} aria-hidden className={s.inline} /> It asks {plural(view.facts.length, 'more fact')}.{view.facts.some((f) => f.from) ? ' Nexus took what it knows from the product:' : ''}</span>
                    <div className={s.asks}>{view.facts.map((f) => <div key={f.field}><Field label={f.label}>{f.options ? <Select size={size} touch={narrow} value={facts[f.field] ?? ''} onChange={(e) => setFacts((x) => ({ ...x, [f.field]: e.target.value }))}><option value="">Choose…</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select> : <Input size={size} touch={narrow} value={facts[f.field] ?? ''} onChange={(e) => setFacts((x) => ({ ...x, [f.field]: e.target.value }))} />}</Field>
                      {f.other && !facts[f.field] && <span className={s.otherWords}><span>{f.other.language}: “{f.other.words}”</span><Button size="xs" touch={narrow} aria-label={`Translate ${f.label}`} heldReason={has('ai.run') ? (asking ? 'The AI looks for the word…' : null) : 'You do not have the right to use the AI. Ask an owner.'} onClick={() => void translate(f)}><Sparkles size={12} aria-hidden /> Translate</Button>{noWord?.field === f.field && <span className={s.noWord} role="alert">{noWord.words}</span>}</span>}
                    </div>)}</div>
                  </>}
                </div>
              </div>
            ) : (
              <div className={s.check} key={c.id + c.label} data-miss={!c.ok || undefined}><i className={s.sign} role="img" aria-label={c.ok ? 'done' : 'missing'}>{c.ok ? <Check size={13} aria-hidden /> : <Plus size={13} aria-hidden />}</i><b>{c.label}</b><span>{c.words}{c.locked && <> <Lock size={12} aria-label="locked" className={s.inline} /> {c.locked}</>}</span>{c.act ? <Button size="xs" touch={narrow} onClick={() => act(c)}>{c.act.label}</Button> : <span />}</div>
            )))}
          </div>
          <aside className={s.preview}>
            <div className={s.shot}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {view.preview.photo ? <img src={view.preview.photo} alt="" /> : <span className={s.noShot}><ImageOff size={22} aria-hidden /></span>}
              <div className={s.shotWords}>
                <ChannelMark channel={view.channel} market={view.market} />
                <h3 lang={view.preview.translated ? view.language : undefined}>{view.preview.title}</h3>
                {!view.preview.translated && <p className={s.quiet}>This title is not in the language of the buyers yet.</p>}
                <span className={s.price}>{money ?? 'No price yet'}</span>
                <span className={s.sizes}>{view.preview.sizes.slice(0, 24).map((z, i) => <span key={z.label + i} data-out={z.out || undefined}>{z.label}</span>)}{view.preview.sizes.length > 24 && <span>+{view.preview.sizes.length - 24}</span>}</span>
                {view.preview.out && <p className={s.quiet}>{view.preview.out} {channel} shows it grey.</p>}
              </div>
            </div>
            <p className={s.quiet}>This is about how the buyer sees it. “Publish” asks one last time, then sends {plural(view.sizes, 'size')}.</p>
          </aside>
        </div>
      )}
    </Modal>
  )
}
