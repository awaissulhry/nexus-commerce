'use client'

/** "What if": other prices, pieces, ads or costs, in percent. It is only a sum; nothing changes in the shops. A sum can be kept under a name. */
import { useCallback, useEffect, useState } from 'react'
import { Field, Listbox, Modal, useToast } from '@/design-system/components'
import { Button, Input, NumberStepper } from '@/design-system/primitives'
import type { ProfitAnswer } from '../_lib/answers'
import { get, send } from '../_lib/api'
import { changeTone, NO_CHANGE, whatIf, type WhatIfInput } from '../_lib/model'
import { oldSums } from '../_lib/oldBrowser'
import { euros, NOT_KNOWN, pct, shortTitle } from '../_lib/words'
import { Box } from '../_parts/parts'
import { useInsights, useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './profit.module.css'

const SURFACE = 'insights-what-if'
interface Kept { id: string; name: string; input: WhatIfInput; old?: boolean }
const LEVERS: { key: keyof WhatIfInput; label: string }[] = [{ key: 'price', label: 'Price' }, { key: 'pieces', label: 'Pieces' }, { key: 'ads', label: 'Ads' }, { key: 'cost', label: 'Cost' }]
const read = (v: unknown): WhatIfInput => { const x = (v ?? {}) as Record<string, unknown>; return Object.fromEntries(LEVERS.map(({ key }) => [key, typeof x[key] === 'number' ? x[key] : 0])) as unknown as WhatIfInput }

function useKept() {
  const { ready } = useInsights()
  const [list, setList] = useState<Kept[]>([])
  const load = useCallback(async () => {
    const answer = await get<{ items: { id: string; name: string; filters: unknown }[] }>(`/saved-views?surface=${SURFACE}`)
    setList([...(answer.data?.items ?? []).map((v) => ({ id: v.id, name: v.name, input: read(v.filters) })), ...oldSums().map((v) => ({ ...v, old: true }))])
  }, [])
  useEffect(() => { if (ready) void load() }, [ready, load])
  return { list, load }
}

export function WhatIf({ a }: { a: ProfitAnswer }) {
  const { toast } = useToast()
  const offer = useOffer()
  const { list, load } = useKept()
  const [who, setWho] = useState('')
  const [v, setV] = useState<WhatIfInput>(NO_CHANGE)
  const [name, setName] = useState<string | null>(null)
  const [picked, setPicked] = useState('')
  const known = a.products.filter((p) => p.profit !== null && p.sizesWithoutCost === 0)
  const one = known.find((p) => p.key === who)
  const base = one ? { ...one, notCounted: 0, notCountedSales: 0, notCountedPieces: 0 } : a.totals
  const now = whatIf(base, NO_CHANGE), then = whatIf(base, v)
  const changed = LEVERS.some(({ key }) => v[key] !== 0)
  const diff = now && then ? then.profit - now.profit : 0
  const keep = async () => {
    const answer = await send('POST', '/saved-views', { surface: SURFACE, name: name!.trim(), filters: v })
    if (answer.error) { toast(answer.error, 'danger'); return }
    setName(null); offer('Sum kept.'); void load()
  }
  const drop = async (k: Kept) => {
    const answer = await send('DELETE', `/saved-views/${encodeURIComponent(k.id)}`)
    if (answer.error) { toast(answer.error, 'danger'); return }
    setPicked(''); void load()
    offer(`"${k.name}" deleted.`, async () => { const back = await send('POST', '/saved-views', { surface: SURFACE, name: k.name, filters: k.input }); void load(); return back.error })
  }
  const mine = list.find((k) => k.id === picked)
  return (
    <Box title="What if" sub="only a sum" action={<Listbox size="sm" width={128} ariaLabel="Product" value={who} onChange={setWho} emptyLabel="All products" options={known.map((p) => ({ value: p.key, label: [shortTitle(p.name), p.sub].filter(Boolean).join(', ') }))} searchable={known.length > 8} />}>
      <div className={s.what}>{LEVERS.map(({ key, label }) => <Field key={key} label={label}><NumberStepper size="sm" value={v[key]} min={-90} max={200} step={1} suffix="%" decrementLabel={`${label}: 1 % less`} incrementLabel={`${label}: 1 % more`} onChange={(n) => setV((was) => ({ ...was, [key]: Math.round(n) }))} /></Field>)}</div>
      {now && then ? (
        <>
          <p className={s.result} aria-live="polite">Profit <span className={f.num}>{euros(now.profit)}</span> → <b className={f.num}>{euros(then.profit)}</b> <span className={s.diff} data-tone={changeTone(diff, 'up')}>{diff === 0 ? 'the same' : `${diff > 0 ? '+' : ''}${euros(diff)}`}</span></p>
          <p className={s.then}>Margin <span className={f.num}>{now.margin === null ? NOT_KNOWN : pct(now.margin)}</span> → <b className={f.num}>{then.margin === null ? '—' : pct(then.margin)}</b></p>
          <p className={s.then}>For one piece <span className={f.num}>{now.perPiece === null ? '—' : euros(now.perPiece)}</span> → <b className={f.num}>{then.perPiece === null ? '—' : euros(then.perPiece)}</b></p>
        </>
      ) : <p className={s.result}>The profit is not known: add the costs first.</p>}
      <p className={s.then}><span className={f.small}>Nothing changes in the shops.</span></p>
      <div className={s.kept}>
        {list.length > 0 && <Listbox size="sm" width={150} ariaLabel="Kept sums" placeholder="Kept sums" value={picked} onChange={(id) => { const k = list.find((x) => x.id === id); setPicked(id); if (k) setV(k.input) }} searchable={false}
          options={list.map((k) => ({ value: k.id, label: k.name, ...(k.old ? { trailing: 'this browser' } : {}) }))} actions={mine && !mine.old ? [{ id: 'delete', label: `Delete "${mine.name}"`, onSelect: () => void drop(mine) }] : []} />}
        {changed && <Button size="sm" onClick={() => setName('')}>Keep this sum</Button>}
        {changed && <Button size="sm" variant="quiet" onClick={() => { setV(NO_CHANGE); setPicked('') }}>Back to 0</Button>}
      </div>
      {name !== null && (
        <Modal open onClose={() => setName(null)} size="sm" sheet title="Keep this sum" footer={<><Button onClick={() => setName(null)}>Cancel</Button><Button variant="primary" heldReason={name.trim() ? null : 'Give it a name first'} onClick={() => void keep()}>Keep</Button></>}>
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void keep() }} maxLength={60} placeholder="5 % more in spring" data-autofocus /></Field>
        </Modal>
      )}
    </Box>
  )
}
