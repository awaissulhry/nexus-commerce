'use client'

/**
 * "Save as preset…" in the menu of a listing (28 December 2026; before, only the last step of the older list wizard saved one). How
 * this listing is made, under a name, for other products: the kind of variants and how the SKU is made, each value in words. The
 * person says the name and for which places it counts. "Fill from a preset…" beside it reads exactly this. No listing changes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Banner, EmptyState, Field, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Checkbox, Input, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { SteadyWords } from '../../../../../_shared/steady-words/SteadyWords'
import { read, send } from '../../../../_tabs/api'
import { UndoMessage } from '../../../../next/UndoMessage'
import { pressOnce } from '../copy-markets/pressOnce'
import { askBody, type PresetTarget } from './fillModel'
import { changesOf, ebayNote, namePath, nameState, nameWords, saveBody, savedWords, saveStop, tidyName, undoneWords, valuesOf, type NamedPreset, type NameState, type SavePlan } from './saveModel'
import s from './save.module.css'

const NO_RIGHT = 'You need the right to publish listings. Ask an owner.'

export function SaveAsPreset({ target: { productId, channel, market, accountId, place }, onClose }: { target: PresetTarget; onClose: () => void }) {
  // The sheet behind the window draws itself again and again: only another place is another target.
  const target = useMemo((): PresetTarget => ({ productId, channel, market, accountId, place }), [productId, channel, market, accountId, place])
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), { toast } = useToast(), may = has('listings.publish')
  const [plan, setPlan] = useState<SavePlan | null>(null), [places, setPlaces] = useState<string[]>([`${channel}:${market}`]), [name, setName] = useState(''), [taken, setTaken] = useState<NameState>({ kind: 'empty' }), [replace, setReplace] = useState(false), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const looked = useRef(0), named = useRef(0)
  const look = useCallback(async () => {
    const mine = ++looked.current, a = await send<SavePlan>('/wizard-templates/from-listing/plan', askBody(target))
    if (mine !== looked.current) return
    if (a.data) setPlan(a.data); else { setPlan(null); setProblem(a.error) }
  }, [target])
  useEffect(() => { if (may) void look(); return () => { looked.current++ } }, [look, may])
  const askName = useCallback(async (words: string) => {
    const mine = ++named.current, a = await read<{ rows: NamedPreset[] }>(namePath(words))
    // Without an answer the save itself says it: the server never makes a second preset of one name.
    if (mine === named.current) setTaken(a.data ? nameState(a.data.rows) : { kind: 'unknown' })
  }, [])
  const key = tidyName(name)
  useEffect(() => { named.current++; setReplace(false); if (!key) { setTaken({ kind: 'empty' }); return } setTaken({ kind: 'asking' }); const timer = window.setTimeout(() => void askName(key), 300); return () => window.clearTimeout(timer) }, [key, askName])
  useEffect(() => () => { named.current++ }, [])

  const stop = saveStop(plan, name, taken, replace, places)
  const save = async () => {
    if (!plan || stop || busy) return
    setBusy(true); setProblem(null)
    const a = await pressOnce<{ name: string; replaced: boolean; undo: string }>('/wizard-templates/from-listing/do', saveBody(target, plan, name, taken, replace, places))
    setBusy(false)
    if (a.data === null) { setProblem(a.error); setReplace(false); void look(); void askName(key); return }
    const { replaced, undo } = a.data
    toast(<UndoMessage words={savedWords(a.data.name, replaced)} onUndo={async () => { const b = await pressOnce<{ back: 'gone' | 'old' }>('/wizard-templates/from-listing/undo', { undo }); return b.data ? { said: undoneWords(b.data.back) } : b.error }} />, 'success', { duration: 12_000 })
    onClose()
  }
  const lines = plan ? valuesOf(plan.defaults, plan.examples) : [], old = taken.kind === 'taken' ? taken.preset : null, changes = old && plan ? changesOf(old, plan, places) : [], note = plan && ebayNote(plan, places)
  const nothing = !!plan && !lines.length
  return (
    <Modal open onClose={onClose} size="lg" sheet={narrow} title="Save as preset" subtitle={plan ? `${plan.product.name}, ${plan.place.name} · ${plan.place.account}` : `How the listing on ${target.place} is made, for other products.`}
      closeHeld={busy ? 'Nexus saves the preset.' : null}
      footer={<><span className={s.quiet}>Saved in Nexus only. No listing changes.</span><span className="grow" /><Button touch={narrow} heldReason={busy ? 'One moment…' : null} onClick={onClose}>Not now</Button>
        {may && !nothing && (plan || !problem) && <Button touch={narrow} variant="primary" heldReason={busy ? 'One moment…' : stop} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : replace ? 'Replace preset' : 'Save preset'} all={['Save preset', 'Replace preset', 'Saving…']} /></Button>}</>}>
      <div className={s.body}>
        {problem && <Banner tone="warning" action={!plan && <Button size="sm" onClick={() => { setProblem(null); void look() }}>Try again</Button>}>{problem}</Banner>}
        {!may ? <EmptyState title="You cannot save a preset" description={NO_RIGHT} /> : nothing ? (
          <EmptyState title={plan.listing === 'NONE' ? 'There is no listing here yet' : 'Nothing here fits in a preset'} description={plan.listing === 'NONE' ? 'A preset is saved from a listing. Open a market where this product is listed.' : `${plan.left.map((x) => `${x.what}: ${x.why}`).join('. ')}.`} />
        ) : (plan || !problem) && (
          <>
            {/* It stands there before the listing is read: a person can type at once, and nothing jumps when the rest comes. */}
            <div>
              <Field label="Name" required><Input size={size} touch={narrow} data-autofocus maxLength={120} placeholder="For example: Jackets, one SKU for each market" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save() }} /></Field>
              <div className={s.said}><span role="status">{nameWords(taken)}</span>{old && <Checkbox label="Replace it" checked={replace} onChange={() => setReplace((x) => !x)} />}</div>
            </div>
            {!plan ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={56} />) : (
              <>
                <section aria-label="What goes in">
                  <h3>What goes in</h3>
                  <ul className={s.lines}>{lines.map((l) => <li key={l.key}><b>{l.what}</b><span>{l.value}{l.small && <small>{l.small}</small>}</span></li>)}{plan.left.map((x) => <li key={x.what}><b>{x.what}</b><span className={s.was}>Does not go in<small>{x.why}</small></span></li>)}</ul>
                  <p className={s.quiet}>A preset never holds prices, stock, bar codes, texts or photos.</p>
                </section>
                <section aria-label="Counts for">
                  <h3>Counts for</h3>
                  <div className={s.places}>{plan.places.map((p) => <Checkbox key={p.key} label={`${p.name}${p.key === plan.place.key ? ' (this listing)' : ''}`} checked={places.includes(p.key)} onChange={() => setPlaces((x) => (x.includes(p.key) ? x.filter((k) => k !== p.key) : [...x, p.key]))} />)}</div>
                  <p className={s.note}>{note}</p>
                </section>
                {old && <section aria-label="What replacing it changes">
                  <h3>“{old.name}”: today → when you replace it</h3>
                  {changes.length ? <ul className={s.changes}>{changes.map((c) => <li key={c.key}><b>{c.what}</b><span className={s.was}>{c.was ?? 'not in it'}</span><ArrowRight size={14} aria-hidden /><span>{c.value ?? 'not in it any more'}</span></li>)}</ul> : <p className={s.quiet}>It holds the same already.</p>}
                </section>}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
