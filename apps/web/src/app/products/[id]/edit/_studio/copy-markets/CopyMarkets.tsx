'use client'

/**
 * "Copy to other markets…" (2026-12-24; it was "Broadcast", grey since the sheet exists): facts of this place for other places of
 * the same product. Left: which places, which facts, only empty fields. Right: each value, old → new. A word that is not in the
 * list of the other place, or a text in another language, waits for a person: picked, typed, or proposed by the AI and looked at.
 * The account of the sheet is the one it copies from, every place is named with its account, and nothing is ticked before a person looked.
 * Saved in Nexus only, with Undo. Prices, stock, colours and sizes are never copied.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Banner, EmptyState, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, Select, Skeleton } from '@/design-system/primitives'
import { send } from '../../../../_tabs/api'
import { plural } from '../../../../_tabs/places'
import { SteadyWords } from '../../../../../_shared/steady-words/SteadyWords'
import { UndoMessage } from '../../../../next/UndoMessage'
import { canTake, forWhom, keptTicks, keptWords, placeName, readyKeys, stopOf, toAsk, valueOf, withWords, writesOf, type CopyItem, type CopyPlan, type Typed } from './model'
import { pressOnce } from './pressOnce'
import s from './copy.module.css'

export interface CopyTarget { productId: string; from: string; /** The account the sheet shows. */ account?: string; productIds: string[] }

