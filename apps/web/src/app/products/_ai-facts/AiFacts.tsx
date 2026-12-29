'use client'

/**
 * "AI fills the facts" (29 December 2026), one window for Make ready and for the sheet of the studio. One press asks the AI, the most it
 * can cost stands beside it. Without a category the AI names up to three and a person takes one; then it looks for the facts. Each fact
 * stands old → new with the words of the product it was read from; the person ticks. Saved in Nexus only, with Undo.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Banner, EmptyState, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Select, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useCommandKey } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { downloadFieldLists } from '../[id]/edit/_studio/sheet/channel/missingFields'
import { pressOnce } from '../[id]/edit/_studio/copy-markets/pressOnce'
import { UndoMessage } from '../next/UndoMessage'
import { read } from '../_tabs/api'
import { plural } from '../_tabs/places'
import { choiceOf, costWords, goesOn, keptWords, placeKey, silentWords, sourceWords, spentWords, stopOf, sureOnes, valueOf, writesOf, yoursWords, type AiAnswer, type AiLook, type AiWhich, type Typed } from './model'
import s from './aiFacts.module.css'

export interface AiFactsTarget { productId: string; channel: string; market: string; accountId?: string | null; /** `Amazon DE` */ place: string }
const NO_AI = 'You need the right to use the AI and the right to change products. Ask an owner.'
const door = (id: string, what = '') => `/products-tabs/ai-facts/${encodeURIComponent(id)}${what}`

