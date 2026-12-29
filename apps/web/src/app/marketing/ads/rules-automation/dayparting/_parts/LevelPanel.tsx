'use client'

/**
 * Under the brushes: what the level in the hand does, and for whom a change counts. "This plan" and "one campaign" are kept
 * with the plan; "all plans" changes the level itself and has its own button, because it reaches plans that run now.
 */
import { useEffect, useState } from 'react'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { Banner, Listbox } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { emitAdsChange } from '../../_shared/adsBus'
import { call } from '../_data/api'
import { changeOwn, editFields, levelOf, ownWords, withOwn, type LevelEdit, type LevelRow, type Own, type PriceKit } from '../_model/levels'
import { setOwn as putOwn } from '../_model/planDraft'
import type { Week } from '../_model/week'
import { colour } from './bits'
import type { LevelScope, LevelUse, OwnState } from './AllLevels'
import { GoesBack, LevelForm, OwnLine } from './LevelForm'
import { notDone } from '../../../_shared/lostWords'
import { useBoxesHere } from '../../../_parts/boxes'

export interface LevelPanelProps {
  row: LevelRow
  own: OwnState
  onOwn: (next: OwnState) => void
  campaigns: ReadonlyArray<{ id: string; name: string }>
  week: Week; use: LevelUse; prices: PriceKit; symbol: string; examples: readonly number[]
  scope: LevelScope; onScope: (s: LevelScope) => void
  onNew: () => void; onAll: () => void; onRows: () => Promise<void>
  readOnly?: boolean
}
export function LevelPanel({ row, own, onOwn, campaigns, week, use, prices, symbol, examples, scope: asked, onScope, onNew, onAll, onRows, readOnly }: LevelPanelProps) {
  const scope = asked === 'one' && !campaigns.length ? 'here' : asked
  const [campaign, setCampaign] = useState(''), [std, setStd] = useState<Own | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const box = useBoxesHere()?.why ?? null, no = said && !said.ok ? notDone('Not saved', said.words) : null
  const id = campaigns.some((c) => c.id === campaign) ? campaign : campaigns[0]?.id ?? ''
  useEffect(() => { setStd(null); setSaid(null) }, [row.id, scope])

  const now = { ...row, ...(scope === 'all' ? std : null) } as LevelRow, planOwn = own.planOwn[row.key] ?? null, mine = own.campaignOwn[id]?.[row.key] ?? null
  const one = scope === 'one', under = one ? withOwn(now, planOwn) : now, value = one ? mine : scope === 'here' ? planOwn : null
  const level = levelOf(under, value), plans = use.others.length + (use.hours > 0 ? 1 : 0)
  const others = campaigns.filter((c) => own.campaignOwn[c.id]?.[row.key])
  const edit = (e: LevelEdit) => {
    setSaid(null)
    if (scope === 'all') setStd({ ...std, ...editFields(now, null, e, 'standard') })
    else onOwn(putOwn(own, row.key, changeOwn(under, value, e), one ? id : undefined))
  }
  const saveAll = async () => {
    setBusy(true)
    const res = await call('PATCH', `rank-targets/${row.id}`, std)
    setBusy(false)
    if (!res.ok) { setSaid({ ok: false, words: res.error }); return }
    emitAdsChange('ads.schedule.changed')
    await onRows(); setStd(null); setSaid({ ok: true, words: 'Saved for all plans. It works at the next look, within 15 minutes.' })
  }
  return (
    <div className="ads-lpanel" style={colour(level)}>
      <div className="ads-row">
        <b className="ads-lv"><i /><span className="nm">What “{row.name}” does</span></b><span className="ads-grow" /><span className="ads-sub">Change it for</span>
        <SegmentedControl size="sm" wrap ariaLabel="Change it for" value={scope} onChange={(v) => onScope(v as LevelScope)} options={[{ value: 'here', label: 'this plan' }, { value: 'one', label: 'one campaign', disabled: !campaigns.length }, { value: 'all', label: 'all plans' }]} />
        {!readOnly && <Button size="sm" onClick={onNew}><Plus size={13} aria-hidden /> New level</Button>}{!readOnly && <Button size="sm" onClick={onAll}><SlidersHorizontal size={13} aria-hidden /> All levels</Button>}
      </div>
      {one && (
        <div className="ads-row">
          <span className="ads-sub">Campaign</span><Listbox size="sm" width={280} searchable ariaLabel="Campaign" value={id} onChange={setCampaign} options={campaigns.map((c) => ({ value: c.id, label: c.name }))} />
          <span className="ads-sub">Own values now: <b>{others.length} {others.length === 1 ? 'campaign' : 'campaigns'}</b></span>
          {others.slice(0, 3).map((c) => <span key={c.id} className="ads-row tight"><Tag tone="info" truncate title={c.name}>{c.name} · {ownWords(withOwn(now, planOwn), own.campaignOwn[c.id]![row.key], prices.money ?? ((v) => (v / 100).toFixed(2)))}</Tag>{!readOnly && <Button size="xs" onClick={() => onOwn(putOwn(own, row.key, null, c.id))} aria-label={`Take the own value of ${c.name} away`}>Take it away</Button>}</span>)}
          {others.length > 3 && <span className="ads-sub">and {others.length - 3} more</span>}
        </div>
      )}
      {scope === 'all' && (
        <Banner tone={no ? no.tone : said?.ok && !std ? 'success' : 'warning'} title={no?.title}
          action={std ? <span className="ads-row tight"><Button size="sm" onClick={() => { setStd(null); setSaid(null) }}>Undo</Button><Button size="sm" variant="primary" heldReason={busy ? 'Saving…' : box} onClick={() => void saveAll()}>Save for all plans</Button></span> : undefined}>
          {no?.text ?? said?.words ?? `This changes the level in ${plans === 0 ? 'every plan that uses it later. No plan uses it now.' : plans === 1 ? 'the 1 plan that uses it.' : `all ${plans} plans that use it.`}`}
        </Banner>
      )}
      <LevelForm key={`${row.key} ${scope} ${id}`} under={under} own={value} level={level} reach={scope === 'all' ? 'standard' : 'own'} prices={prices} symbol={symbol} onEdit={edit} readOnly={readOnly} />
      <GoesBack level={level} week={week} examples={examples} prices={prices} />
      {scope !== 'all' && !readOnly && <OwnLine under={under} own={value} prices={prices} of={one ? 'campaign' : 'plan'} onBack={() => onOwn(putOwn(own, row.key, null, one ? id : undefined))} />}
    </div>
  )
}
