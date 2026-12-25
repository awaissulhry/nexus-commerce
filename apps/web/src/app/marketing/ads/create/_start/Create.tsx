'use client'

/** The one place where a campaign begins: a new one, one of before, or many changes in one file of Excel. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Listbox, Tabs } from '@/design-system/components'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsPage, useWhere } from '../../_frame'
import { STARTS, useRead, type Starts } from '../_makers/api'
import { CREATE } from '../_makers/MakerShell'
import { useAmazonMarkets } from '../_makers/useMarkets'
import { Before } from './Before'
import { NewCampaign } from './NewCampaign'
import { Excel } from '../excel/Excel'

const TABS = [{ id: 'new', label: 'New campaign' }, { id: 'before', label: 'Started before' }, { id: 'excel', label: 'Change many with Excel' }] as const
type Tab = (typeof TABS)[number]['id']
const tabOf = (v: string | null): Tab => TABS.find((t) => t.id === v)?.id ?? 'new'

export function Create() {
  const q = useSearchParams(), router = useRouter(), where = useWhere(), tab = tabOf(q.get('tab')), markets = useAmazonMarkets()
  const starts = useRead<Starts>(STARTS), items = starts.data?.items ?? null, [market, setMarket] = useState('')
  useEffect(() => { if (!market && markets.first) setMarket(markets.first) }, [market, markets.first])
  const go = useCallback((t: string) => { const p = new URLSearchParams(q.toString()); for (const k of ['job', 'step', 'shop', 'what', 'open', 'set', 'fit']) p.delete(k); if (t === 'new') p.delete('tab'); else p.set('tab', t); router.push(`${CREATE}${p.size ? `?${p}` : ''}`) }, [q, router])
  const counted = useMemo(() => TABS.map((t) => (t.id === 'before' && items ? { ...t, count: items.length } : t)), [items])
  return (
    <AdsPage where={{ only: ['amazon', 'ebay'] }} title="New campaign & Excel" subtitle="Start something new, go on with a draft, or change many things in one file."
      actions={tab === 'new' ? <Listbox size="sm" width={186} ariaLabel="Market" value={market} placeholder={markets.state === 'reading' ? 'Reading your markets…' : 'Pick a market'} onChange={(m) => { setMarket(m); markets.remember(m) }} options={markets.options.map((o) => ({ value: o.code, label: o.why ? `${o.name}, ${o.short}` : `Start in ${o.name}`, disabled: !!o.why, ...(o.why ? { title: o.why } : {}) }))} /> : undefined}>
      <Tabs ariaLabel="New campaign and Excel" overflow="scroll" active={tab} onChange={go} tabs={counted} />
      {tab === 'new' && <NewCampaign market={market} starts={items} only={where.only('EBAY') ? 'ebay' : where.has('EBAY') ? null : 'amazon'} onStarts={starts.again} />}
      {tab === 'before' && <Before starts={starts} onNew={() => go('new')} />}
      {tab === 'excel' && <Excel />}
    </AdsPage>
  )
}
