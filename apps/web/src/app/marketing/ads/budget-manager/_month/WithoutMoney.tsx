'use client'

/**
 * The Budget Manager for a person who may not see money. Its amounts are what the page is for, so nothing is changed here; what is no
 * amount stands: which markets and which shared money there are, what the helpers do, and what is stopped.
 */
import type { AdsMonthRow } from '@nexus/shared/ads-month'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, ChannelMark } from '../../_frame'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/money/Fit'
import { many } from '../../_parts/money/format'
import { NotRead, ReadingLines } from '../../_parts/states'
import { dayWords } from '../../campaigns/_manager/format'
import { NEEDS_MONEY } from '../../_shared/whole'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { MODE, type Pool } from '../_pools/pools'
import { LowTag } from '../_parts'
import { asksWords, campaignWords, goesOnWords, haltOf, hasPaused, keptOffWords, pausedWords, placeWords } from '../_model/month'

const name = (channel: string, title: string, sub: string) => <span className="ads-m-rn" key="n"><ChannelMark channel={channel.toLowerCase()} size={18} /><span className="ads-two-line"><b>{title}</b><em>{sub}</em></span></span>
const quiet = (words: string) => <span className="ads-muted" key="q">{words}</span>

export function WithoutMoney({ tab, rows, onPaused }: { tab: 'month' | 'campaigns' | 'pools'; rows: readonly AdsMonthRow[]; onPaused: (id: string) => void }) {
  const pools = useRead<{ pools: Pool[] }>(tab === 'pools' ? 'money-pages/pools' : null)
  return <>
    <Banner tone="info" title={NEEDS_MONEY} action={tab === 'campaigns' ? <Button size="sm" asChild><AdsLink href="/marketing/ads/campaigns">Open the Ad Manager</AdsLink></Button> : undefined}>
      {tab === 'month' ? 'The budgets of a month, what was spent and where it ends are hidden from you.' : tab === 'campaigns' ? 'The budgets of the campaigns are hidden from you. The campaigns themselves are in the Ad Manager.' : 'The amounts that campaigns share are hidden from you.'} Nexus goes on as before. Ask the owner of the business.
    </Banner>
    {tab === 'month' && <Card title="What works without you" sub="The two helpers of each market.">
      <Table label="The markets" density="roomy" stackOnPhone columns={['Where', 'Keep the pace', 'Stop at the limit', 'Now']} widths={['37%', '18%', '18%', '27%']} rows={rows.filter((r) => !r.tag).map((r) => ({ id: r.id, cells: [
        name(r.channel, placeWords(r), campaignWords(r)), r.plan.pace === null ? quiet('Not on this shop') : r.plan.pace ? 'Auto' : 'Off', r.standing ? quiet('Only Nexus stops') : r.plan.stop ? 'On' : 'Off',
        haltOf(r) ? <span key="s" className="ads-m-low" style={{ textAlign: 'start' }}><LowTag says={r.stopped ? 'Very low bids' : 'Paused'} title="Its money is spent" /><em>{`Since ${dayWords(haltOf(r)!.since.slice(0, 10))}. ${pausedWords([r])} ${keptOffWords([r])} ${goesOnWords([r], true)}`.replace(/ +/g, ' ').trim()}</em>{hasPaused(r) && <Button size="xs" variant="link" onClick={() => onPaused(r.id)}>See what is paused…</Button>}</span> : asksWords([r]) ? <span key="s" className="ads-m-low" style={{ textAlign: 'start' }}><LowTag says="Waits for you" title="Nobody knows who switched it off" /><em>{asksWords([r])}</em><Button size="xs" variant="link" onClick={() => onPaused(r.id)}>See what is paused…</Button></span> : quiet(r.noWrite ? 'Nexus only reads it' : 'Runs'),
      ] }))} /></Card>}
    {tab === 'pools' && (pools.error && !pools.data ? <NotRead what="The shared money" onRetry={() => void pools.again()}>It goes on as before.</NotRead> : !pools.data ? <ReadingLines rows={4} label="the shared money" /> : <Card title="Shared money" sub={pools.data.pools.length ? 'One amount a day for several campaigns.' : 'There is none yet.'}>
      {pools.data.pools.length > 0 && <Table label="Shared money" density="roomy" stackOnPhone columns={['Name', 'Mode', 'Moved in 7 days']} widths={['50%', '20%', '30%']} rows={pools.data.pools.map((p) => ({ id: p.key, cells: [name(p.campaigns[0]?.channel ?? 'AMAZON', p.name, many(p.campaigns.length, 'campaign')), MODE[p.mode].w, many(p.moved7d, 'time')] }))} />}</Card>)}
  </>
}
