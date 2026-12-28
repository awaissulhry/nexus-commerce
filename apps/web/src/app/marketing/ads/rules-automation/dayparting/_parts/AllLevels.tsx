'use client'

/**
 * "All levels", and the same window for a new one: name, colour, and what it does — in this plan, in one campaign, or
 * everywhere. Nothing is kept before "Save levels": own values then go to the plan (which is saved with its own button), a
 * change "everywhere", a name and a colour go to the level itself at once, for every plan that uses it.
 */
import { useMemo, useState } from 'react'
import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, ColorSwatchPicker, Input, SegmentedControl, SWATCHES, Tag } from '@/design-system/primitives'
import { emitAdsChange } from '../../_shared/adsBus'
import { call } from '../_data/api'
import { changeOwn, clickCosts, editFields, levelOf, levelSays, withOwn, type LevelEdit, type LevelRow, type Own, type OwnValues, type PriceKit } from '../_model/levels'
import { setOwn as putOwn } from '../_model/planDraft'
import type { Week } from '../_model/week'
import { colour, moveIn } from './bits'
import { GoesBack, LevelForm, OwnLine } from './LevelForm'
import { NotDone } from '../../../_parts/NotDone'
import { refusedLine } from '../../../_shared/lostWords'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

export type LevelScope = 'here' | 'one' | 'all'
export interface OwnState { planOwn: OwnValues; campaignOwn: Record<string, OwnValues> }
/** Which plans use a level: hours painted here, and the names of the other plans. */
export interface LevelUse { hours: number; others: string[] }

const NEW = '__new'
const newRow = (rows: readonly LevelRow[]): LevelRow => {
  const used = new Set(rows.map((r) => r.color?.toLowerCase()))
  return { id: NEW, key: NEW, name: '', placement: 'PLACEMENT_TOP', biasPct: 60, maxCpcCents: null, pause: false, floorBidCents: null, lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 60 }, { placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 20 }], bidMode: null, bidValueCents: null, bidDeltaPct: null, color: (SWATCHES.find((s) => !used.has(s.hex.toLowerCase())) ?? SWATCHES[0]!).hex, builtIn: false }
}
export const usedWords = (u: LevelUse) => `${u.hours} ${u.hours === 1 ? 'hour' : 'hours'} in this plan${u.others.length ? ` and ${u.others.length === 1 ? `the plan “${u.others[0]}”` : `${u.others.length} other plans`}` : ''}`