export function CopyMarkets({ target: asked, held, onClose, onSaved }: { target: CopyTarget; held: string | null; onClose: () => void; onSaved: () => void }) {
  // The sheet behind the window draws itself again and again: only other rows or another place are another target. Else the choice would start anew.
  const target = useMemo((): CopyTarget => ({ productId: asked.productId, from: asked.from, account: asked.account, productIds: asked.productIds }), [asked.productId, asked.from, asked.account, asked.productIds])
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { toast } = useToast()
  const [plan, setPlan] = useState<CopyPlan | null>(null), [problem, setProblem] = useState<string | null>(null), [to, setTo] = useState<string[] | null>(null), [facts, setFacts] = useState<string[] | null>(null), [onlyEmpty, setOnlyEmpty] = useState(true)
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), [typed, setTyped] = useState<Typed>({}), [ai, setAi] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState<string | null>(null), run = useRef(0), seen = useRef<readonly CopyItem[]>([]), said = useRef<Typed>({})
  const load = useCallback(async (places: string[] | null, chosen: string[] | null, empty: boolean) => {
    const mine = ++run.current
    setBusy('Nexus reads the other places…')
    const a = await send<CopyPlan>(`/products-tabs/copy/${target.productId}/plan`, { from: target.from, account: target.account, to: places ?? [], facts: chosen ?? undefined, onlyEmpty: empty, productIds: target.productIds })
    if (mine !== run.current) return
    if (a.data === null) { setBusy(null); setProblem(a.error); return }
    // The first look only learns the places; then the ones of the same language are ticked.
    if (places === null) { const first = a.data.places.filter((p) => p.first).map((p) => p.spot), start = first.length ? first : a.data.places.slice(0, 1).map((p) => p.spot); setPlan(a.data); setTo(start); setFacts(a.data.facts.filter((f) => !f.text).map((f) => f.key)); return }
    setBusy(null); setPlan(a.data); setProblem(null)
    const before = seen.current, now = a.data.items
    seen.current = now; setTicks((t) => keptTicks(t, before, now))
  }, [target])
  useEffect(() => { void load(null, null, true) }, [load])
  useEffect(() => { if (to === null) return; if (!to.length) { run.current++; setBusy(null); setPlan((p) => p && { ...p, items: [] }); return } const timer = window.setTimeout(() => void load(to, facts, onlyEmpty), 300); return () => window.clearTimeout(timer) }, [to, facts, onlyEmpty, load])

  const items = useMemo(() => plan?.items ?? [], [plan]), writes = useMemo(() => writesOf(items, ticks, typed), [items, ticks, typed]), asks = useMemo(() => toAsk(items, typed), [items, typed])
  const flip = (list: readonly string[], key: string) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key])
  const put = (i: CopyItem, value: string) => { said.current = { ...said.current, [i.key]: value }; setTyped(said.current); setAi((a) => { const n = new Set(a); n.delete(i.key); return n }); setTicks((t) => { const n = new Set(t); if (stopOf(i, { [i.key]: value })) n.delete(i.key); else n.add(i.key); return n }) }
  const propose = async () => {
    setBusy('The AI looks for the words…')
    const a = await send<{ words: Record<string, string> }>(`/products-tabs/copy/${target.productId}/words`, { items: asks.map(({ key, label, from, spot, options, open, max }) => ({ key, label, value: from, spot, options: open ? null : options, max })) })
    setBusy(null)
    if (a.data === null) { setProblem(a.error); return }
    const next = withWords(said.current, a.data.words), n = next.taken.length
    said.current = next.typed; setTyped(next.typed); setAi((x) => new Set([...x, ...next.taken]))
    toast(n ? `${plural(n, 'proposal')} to look at. Tick what is right.` : 'The AI found no word that means the same.', n ? 'success' : 'info')
  }
  const tickAll = (keys: readonly string[], on: boolean) => setTicks((t) => { const n = new Set(t); for (const k of keys) if (on) n.add(k); else n.delete(k); return n })
  const save = async () => {
    setBusy('Saving…')
    const a = await pressOnce<{ saved: number; undo: unknown; problems: Array<{ spot: string; words: string }> }>(`/products-tabs/copy/${target.productId}/do`, { writes })
    setBusy(null)
    if (a.data === null) { setProblem(a.error); return }
    const { saved, undo, problems } = a.data, name = (spot: string) => { const p = plan?.places.find((x) => x.spot === spot); return p ? placeName(p) : spot }
    if (saved) { onSaved(); toast(<UndoMessage words={`${plural(saved, 'value')} copied. Nothing was sent.`} onUndo={async () => { const b = await pressOnce<{ kept: number }>('/products-tabs/copy/undo', { undo }); onSaved(); return b.data ? keptWords(b.data.kept) : b.error }} />, 'success', { duration: 12_000 }) }
    if (problems.length) { setProblem(problems.map((p) => `${name(p.spot)}: ${p.words}`).join(' ')); void load(to, facts, onlyEmpty) } else onClose()
  }
  const wait = busy && (!plan || to === null || busy.startsWith('Nexus reads'))
  return (
    <Modal open onClose={onClose} size="xxl" sheet={narrow} title="Copy to other markets" subtitle={plan ? `From ${placeName(plan.from)}. Prices, stock, colours and sizes are never copied.` : undefined}
      footer={<><span className={s.quiet}>Saved in Nexus only. “Publish” sends it when you say so.</span><span className="grow" /><Button touch={narrow} onClick={onClose}>Not now</Button><Button touch={narrow} variant="primary" heldReason={held ?? busy ?? (writes.length ? null : 'Tick at least one value.')} onClick={() => void save()}><SteadyWords now={writes.length ? `Copy ${plural(writes.length, 'value')}` : 'Copy'} all={['Copy', `Copy ${plural(items.length, 'value')}`]} /></Button></>}>
      {problem && <Banner tone="warning" action={!plan && <Button size="sm" onClick={() => { setProblem(null); void load(null, null, onlyEmpty) }}>Try again</Button>}>{problem}</Banner>}
      {(plan || !problem) && <div className={s.two}>
        <div className={s.choose}>
          <section aria-label="Which places"><h3>Where to</h3>{!plan ? <Skeleton height={90} /> : plan.places.length ? plan.places.map((p) => <Checkbox key={p.spot} label={`${placeName(p)}${p.listed ? '' : ', not listed yet'}`} checked={to?.includes(p.spot) ?? false} onChange={() => setTo((x) => flip(x ?? [], p.spot))} />) : <p className={s.quiet}>No other market of Amazon or eBay is connected.</p>}</section>
          <Checkbox label="Only fields that are empty there" checked={onlyEmpty} onChange={() => setOnlyEmpty((x) => !x)} />
          <section aria-label="Which facts"><h3>What</h3>{!plan ? <Skeleton height={160} /> : plan.facts.map((f) => <Checkbox key={f.key} label={f.label} checked={facts?.includes(f.key) ?? false} onChange={() => setFacts((x) => flip(x ?? [], f.key))} />)}</section>
        </div>
        <div className={s.look} aria-busy={!!wait}>
          {!plan || wait ? <><p className={s.quiet} role="status">{busy}</p>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={40} />)}</> : !items.length ? <EmptyState title={to?.length ? 'Nothing to copy' : 'Tick a place'} description={to?.length ? 'Tick a fact on the left.' : undefined} /> : (
            <>
              {asks.length > 0 && <div className={s.ask}><Sparkles size={15} aria-hidden /><span className={s.askWords}>{plural(asks.length, 'value')} {asks.length === 1 ? 'needs' : 'need'} another word there.</span><Button size={size} touch={narrow} heldReason={busy ?? plan.aiProblem} onClick={() => void propose()}>Let the AI propose</Button></div>}
              {plan.places.filter((p) => to?.includes(p.spot)).map((p) => { const mine = items.filter((i) => i.spot === p.spot), open = mine.filter(canTake), rest = mine.filter((i) => !canTake(i)), ready = readyKeys(mine), on = ready.filter((k) => ticks.has(k)).length; return (
                <section key={p.spot} aria-label={placeName(p)}>
                  <h3>{placeName(p)}{!p.listed && <Pill size="sm" tone="neutral">a draft is made</Pill>}</h3>
                  {ready.length > 1 && <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < ready.length }} label={`All ${ready.length} that fit as they are`} checked={on === ready.length} onChange={() => tickAll(ready, on < ready.length)} />}
                  {open.map((i) => { const stop = stopOf(i, typed), v = valueOf(i, typed); return (
                    <div className={s.row} key={i.key} data-on={ticks.has(i.key) || undefined}>
                      <Checkbox aria-label={`${i.label} for ${placeName(p)}`} checked={ticks.has(i.key)} disabled={!!stop} onChange={() => setTicks((t) => { const n = new Set(t); if (n.has(i.key)) n.delete(i.key); else n.add(i.key); return n })} />
                      <span className={s.fact}><b>{i.label}</b><small>{forWhom(i)}</small></span>
                      <span className={s.old} title={i.was || undefined}>{i.was || 'empty'}</span><ArrowRight size={14} aria-hidden />
                      <span className={s.new}>
                        {i.options && !i.open ? <Select size={size} touch={narrow} aria-label={`${i.label} on ${placeName(p)}`} value={v} onChange={(e) => put(i, e.target.value)}><option value="">Pick a word…</option>{i.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                          : i.state === 'LANGUAGE' ? <Input size={size} touch={narrow} aria-label={`${i.label} on ${placeName(p)}`} placeholder={`in ${p.languageName}`} value={v} onChange={(e) => put(i, e.target.value)} /> : <span className={s.value} title={v}>{v}</span>}
                        <small>{ai.has(i.key) ? 'Proposed by AI. Look, then tick' : i.note ?? (stop && v ? stop : null)}{i.state === 'LANGUAGE' && !ai.has(i.key) && `: “${i.from.length > 60 ? `${i.from.slice(0, 59)}…` : i.from}”`}</small>
                      </span>
                    </div>
                  ) })}
                  {rest.length > 0 && <p className={s.quiet}>{[['SAME', 'the same already'], ['KEEPS', 'filled there, stays'], ['NONE', 'no such field there'], ['LOCKED', 'locked there']].flatMap(([state, words]) => { const names = [...new Set(rest.filter((i) => i.state === state).map((i) => i.label))]; return names.length ? [`${names.join(', ')}: ${words}`] : [] }).join(' · ')}.</p>}
                </section>
              ) })}
            </>
          )}
        </div>
      </div>}
    </Modal>
  )
}