export function AiFacts({ target: { productId, channel, market, accountId, place }, onClose, onSaved }: { target: AiFactsTarget; onClose: () => void; onSaved: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), { toast } = useToast(), key = useCommandKey(), may = has('ai.run') && has('products.edit')
  const [look, setLook] = useState<AiLook | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState<'look' | 'ask' | 'kind' | 'save' | 'rules' | null>('look')
  const [which, setWhich] = useState<AiWhich>('MUST'), [filled, setFilled] = useState(false), [answer, setAnswer] = useState<AiAnswer | null>(null), [kind, setKind] = useState<string | null>(null)
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), [typed, setTyped] = useState<Typed>({}), undo = useRef<string[]>([]), alive = useRef(true)
  const spot = placeKey({ channel, market, accountId })
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const load = useCallback(async (): Promise<AiLook | null> => {
    setBusy('look')
    const a = await read<AiLook>(`${door(productId)}?${new URLSearchParams({ place: spot })}`)
    if (!alive.current) return null
    setBusy(null)
    if (a.data === null) { setProblem(a.error); return null }
    setLook(a.data)
    // When every fact it must have is there, the other ones are the reason to come.
    if (!choiceOf(a.data, 'MUST', false).facts) setWhich('ALL')
    return a.data
  }, [productId, spot])
  useEffect(() => { if (may) void load() }, [load, may])

  const ask = async (now: AiLook, want: { which: AiWhich; filled: boolean }) => {
    setBusy('ask'); setProblem(null); setAnswer(null); setTicks(new Set()); setTyped({})
    const a = await pressOnce<AiAnswer>(door(productId, '/ask'), { place: now.place.spot, ...want })
    if (!alive.current) return
    setBusy(null)
    if (a.data === null) { setProblem(a.error); return }
    setAnswer(a.data); if (a.data.step === 'KIND') setKind(a.data.kinds[0]?.id ?? null)
  }
  const undoMessage = (words: string) => {
    const lines = [...undo.current]
    toast(<UndoMessage words={words} onUndo={async () => { const b = await pressOnce<{ kept: number }>('/products-tabs/ai-facts/undo', { undo: lines }); onSaved(); return b.data ? keptWords(b.data.kept) : b.error }} />, 'success', { duration: 12_000 })
  }
  const takeKind = async () => {
    if (!look || !kind) return
    const told = look.kind.cents
    setBusy('kind'); setProblem(null)
    const a = await pressOnce<{ undo: string }>(door(productId, '/kind'), { place: look.place.spot, kind })
    if (a.data) { undo.current.push(a.data.undo); onSaved() }
    if (!alive.current) return
    if (a.data === null) { setBusy(null); setProblem(a.error); return }
    setAnswer(null)
    const now = await load(), next = now && choiceOf(now, 'MUST', false)
    if (now && !now.rules && next && goesOn(told, next)) await ask(now, { which: 'MUST', filled: false })
  }
  const writes = useMemo(() => (answer?.step === 'FACTS' ? writesOf(answer.lines, ticks, typed) : []), [answer, ticks, typed])
  const save = async () => {
    if (!look || !writes.length) return
    setBusy('save'); setProblem(null)
    const a = await pressOnce<{ saved: number; undo: string }>(door(productId, '/save'), { place: look.place.spot, writes })
    if (a.data) { undo.current.push(a.data.undo); onSaved(); undoMessage(`${plural(a.data.saved, 'fact')} put in. Nothing was sent.`); onClose(); return }
    if (!alive.current) return
    setBusy(null); setProblem(a.error)
  }
  const close = () => { if (undo.current.length) undoMessage(`The ${look?.kind.word ?? 'category'} is saved in the draft. Nothing was sent.`); onClose() }
  const getRules = async () => {
    if (!look?.rules) return
    setBusy('rules'); setProblem(null)
    const done = await downloadFieldLists(key, channel, market, [look.rules])
    if (!alive.current) return
    if (done.state === 'failed') { setBusy(null); setProblem(done.message); return }
    onSaved(); await load()
  }

  const put = (fact: string, value: string) => {
    const next = { ...typed, [fact]: value }, line = answer?.step === 'FACTS' ? answer.lines.find((l) => l.fact === fact) : undefined
    setTyped(next); if (line) setTicks((t) => { const n = new Set(t); if (stopOf(line, next)) n.delete(fact); else n.add(fact); return n })
  }
  const tick = (facts: readonly string[], on: boolean) => setTicks((t) => { const n = new Set(t); for (const f of facts) if (on) n.add(f); else n.delete(f); return n })

  const word = look?.kind.word ?? 'category', needsKind = !!look && !look.kind.id, choice = look ? choiceOf(look, which, filled) : null, told = needsKind ? look.kind.cents : choice?.cents ?? null
  const stuck = !look ? null : needsKind && look.kind.live ? 'LIVE' : needsKind && !look.kind.tree ? 'TREE' : look.rules ? 'RULES' : null
  const wait = busy ? 'One moment…' : null, started = !!answer
  const sure = answer?.step === 'FACTS' ? sureOnes(answer.lines) : [], on = sure.filter((f) => ticks.has(f)).length
  return (
    <Modal open onClose={close} size="xl" sheet={narrow} title="AI fills the facts" subtitle={look ? `${look.product.name}, ${look.place.name} · ${look.place.account}` : `The AI reads the product and proposes what ${place} asks for.`}
      closeHeld={busy === 'kind' || busy === 'save' ? 'Nexus saves it. It takes some seconds.' : null}
      footer={<><span className={s.quiet}>{started && answer.step === 'FACTS' ? 'Saved in Nexus only. “Publish” sends it when you say so.' : started && answer.step === 'KIND' && answer.kinds.length ? `It goes into the draft, then the AI looks for the facts. ${costWords(told)}, all together.` : look && !stuck && may ? `${costWords(told)}. Nothing is saved by asking.` : 'Nothing is sent to the shop.'}</span><span className="grow" />
        <Button touch={narrow} heldReason={busy === 'kind' || busy === 'save' ? 'One moment…' : null} onClick={close}>Not now</Button>
        {may && look && !stuck && (!started ? <Button touch={narrow} variant="primary" heldReason={wait ?? look.problem ?? (needsKind || choice?.facts ? null : 'There is nothing to look for.')} onClick={() => void ask(look, { which, filled })}><Sparkles size={14} aria-hidden /> <SteadyWords now={busy === 'ask' ? 'The AI reads…' : 'Let the AI look'} all={['Let the AI look', 'The AI reads…']} /></Button>
          : answer.step === 'KIND' ? answer.kinds.length > 0 && <Button touch={narrow} variant="primary" heldReason={wait ?? (kind ? null : `Choose a ${word} first.`)} onClick={() => void takeKind()}><SteadyWords now={busy ? 'Saving…' : `Take this ${word}`} all={[`Take this ${word}`, 'Saving…']} /></Button>
            : answer.lines.length > 0 && <Button touch={narrow} variant="primary" heldReason={wait ?? (writes.length ? null : 'Tick at least one fact.')} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : writes.length ? `Put in ${plural(writes.length, 'fact')}` : 'Put in'} all={['Put in', 'Put in 60 facts', 'Saving…']} /></Button>)}</>}>
      <div className={s.body} aria-busy={!!busy}>
        {problem && <Banner tone="warning" action={!look && <Button size="sm" onClick={() => { setProblem(null); void load() }}>Try again</Button>}>{problem}</Banner>}
        {look?.problem && !started && <Banner tone="warning">{look.problem}</Banner>}
        {!may ? <EmptyState title="You cannot ask the AI" description={NO_AI} /> : !look ? !problem && <div className={s.wait}>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={56} />)}</div>
          : busy === 'ask' ? <div className={s.wait}><p className={s.quiet} role="status">The AI reads the product. This takes up to a minute.</p>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={52} />)}</div>
          : stuck === 'LIVE' ? <EmptyState title={`Nexus does not know its ${word}`} description={`This product stands at ${look.place.name} already. Choose the ${word} in the sheet, then come back.`} />
          : stuck === 'TREE' ? <EmptyState title={`The ${word === 'kind' ? 'kinds' : 'categories'} of ${look.place.name} are not in Nexus yet`} description="They are downloaded once, on the page of the rules." action={<Button asChild size="sm"><Link href={`/channels/mapping?${new URLSearchParams({ channel, market })}`}>Open the page</Link></Button>} />
          : stuck === 'RULES' ? <EmptyState title={`Nexus does not know yet what ${look.place.name} asks here`} description={`The list for “${look.kind.name ?? look.kind.id}” is not downloaded.${has('pim.manage') ? '' : ' Ask an owner to load it.'}`} action={has('pim.manage') && <Button size="sm" heldReason={wait} onClick={() => void getRules()}><SteadyWords now={busy === 'rules' ? 'Loading…' : 'Load the list'} all={['Load the list', 'Loading…']} /></Button>} />
          : !answer ? (needsKind ? (
            <section className={s.wait}>
              <h3>This product has no {word} on {look.place.name} yet</h3>
              <p>1. The AI looks for the {word}. You choose the right one.</p>
              <p>2. Then the AI looks for the facts that {look.place.name} asks for there. You tick what is right.</p>
            </section>
          ) : (
            <>
              <fieldset className={s.cards} aria-label="Which facts">
                {([['MUST', 'What it must have', 'Without these facts the shop does not take the product.'], ['ALL', 'All facts', 'Also the ones that help buyers find it.']] as const).map(([id, title, more]) => { const c = choiceOf(look, id, filled); return (
                  <RadioCard key={id} name="which" title={`${title}: ${c.facts ? plural(c.facts, 'fact') : 'nothing is missing'}`} description={more} checked={which === id} selected={which === id} onChange={() => setWhich(id)} />
                ) })}
              </fieldset>
              <Checkbox label="Also look at the facts that are filled" checked={filled} onChange={() => setFilled((x) => !x)} />
              {look.yours.length > 0 && <p className={s.quiet}>{yoursWords(look.yours)}</p>}
            </>
          )) : answer.step === 'KIND' ? (answer.kinds.length ? (
            <>
              <h3>Which {word} is it on {look.place.name}?</h3>
              <fieldset className={s.cards} aria-label={`The ${word}`}>{answer.kinds.map((k) => <RadioCard key={k.id} name="kind" title={k.name} description={[k.path.split(/\s*[›>]\s*/).slice(0, -1).join(' › '), k.why].filter(Boolean).join(' · ') || undefined} checked={kind === k.id} selected={kind === k.id} onChange={() => setKind(k.id)} />)}</fieldset>
              <p className={s.quiet}>{channel === 'AMAZON' ? 'A product has one kind on Amazon. It counts for all Amazon markets. ' : ''}{spentWords(answer.cents)}</p>
            </>
          ) : <EmptyState title={`The AI found no ${word} that fits`} description={`Choose it yourself: in the sheet, in the column “${word === 'kind' ? 'Product type' : 'Category'}”. ${spentWords(answer.cents)}`} />) : (
            <>
              {answer.lines.length ? (
                <>
                  {sure.length > 1 && <Checkbox ref={(box) => { if (box) box.indeterminate = on > 0 && on < sure.length }} label={`All ${sure.length} that the product says in its own words`} checked={on === sure.length} onChange={() => tick(sure, on < sure.length)} />}
                  <ul className={s.lines} aria-label="What the AI found">{answer.lines.map((l) => { const stop = stopOf(l, typed), v = valueOf(l, typed), from = sourceWords(l, typed); return (
                    <li className={s.row} key={l.fact} data-on={ticks.has(l.fact) || undefined}>
                      <Checkbox aria-label={`Take ${l.label}`} checked={ticks.has(l.fact)} disabled={!!stop} onChange={() => tick([l.fact], !ticks.has(l.fact))} />
                      <span className={s.fact}><b>{l.label}</b>{l.must && <small>must be there</small>}</span>
                      <span className={s.old}>{l.was || 'empty'}</span><ArrowRight size={14} aria-hidden />
                      <span className={s.new}>
                        {l.options ? <Select size={size} touch={narrow} aria-label={`New: ${l.label}`} value={v} onChange={(e) => put(l.fact, e.target.value)}><option value="">Pick a word…</option>{l.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select> : <Input size={size} touch={narrow} aria-label={`New: ${l.label}`} value={v} onChange={(e) => put(l.fact, e.target.value)} />}
                        <small data-unsure={!from.sure || undefined}>{from.words}{l.english && typed[l.fact] === undefined ? ` · In English: ${l.english}` : ''}{stop && v ? ` · ${stop}` : ''}</small>
                      </span>
                    </li>
                  ) })}</ul>
                </>
              ) : <EmptyState title={answer.same ? 'Everything is right already' : 'The product says nothing about these facts'} description={answer.same ? 'The AI would write the same.' : 'Write more about the product in its description, then ask again. Or fill the facts by hand.'} />}
              {answer.same > 0 && answer.lines.length > 0 && <p className={s.quiet}>{plural(answer.same, 'fact')} {answer.same === 1 ? 'is' : 'are'} right already.</p>}
              {answer.silent.length > 0 && answer.lines.length > 0 && <p className={s.quiet}>{silentWords(answer.silent)}</p>}
              {look.yours.length > 0 && <p className={s.quiet}>{yoursWords(look.yours)}</p>}
              <p className={s.quiet}>{spentWords(answer.cents)} <Button size="sm" variant="link" heldReason={wait} onClick={() => { setAnswer(null); setProblem(null); void load() }}>Look for other facts</Button></p>
            </>
          )}
      </div>
    </Modal>
  )
}