export interface AllLevelsProps {
  rows: readonly LevelRow[]
  own: OwnState
  campaigns: ReadonlyArray<{ id: string; name: string }>
  week: Week
  use: (key: string) => LevelUse
  prices: PriceKit; symbol: string; examples: readonly number[]
  start: string
  fresh?: boolean
  onClose: () => void
  onOwn: (next: OwnState) => void
  /** The levels changed at the server: read them again; `key`: a new one, to paint with. */
  onRows: (key?: string) => Promise<void>
}
export function AllLevels({ rows, own: own0, campaigns, week, use, prices, symbol, examples, start, fresh, onClose, onOwn, onRows }: AllLevelsProps) {
  const boxes = useBoxes(), [key, setKey] = useState(fresh ? NEW : start), [made, setMade] = useState<LevelRow | null>(fresh ? newRow(rows) : null)
  const [scope, setScope] = useState<LevelScope>(fresh && !campaigns.length ? 'all' : 'here'), [campaign, setCampaign] = useState(campaigns[0]?.id ?? '')
  const [own, setOwn] = useState(own0), [std, setStd] = useState<Record<string, Own>>({})
  const [gone, setGone] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const isNew = key === NEW
  const all = useMemo(() => [...rows.map((r) => ({ ...r, ...std[r.id] }) as LevelRow), ...(made ? [made] : [])], [rows, std, made])
  const row = all.find((r) => r.key === key) ?? all[0]!
  const planOwn = isNew ? null : own.planOwn[row.key] ?? null, mine = isNew || !campaign ? null : own.campaignOwn[campaign]?.[row.key] ?? null
  const one = scope === 'one' && !isNew, here = scope === 'here' && !isNew
  const under = one ? withOwn(row, planOwn) : row, value = one ? mine : here ? planOwn : null
  const level = levelOf(under, value)
  const uses = use(row.key), plans = uses.others.length + (uses.hours > 0 ? 1 : 0)

  const change = (fields: Own) => (isNew ? setMade({ ...row, ...fields } as LevelRow) : setStd({ ...std, [row.id]: { ...std[row.id], ...fields } }))
  const edit = (e: LevelEdit) => {
    if (isNew || scope === 'all') change(editFields(row, null, e, 'standard'))
    else setOwn(putOwn(own, row.key, changeOwn(under, value, e), one ? campaign : undefined))
  }
  const same = (a: LevelRow, name: string) => a.name.trim().toLowerCase() === name.trim().toLowerCase()
  const held = boxes.why ? boxes.why : !row.name.trim() ? 'Give the level a name first' : all.some((r) => r.key !== row.key && same(r, row.name)) ? 'You have a level with this name' : null

  const save = async () => {
    setBusy(true); setError('')
    if (isNew) {
      const { id: _i, key: _k, builtIn: _b, name, ...rest } = row
      const res = await call<LevelRow>('POST', 'rank-targets', { ...rest, name: name.trim(), scopeCampaignId: scope === 'all' ? null : (scope === 'one' ? campaign : campaigns[0]?.id) || null })
      setBusy(false)
      if (!res.ok || !res.body) { setError(res.error); return }
      emitAdsChange('ads.schedule.changed')
      await onRows(res.body.key); onClose()
      return
    }
    for (const [id, fields] of Object.entries(std)) {
      const res = await call('PATCH', `rank-targets/${id}`, { ...fields, ...(typeof fields.name === 'string' ? { name: fields.name.trim() } : {}) })
      if (!res.ok) { setBusy(false); setError(refusedLine(rows.find((r) => r.id === id)?.name ?? '', 'could not be saved.', res.error)); return }
    }
    if (Object.keys(std).length) { emitAdsChange('ads.schedule.changed'); await onRows() }
    onOwn(own); setBusy(false); onClose()
  }
  /** Back to how it was: the plan's value, or (everywhere) the values this level had from the start. */
  const standard = async () => {
    if (scope !== 'all') { setOwn(putOwn(own, row.key, null, one ? campaign : undefined)); return }
    setBusy(true); setError('')
    const res = await call('POST', `rank-targets/${row.id}/reset`)
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    const { [row.id]: _was, ...others } = std
    setStd(others); emitAdsChange('ads.schedule.changed'); await onRows()
  }
  const remove = async () => {
    setBusy(true); setError('')
    const res = await call('DELETE', `rank-targets/${row.id}`)
    setBusy(false); setGone(false)
    if (!res.ok) { setError(res.error); return }
    emitAdsChange('ads.schedule.changed'); setKey(all.find((r) => r.key !== row.key)!.key); await onRows()
  }
  const canBack = scope === 'all' ? row.builtIn : !!value
  return (
    <BoxesOf boxes={boxes}>
      <Modal open onClose={onClose} busy={busy} size="detail" title={isNew ? 'New level' : 'All levels'} subtitle="What each colour does in the hours you paint with it."
        headerActions={<SegmentedControl size="sm" ariaLabel={isNew ? 'Show it in' : 'Change it for'} value={scope} onChange={(v) => setScope(v as LevelScope)} options={[{ value: 'here', label: 'Only this plan', disabled: isNew && !campaigns.length }, { value: 'one', label: 'One campaign', disabled: !campaigns.length }, { value: 'all', label: 'Everywhere' }]} />}
        footer={<>
          {!isNew && (canBack || row.builtIn) && <Button variant="quiet" heldReason={canBack ? null : 'It has no own value here'} onClick={() => void standard()}><RotateCcw size={13} aria-hidden /> Use the standard again</Button>}
          {!row.builtIn && !isNew && <Button variant="danger-outline" onClick={() => setGone(true)}><Trash2 size={13} aria-hidden /> Delete this level…</Button>}
          <span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>{isNew ? 'Add level' : 'Save levels'}</Button>
        </>}>
        {error && <NotDone title="Not saved" words={error} />}
        <div className="ads-lved">
          <div className="side" role="listbox" aria-label="Levels">
            {all.map((x, i) => <div role="option" tabIndex={x.key === row.key ? 0 : -1} aria-selected={x.key === row.key} key={x.key} onClick={() => setKey(x.key)} onKeyDown={(e) => { const to = moveIn(e, i, all.length); if (to !== null) { setKey(all[to]!.key); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus() } }} style={colour(levelOf(x))}><i /><span><b>{x.name || 'New level'}</b><em>{levelSays(levelOf(x, one || here ? own.planOwn[x.key] : null), prices.money ?? ((c) => (c / 100).toFixed(2)))}</em></span></div>)}
            {!made && <Button size="sm" block onClick={() => { setMade(newRow(rows)); setKey(NEW) }}><Plus size={13} aria-hidden /> New level</Button>}
          </div>
          <div className="main">
            <div className="ads-two">
              <Field label="Name" hint={isNew ? undefined : 'Name and colour are the same in every plan'}><Input value={row.name} maxLength={60} placeholder="For example: Lunch push" onChange={(e) => change({ name: e.target.value })} /></Field>
              <Field label="Colour"><ColorSwatchPicker value={row.color} onChange={(color) => change({ color })} ariaLabel="Colour" /></Field>
            </div>
            {scope === 'one' && <Field label={isNew ? 'For this campaign' : 'Only for this campaign'} hint={isNew ? 'It stands in the list only for this campaign and its plan' : 'All other campaigns of the plan keep the plan’s value'}><Listbox searchable width="100%" ariaLabel="Campaign" value={campaign} onChange={setCampaign} options={campaigns.map((c) => ({ value: c.id, label: c.name }))} /></Field>}
            {isNew && scope === 'here' && <p className="ads-sub">Only this plan, and other plans of its campaigns, have it in their list.</p>}
            {here && <p className="ads-sub">Nexus writes this value to each campaign of the plan, also to campaigns that join later.</p>}
            {scope === 'all' && !isNew && <Banner tone="warning">This changes the level in {plans === 0 ? 'every plan that uses it later. No plan uses it now.' : plans === 1 ? 'the 1 plan that uses it.' : `all ${plans} plans that use it.`} It works at the next look, within 15 minutes.</Banner>}
            <LevelForm key={`${row.key} ${scope} ${campaign}`} under={under} own={value} level={level} reach={isNew || scope === 'all' ? 'standard' : 'own'} prices={prices} symbol={symbol} onEdit={edit} />
            <GoesBack level={level} week={week} examples={examples} prices={prices} />
            {!isNew && scope !== 'all' && <OwnLine under={under} own={value} prices={prices} of={one ? 'campaign' : 'plan'} onBack={() => void standard()} />}
            {prices.normal != null && prices.money && <p className="ads-sub">Example with your middle bid of {prices.money(prices.normal)}: a click costs at most about {prices.money(clickCosts(level, prices.normal))}. The ads stay on in every level, also in “Min bid”.</p>}
            <div className="ads-row tight">
              {isNew ? <Tag>Not used yet</Tag> : <>{uses.hours > 0 && <Tag tone="info">Used in this plan</Tag>}{uses.others.length > 0 && <Tag>{uses.others.length} other {uses.others.length === 1 ? 'plan' : 'plans'}</Tag>}{plans === 0 && <Tag>Not used</Tag>}</>}
              <Tag>{row.builtIn ? 'From Nexus' : 'Your own level'}</Tag>
            </div>
          </div>
        </div>
      </Modal>
      {gone && (
        <Modal open onClose={() => setGone(false)} busy={busy} size="sm" title={`Delete “${row.name}”?`} subtitle={plans ? `${usedWords(uses)[0]!.toUpperCase()}${usedWords(uses).slice(1)} use it. These hours then hold nothing: your bids stay as they are.` : 'No plan uses it.'}
          footer={<><span className="ads-grow" /><Button onClick={() => setGone(false)}>Keep it</Button><Button variant="danger" onClick={() => void remove()}>Delete</Button></>} />
      )}
    </BoxesOf>
  )
}
