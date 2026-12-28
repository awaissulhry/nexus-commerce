'use client'

/** AI Advertising: two ways to let Nexus work. Goals = Nexus builds new campaigns for a product. Brain = Nexus runs the campaigns you have. Both work on Amazon only. */
import { Sparkles } from 'lucide-react'
import { EmptyState, Tabs } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, AdsPage, useWhere } from '../_frame'
import { Card } from '../_parts/Card'
import { ReadingLines } from '../_parts/states'
import { whereAsked } from '../_parts/whereAsked'
import { useAddress } from '../_today/useAddress'
import { HeadDates } from '../campaigns/_manager/HeadDates'
import { daysOf } from '../reporting/address'
import { Brain } from './brain/Brain'
import { fromOld } from './goals/address'
import { Goals } from './goals/Goals'
import '../campaigns/_manager/manager.css'
import '../_insight/insight.css'

const SUB = { goals: 'Give Nexus a product, a budget and a goal. It builds the campaigns and looks after them.', brain: 'One Brain for the campaigns you have: it learns, and does what you let it do.' } as const
export function AiAdvertising() {
  const [q, put] = useAddress(fromOld), where = useWhere(), amazon = whereAsked('amazon', where), ebay = where.has('ebay'), ready = where.ready && where.list.state !== 'reading', tab = q.get('tab') === 'brain' ? 'brain' : 'goals', markets = amazon.markets?.length ? amazon.markets : null
  return (
    <AdsPage where title="AI Advertising" subtitle={SUB[tab]} actions={tab === 'goals' && amazon.on ? <HeadDates days={q.get('from') ? daysOf(q) : null} onDays={(d) => put(d ? { ...d } : { from: null, to: null })} /> : undefined}>
      <Tabs size="lg" overflow="scroll" ariaLabel="Parts of AI Advertising" tabs={[{ id: 'goals', label: 'Goals' }, { id: 'brain', label: 'Nexus Brain' }]} active={tab} onChange={(id) => put({ tab: id === 'goals' ? null : id, open: null, btab: null, gtab: null }, true)} />
      {ready && amazon.on && ebay && <p className="ads-small ads-sub">You see Amazon here. On eBay a rule keeps your rate inside your margin: <AdsLink className="ads-link" href="/marketing/ads/rules-automation/bid?chs=ebay">Rates and bids</AdsLink>.</p>}
      {!ready ? <ReadingLines rows={8} label="where you look" />
        : !amazon.on ? <Card title="Only on Amazon"><EmptyState icon={<Sparkles size={24} aria-hidden />} title="Goals and the Brain work on Amazon only" description="On eBay a rule can keep your rate inside your margin. That one rule does most of the work there." action={<span className="ads-row tight"><Button variant="primary" asChild><AdsLink href="/marketing/ads/rules-automation/bid?chs=ebay">Open rates and bids</AdsLink></Button><Button onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button></span>} /></Card>
          : tab === 'brain' ? <Brain key={markets?.join(',') ?? 'all'} q={q} put={put} where={where} markets={markets} /> : <Goals key={markets?.join(',') ?? 'all'} q={q} put={put} where={where} markets={markets} />}
    </AdsPage>
  )
}
