'use client'

/**
 * "Copy to other markets" for many ticked products (28 December 2026; before only for one product, or in the older file pages). Left:
 * from where, where to, what. Right: each value, there now → after, what needs a word of a person, and what is left out and why.
 * Nexus copies one product after the other, with Stop and one Undo for all. A word is picked once for every product that asks it.
 * Saved in Nexus only. Prices, stock, colours and sizes are never copied, and nothing is ticked before a person looked.
 */
import { useMemo, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Banner, EmptyState, Field, JobProgress, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Select, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { placeName } from '../[id]/edit/_studio/copy-markets/model'
import { when } from '../_photos-many/rows'
import { plural } from '../_tabs/places'
import { UndoMessage } from '../next/UndoMessage'
import { canGo, copiedWords, countOf, firstTo, isLeft, isOpen, isReady, leftCount, MOST, placeWords, questionsOf, readyItems, type Choice } from './model'
import { LeftProduct, NotThere, QuestionRow, ReadyProduct, TickAll } from './rows'
import { useCopyMany, type Copied, type Walk } from './useCopyMany'
import s from './copy-many.module.css'

type View = 'ready' | 'words' | 'left'
const PAGE: Record<View, number> = { ready: 10, words: 40, left: 20 }
const NO_RIGHT = 'You do not have the right to change products. Ask an owner.'
const WALKS: Record<Walk['what'], string> = { look: 'Nexus looks', words: 'The AI looks for the words', copy: 'Nexus copies', undo: 'Nexus puts it back' }

export function CopyMany({ ids, onClose, onSaved }: { ids: readonly string[]; onClose: (copied: Copied | null) => void; onSaved?: () => void }) {
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), m = useCopyMany(ids, onSaved), { start, walk, looks, ticks, typed } = m
  const [draft, setDraft] = useState<Choice | null>(null), [view, setView] = useState<View>('ready'), [most, setMost] = useState(1), [leaving, setLeaving] = useState(false)
  const want = useMemo((): Choice | null => m.choice ?? draft ?? (start?.from ? { from: start.from, to: firstTo(start, start.from), onlyEmpty: true, texts: false } : null), [m.choice, draft, start])
  const product = useMemo(() => new Map(start?.products.map((p) => [p.id, p])), [start]), places = start?.places ?? [], from = places.find((p) => p.spot === want?.from), others = places.filter((p) => p.spot !== want?.from), to = others.filter((p) => want?.to.includes(p.spot))
  const ready = useMemo(() => readyItems(looks), [looks]), questions = useMemo(() => questionsOf(looks), [looks]), open = questions.filter((q) => isOpen(q, typed)), count = useMemo(() => countOf(looks, ticks, typed), [looks, ticks, typed]), replaces = ready.filter((i) => i.state === 'REPLACES').length
  const there = start && want ? canGo(start, want.from) : [], missing = start && want ? start.products.filter((p) => !p.at.includes(want.from)) : [], rest = there.filter((p) => !looks.some((l) => l.id === p.id && !l.problem))
  const lists = { ready: looks.filter((l) => l.problem || m.trouble[l.id]?.length || l.items.some(isReady)), left: looks.filter((l) => l.items.some(isLeft)) }, shown = PAGE[view] * most, total = view === 'words' ? questions.length : lists[view].length
  const copying = walk?.what === 'copy', busy = walk ? `${WALKS[walk.what]}. ${walk.what === 'undo' ? 'Wait a moment.' : 'Stop it, or wait.'}` : null, copied: Copied | null = m.copied && !m.copied.undone ? { values: m.copied.values, products: m.copied.products, undo: m.undo } : null
  const change = (part: Partial<Choice>) => want && setDraft({ ...want, ...part }), see = (v: View) => { setView(v); setMost(1) }
  // While Nexus copies, the window ends the walk first. What is ticked or written and not copied yet is asked about.
  const close = () => { if (copying) m.stop(); else if (count.values || questions.some((q) => typed[q.key]?.trim())) setLeaving(true); else onClose(copied) }
  const lookWords = !rest.length ? 'Look' : looks.length ? (rest.length === 1 ? 'Look at the other one' : `Look at the other ${rest.length}`) : `Look at ${plural(rest.length, 'product')}`

  return (
    <Modal open onClose={close} size="xxl" sheet={narrow} title="Copy to other markets" subtitle={ids.length ? `${plural(ids.length, 'ticked product')}. Prices, stock, colours and sizes are never copied.` : 'Nothing is ticked.'}
      footer={<>
        <span className={s.quiet}>{copying ? `Nexus copies product ${walk.at + 1} of ${walk.of}…` : 'Saved in Nexus only. “Publish” sends it when you say so.'}</span><span className="grow" />
        <Button touch={narrow} onClick={close}><SteadyWords now={copying ? 'Stop' : 'Close'} all={['Close', 'Stop']} /></Button>
        {start && places.length > 0 && <Button touch={narrow} variant="primary" heldReason={has('products.edit') ? busy ?? (count.values ? null : 'Tick at least one value.') : NO_RIGHT} onClick={() => void m.copy()}><SteadyWords now={count.values ? `Copy ${plural(count.values, 'value')}` : 'Copy'} all={['Copy', 'Copy 1,000 values']} /></Button>}
      </>}>
      <div className={s.window}>
        {m.copied && !copying && <div className={s.done}><Banner tone="success"><UndoMessage key={m.copied.press} words={copiedWords(m.copied.values, m.copied.products)} onUndo={m.undo} /></Banner></div>}
        {start?.last && !m.copied && !copying && <Banner tone="info"><UndoMessage words={`Your last copy (${when(start.last.at)}): ${plural(start.last.values, 'value')} of ${plural(start.last.products, 'product')}.`} onUndo={m.undoLast} /></Banner>}
        {m.problem && <Banner tone="warning" action={!start && !m.final && <Button size="sm" onClick={() => void m.load()}>Try again</Button>}>{m.problem}</Banner>}
        {!ids.length ? <EmptyState title="No product is ticked" description="Tick one or more products in the list, then press the button again." />
          : ids.length > MOST ? <EmptyState title={`You ticked ${plural(ids.length, 'product')}`} description={`${MOST} go in one press. Untick some, copy them, then take the next ones.`} />
          : !start ? !m.problem && <div className={s.two}><Skeleton height={220} /><Skeleton height={220} /></div>
          : !start.products.length ? <EmptyState title="Nothing to copy" description="These products are not here any more." />
          : !want || !from ? <EmptyState title="Nothing to copy" description={places.length ? 'None of these products is listed on Amazon or eBay yet, so there is no place to copy from.' : 'No account of Amazon or eBay is connected.'} />
          : (
            <div className={s.two}>
              <div className={s.choose}>
                {/* A phone has no room beside the plan: what was chosen is one sentence, and the plan stands right below it. */}
                {narrow && m.choice ? <p className={s.quiet}>From <b>{placeName(from)}</b> to {to.map(placeName).join(', ')}. {want.onlyEmpty ? 'Only fields that are empty there' : 'Filled fields too'}{want.texts ? ', with titles and texts' : ''}.</p> : <>
                <Field label="Copy from"><Select size={size} touch={narrow} value={want.from} disabled={!!m.choice} onChange={(e) => change({ from: e.target.value, to: firstTo(start, e.target.value) })}>{places.filter((p) => p.products > 0).map((p) => <option key={p.spot} value={p.spot}>{placeName(p)} ({p.products} of {start.products.length})</option>)}</Select></Field>
                <section aria-label="Where to"><h3>Where to</h3>
                  {others.length ? others.map((p) => <Checkbox key={p.spot} label={<>{placeName(p)}<small className={s.small}>{placeWords(p, start.products.length)}</small></>} checked={want.to.includes(p.spot)} disabled={!!m.choice} onChange={() => change({ to: want.to.includes(p.spot) ? want.to.filter((x) => x !== p.spot) : [...want.to, p.spot] })} />) : <p className={s.quiet}>No other market of Amazon or eBay is connected.</p>}
                </section>
                <section aria-label="What"><h3>What</h3>
                  <Checkbox label="Only fields that are empty there" checked={want.onlyEmpty} disabled={!!m.choice} onChange={() => change({ onlyEmpty: !want.onlyEmpty })} />
                  <Checkbox label={<>Titles and texts too<small className={s.small}>facts always come along</small></>} checked={want.texts} disabled={!!m.choice} onChange={() => change({ texts: !want.texts })} />
                </section>
                </>}
                <div className={s.go}>
                  {walk ? <><JobProgress label={WALKS[walk.what]} value={walk.at} max={walk.of} startedAt={walk.started} detail={`${walk.at} of ${plural(walk.of, walk.what === 'look' || walk.what === 'copy' ? 'product' : walk.what === 'words' ? 'word' : 'step')}`} />{walk.what !== 'undo' && <Button size={size} touch={narrow} onClick={m.stop}>Stop</Button>}</>
                    : <>
                      {(!m.choice || rest.length > 0) && <Button size={size} touch={narrow} variant={looks.length ? 'secondary' : 'primary'} heldReason={!to.length ? 'Tick a place first.' : null} onClick={() => void m.look(want)}><SteadyWords now={lookWords} all={['Look at the other 100', 'Look at 100 products']} /></Button>}
                      {m.choice && <Button size={size} touch={narrow} heldReason={count.values ? 'Copy the ticked values first, or untick them.' : null} onClick={() => { setDraft(m.choice); m.chooseAgain(); see('ready') }}>Choose again</Button>}
                    </>}
                </div>
              </div>
              <div className={s.look} aria-busy={!!walk}>
                {!looks.length ? walk ? <><p className={s.quiet} role="status">The first answer comes in a moment.</p>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={52} />)}</> : <EmptyState title="Not looked yet" description="Press “Look”: you see each value here, old and new. Nothing changes." /> : <>
                  <div className={s.bar}>
                    <SegmentedControl ariaLabel="What to show" size={size} touch={narrow} overflow="scroll" value={view} onChange={(v) => see(v as View)} options={[{ value: 'ready', label: `Fits as it is ${ready.length.toLocaleString('en-GB')}` }, { value: 'words', label: `Needs a word ${questions.length.toLocaleString('en-GB')}` }, { value: 'left', label: `Left out ${leftCount(looks).toLocaleString('en-GB')}` }]} />
                    {view === 'ready' && ready.length > 1 && <TickAll keys={ready.map((i) => i.key)} label={`Tick all ${plural(ready.length, 'value')}${replaces ? ` (${replaces} ${replaces === 1 ? 'takes' : 'take'} the place of another)` : ''}`} ticks={ticks} held={!!walk} flip={m.flip} />}
                  </div>
                  {view === 'ready' && <>
                    {lists.ready.slice(0, shown).map((l) => { const p = product.get(l.id); return p && <ReadyProduct key={l.id} product={p} look={l} places={to} ticks={ticks} trouble={m.trouble[l.id] ?? []} held={!!walk} flip={m.flip} onAgain={() => void m.look(want, [l.id])} /> })}
                    {!total && !walk && <EmptyState title={copied ? 'All that fits is copied' : 'Nothing comes over as it is'} description={questions.length ? 'Some values need a word of yours: see “Needs a word”.' : copied ? 'The rest stands in “Left out”, each with its reason.' : 'See “Left out” for the reasons.'} />}
                  </>}
                  {view === 'words' && <>
                    {questions.length > 0 && <div className={s.ask}><Sparkles size={15} aria-hidden /><span className={s.askWords} role="status">{m.proposed !== null ? (m.proposed ? `${plural(m.proposed, 'proposal')} to look at. Tick what is right.` : 'The AI found no word that means the same.') : open.length ? `${plural(open.length, 'word')} ${open.length === 1 ? 'is' : 'are'} still open. One word counts for all products that say the same.` : 'Every word is there. Tick what is right.'}</span><Button size={size} touch={narrow} heldReason={busy ?? (has('ai.run') ? start.aiProblem : 'You do not have the right to let the AI write. Ask an owner.') ?? (open.length ? null : 'Every word is there.')} onClick={() => void m.propose()}>Let the AI propose</Button></div>}
                    {questions.slice(0, shown).map((q) => { const p = places.find((x) => x.spot === q.spot); return p && <QuestionRow key={q.key} q={q} place={p} value={typed[q.key] ?? q.items[0].value} names={(id) => product.get(id)?.name ?? ''} lists={m.lists} ticks={ticks} byAi={m.byAi.has(q.key)} held={!!walk} flip={m.flip} onSay={(v) => m.say(q, v)} /> })}
                    {!questions.length && !walk && <EmptyState title="No word is needed" description="Every value fits as it is, or is left out." />}
                  </>}
                  {view === 'left' && <>
                    <NotThere place={from} products={missing} />
                    {lists.left.slice(0, shown).map((l) => { const p = product.get(l.id); return p && <LeftProduct key={l.id} product={p} look={l} places={to} /> })}
                    {!total && !missing.length && !walk && <EmptyState title="Nothing is left out" />}
                  </>}
                  {total > shown && <div className={s.more}><Button size="sm" touch={narrow} onClick={() => setMost((n) => n + 1)}>Show {Math.min(PAGE[view], total - shown)} more of {total.toLocaleString('en-GB')} {view === 'words' ? 'words' : 'products'}</Button></div>}
                </>}
                {start.gone > 0 && <p className={s.quiet}>{plural(start.gone, 'ticked product')} {start.gone === 1 ? 'is' : 'are'} not here any more.</p>}
              </div>
            </div>
          )}
      </div>
      {leaving && (
        <Modal open onClose={() => setLeaving(false)} size="sm" sheet={narrow} title="Close without copying?"
          footer={<><Button touch={narrow} onClick={() => setLeaving(false)}>Stay here</Button><Button touch={narrow} variant="primary" onClick={() => onClose(copied)}>Close</Button></>}>
          <p className={s.plain}>{count.values ? `${plural(count.values, 'value')} ${count.values === 1 ? 'is' : 'are'} ticked and not copied yet.` : 'You wrote some words that are not copied yet.'} They are gone when you close.</p>
        </Modal>
      )}
    </Modal>
  )
}
