'use client'

/** Who moved the money: every change of a day budget, from → to, who, why, if it arrived, and the way back. */
import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Listbox } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { ChangeList } from '../../_parts/money/ChangeTable'
import { moneyChanges, type ChangeRow } from '../../_parts/money/changes'
import { NotRead, ReadingLines } from '../../_parts/states'
import { useAdsSync } from '../../rules-automation/_shared/adsBus'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import type { TabProps } from '../_month/MonthTab'

const DAY = 86_400_000, MOST = 500, DAYS = [{ value: '1', label: 'Today' }, { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }], TONES = ['cat-1', 'cat-3', 'cat-4', 'cat-6', 'cat-5', 'cat-2'] as const
export function MovesTab({ q, put, held }: Pick<TabProps, 'q' | 'put' | 'held'>) {
  const where = useWhere(), n = DAYS.some((d) => d.value === q.get('days')) ? q.get('days')! : '7', who = q.get('who'), [more, setMore] = useState(false)
  const from = useMemo(() => { const now = new Date(); if (n === '1') now.setHours(0, 0, 0, 0); return new Date(n === '1' ? now.getTime() : Math.floor(now.getTime() / 60_000) * 60_000 - Number(n) * DAY).toISOString() }, [n])
  const read = useRead<{ items: ChangeRow[] }>(`changes?field=dailyBudget&from=${encodeURIComponent(from)}&entityType=CAMPAIGN&limit=${MOST}`, { keep: false })
  useAdsSync(['ads.budget.changed', 'ads.rule.changed', 'ads.schedule.changed'], () => void read.again())
  const money = useMemo(() => new Map((where.list.answer?.places ?? []).flatMap((p) => (p.channel.toUpperCase() === 'AMAZON' && p.market ? [[p.market, p.currency] as const] : []))), [where.list.answer])
  // A campaign that is gone from the list has no market any more: it stands here as long as every market is looked at.
  const near = useMemo(() => { if (!read.data) return null; const market = new Map(read.data.items.map((r) => [r.campaign?.id ?? r.entity.id, r.marketplace ?? null])), all = moneyChanges(read.data.items, (id) => money.get(market.get(id) ?? '')).filter((c) => !c.place), whole = where.choice.markets === null && where.choice.places === null; return all.filter((c) => (c.market ? where.has('AMAZON', c.market) : whole && where.has('AMAZON'))) }, [read.data, money, where])
  const by = useMemo(() => { const m = new Map<string, number>(); for (const c of near ?? []) m.set(c.who, (m.get(c.who) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]) }, [near]), list = (near ?? []).filter((c) => !who || c.who === who), refused = (near ?? []).filter((c) => c.state === 'failed').length, shown = more ? list : list.slice(0, 12)
  return (
    <Card title="Who moved the money" sub={`Every change of a day budget${where.has('EBAY') ? ' at Amazon' : ''}, newest first. Take back works for 7 days.`} right={<div className="ads-row tight"><Listbox size="sm" width={148} ariaLabel="Days" value={n} onChange={(v) => { setMore(false); put({ days: v === '7' ? null : v }) }} options={DAYS} /><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?field=dailyBudget">All in the change log</AdsLink></Button></div>}>
      {read.error && !near ? <NotRead what="The changes" onRetry={() => void read.again()}>They may still be there: the change log has them too.</NotRead> : !near ? <ReadingLines rows={7} label="the changes" /> : <>
        {near.length > 0 && <StageBar phone="scroll" label="Who moved the money" title="Who" summary={<><b>{near.length}</b> {near.length === 1 ? 'change' : 'changes'}{refused ? `, ${refused} refused` : ''}{read.data!.items.length >= MOST ? `, the newest ${MOST} are counted` : ''}</>} noun="changes" selected={who} onSelect={(id) => { setMore(false); put({ who: id === who ? null : id }) }} segments={by.map(([id, value], i) => ({ id, label: id, value, tone: TONES[i % TONES.length]! }))} />}
        {list.length ? <ChangeList changes={shown} held={held} onChanged={() => void read.again()} /> : <p className="ads-sub">{near.length ? `${who} moved nothing in these days.` : 'Nothing in these days.'}</p>}
        {list.length > shown.length && <span><Button size="sm" onClick={() => setMore(true)}>Show all {list.length}</Button></span>}
        <div className="ads-m-foot"><span className="ads-check ok"><Check size={14} aria-hidden /><span>All together may move a budget by at most −30% or +50% (or €10) in one day. A change that goes further is refused whole: nothing is sent. At midnight, UTC, it starts again.{where.has('EBAY') && ' eBay budgets stand in the change log of eBay.'}</span></span></div>
      </>}
    </Card>
  )
}
