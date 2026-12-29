'use client'

/**
 * "Fill from a preset…" in the menu of a listing (28 December 2026; before, a preset filled a draft of the older list wizard that
 * nobody opened). First the presets for this market, then each field, now → after, and what is left out and why; one press fills the
 * draft LISTING, with Undo. Only what is empty is filled; a listing that stands at the shop is never touched. Nothing is sent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import { Banner, EmptyState, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Input, Pill, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { SteadyWords } from '../../../../../_shared/steady-words/SteadyWords'
import { read, send } from '../../../../_tabs/api'
import { plural } from '../../../../_tabs/places'
import { UndoMessage } from '../../../../next/UndoMessage'
import { pressOnce } from '../copy-markets/pressOnce'
import { askBody, filledWords, freshLines, keptWords, listPath, nothingWords, staysWords, type PresetPlan, type PresetRow, type PresetTarget } from './fillModel'
import s from './fill.module.css'

const NO_RIGHT = 'You need the right to publish listings and to change products. Ask an owner.'

export function FillFromPreset({ target: { productId, channel, market, accountId, place }, onClose, onSaved }: { target: PresetTarget; onClose: () => void; onSaved: () => void }) {
  // The sheet behind the window draws itself again and again: only another place is another target.
  const target = useMemo((): PresetTarget => ({ productId, channel, market, accountId, place }), [productId, channel, market, accountId, place])
  const narrow = useNarrow(), size = narrow ? 'md' as const : 'sm' as const, { has } = useAuth(), { toast } = useToast(), may = has('listings.publish') && has('products.edit')
  const [rows, setRows] = useState<PresetRow[] | null>(null), [total, setTotal] = useState(0), [search, setSearch] = useState(''), [plan, setPlan] = useState<PresetPlan | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [filter, setFilter] = useState(false)
  const asked = useRef(0)
  const list = useCallback(async (words: string, offset = 0) => {
    const mine = ++asked.current, a = await read<{ rows: PresetRow[]; total: number }>(listPath(target, words, offset))
    if (mine !== asked.current) return
    if (a.data === null) { setProblem(a.error); return }
    const { rows: next, total: all } = a.data
    setProblem(null); setTotal(all); setRows((r) => (offset ? [...(r ?? []), ...next] : next)); if (!words && all > 8) setFilter(true)
  }, [target])
  useEffect(() => { if (!may) return; const timer = window.setTimeout(() => void list(search), search ? 250 : 0); return () => window.clearTimeout(timer) }, [list, search, may])
  useEffect(() => () => { asked.current++ }, [])

  const look = async (id: string, keep = false) => {
    const mine = ++asked.current
    setBusy(id); if (!keep) setProblem(null)
    const a = await send<PresetPlan>(`/wizard-templates/${encodeURIComponent(id)}/listing/plan`, askBody(target))
    if (mine !== asked.current) return
    setBusy(null)
    if (a.data) setPlan(a.data); else { setPlan(null); setProblem(a.error) }
  }
  const fill = async () => {
    if (!plan || busy) return
    setBusy('fill'); setProblem(null)
    const a = await pressOnce<{ saved: number; undo: string }>(`/wizard-templates/${encodeURIComponent(plan.preset.id)}/listing/do`, { ...askBody(target), token: plan.token })
    if (a.data === null) { setProblem(a.error); await look(plan.preset.id, true); return }
    const { saved, undo } = a.data
    onSaved()
    toast(<UndoMessage words={filledWords(saved)} onUndo={async () => { const b = await pressOnce<{ kept: number }>('/wizard-templates/listing/undo', { undo }); onSaved(); return b.data ? keptWords(b.data.kept) : b.error }} />, 'success', { duration: 12_000 })
    onClose()
  }
  const fresh = plan ? freshLines(plan) : [], stays = plan ? staysWords(plan) : []
  return (
    <Modal open onClose={onClose} size="lg" sheet={narrow} title="Fill from a preset" subtitle={plan ? `${plan.preset.name} → ${plan.product.name}, ${plan.place.name} · ${plan.place.account}` : `For ${target.place}. A preset fills only what is empty.`}
      closeHeld={busy === 'fill' ? 'Nexus fills the draft. It takes some seconds.' : null}
      footer={<><span className={s.quiet}>Saved in Nexus only. Prices, stock, texts and photos do not change.</span><span className="grow" /><Button touch={narrow} heldReason={busy === 'fill' ? 'One moment…' : null} onClick={onClose}>Not now</Button>
        {plan && <Button touch={narrow} variant="primary" heldReason={busy ? 'One moment…' : fresh.length ? null : 'There is nothing to fill.'} onClick={() => void fill()}><SteadyWords now={fresh.length ? `Fill ${plural(fresh.length, 'field')}` : 'Fill'} all={['Fill', 'Fill 100 fields']} /></Button>}</>}>
      <div className={s.body}>
        {problem && <Banner tone="warning" action={!plan && !rows && <Button size="sm" onClick={() => { setProblem(null); void list(search) }}>Try again</Button>}>{problem}</Banner>}
        {!may ? <EmptyState title="You cannot fill a draft" description={NO_RIGHT} /> : plan ? (
          <>
            <div><Button variant="quiet" size={size} touch={narrow} heldReason={busy ? 'One moment…' : null} onClick={() => { setPlan(null); setProblem(null) }}><ChevronLeft size={14} aria-hidden /> Another preset</Button></div>
            {plan.listing === 'NONE' && fresh.length > 0 && <p className={s.quiet}>There is no listing here yet: <Pill size="sm" tone="neutral">a draft is made</Pill></p>}
            {fresh.length ? <ul className={s.lines} aria-label="What is filled">{fresh.map((l) => (
              <li key={l.key}><span className={s.what}><b>{l.what}</b>{l.sku && l.sku !== l.was && <small>{l.sku}</small>}</span><span className={s.was}>{l.was || 'empty'}</span><ArrowRight size={14} aria-hidden /><span className={s.value}><b>{l.value}</b>{l.note && <small>{l.note}</small>}</span></li>
            ))}</ul> : <EmptyState title="Nothing to fill" description={nothingWords(plan)} />}
            {stays.length > 0 && <section aria-label="What stays as it is"><h3>Stays as it is</h3><ul className={s.stays}>{stays.map((x) => <li key={x}>{x}.</li>)}</ul></section>}
          </>
        ) : !rows ? !problem && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={60} />) : (
          <>
            {filter && <Input size={size} touch={narrow} aria-label="Find a preset" placeholder="Find a preset" value={search} onChange={(e) => setSearch(e.target.value)} />}
            {rows.length ? <ul className={s.presets}>{rows.map((r) => <li key={r.id}><span><b>{r.name}</b>{r.builtIn && <Pill size="sm" tone="neutral">From Nexus</Pill>}{(r.description || r.categoryHint) && <small>{[r.description, r.categoryHint && `For: ${r.categoryHint}`].filter(Boolean).join(' · ')}</small>}</span><Button size={size} touch={narrow} aria-label={`Look at ${r.name}`} heldReason={busy ? 'One moment…' : null} onClick={() => void look(r.id)}><SteadyWords now={busy === r.id ? 'Looking…' : 'Look'} all={['Look', 'Looking…']} /></Button></li>)}</ul>
              : <EmptyState title={search ? 'No preset has this name' : `No preset for ${target.place}`} description={search ? 'Take the words away to see all of them.' : 'You save one from a listing that is right: press ⋯ there and “Save as preset…”.'} />}
            {rows.length < total && <div><Button size={size} touch={narrow} onClick={() => void list(search, rows.length)}>Show more of {total}</Button></div>}
          </>
        )}
      </div>
    </Modal>
  )
}
