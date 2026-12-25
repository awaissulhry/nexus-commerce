'use client'

/** What the numbers mean, how old they are in each market, and what nobody knows. The page's honest corner. */
import { Ban, CheckCircle2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card, KeyValue, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Go, ReadingRows } from '../_searches/parts'
import { plural } from '../_searches/words'
import { dayWords, relWords } from '../bid/_shared/format'
import { weekWords } from './rank'
import type { MarketsAnswer, RankMarket } from './rankTypes'

const LISTINGS = '/products'
export function stateSaid(m: RankMarket, mostDays: number): { tone: 'positive' | 'warning' | 'danger' | 'neutral'; word: string; more: string | null } {
  if (!m.onSale && m.state !== 'good') return { tone: 'danger', word: 'No active listing', more: 'Amazon reports only products that are on sale there' }
  switch (m.state) {
    case 'good': return { tone: 'positive', word: 'Good', more: null }
    case 'older': return { tone: 'warning', word: 'An older week', more: `the newest week is not complete: ${m.newestSearches} of about ${m.normal} searches` }
    case 'thin': return { tone: 'warning', word: 'Not complete', more: `${m.searches} of about ${m.normal} searches: read it as a sign` }
    case 'old': return { tone: 'danger', word: 'Too old', more: `older than ${mostDays} days, so its rules move no bid` }
    default: return { tone: 'neutral', word: 'No report yet', more: 'Amazon sent nothing for it. It needs your registered brand' }
  }
}
const Know = ({ no, children }: { no?: boolean; children: ReactNode }) => <span className={`ads-check${no ? '' : ' ok'}`}>{no ? <Ban size={14} aria-hidden /> : <CheckCircle2 size={14} aria-hidden />}<span>{children}</span></span>

export function AboutWindow({ d, error, again, market, onFile, onClose }: { d: MarketsAnswer | null; error: string | null; again: () => void; market: string; onFile: () => void; onClose: () => void }) {
  const here = d?.markets.find((m) => m.market === market), r = d?.report
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title="About these numbers" subtitle="They come from one Amazon report, one week at a time. It needs your registered brand." footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>I understand</Button></>}>
      <div className="ads-col ads-gap">
        {error ? <NotRead what="The weeks of your markets" onRetry={again}>{error}</NotRead> : !d ? <ReadingRows label="the weeks" n={4} /> : <SummaryTable label="Markets" density="roomy" stackOnPhone columns={['Market', 'Week we show', 'Your products in it', 'State']} widths={['16%', '22%', '20%', '42%']} align={[undefined, undefined, 'right', 'left']} rows={d.markets.map((m) => { const s = stateSaid(m, d.mostDays); return { id: m.market, cells: [<b key="m">{marketName(m.market)}</b>, m.week ? weekWords(m.week) : '–', m.advertised ? `${m.products} of ${m.advertised}` : '–', <span key="s" className="ads-two-line ads-h-long"><span><Tag tone={s.tone}>{s.word}</Tag></span>{s.more && <em>{s.more}{!m.onSale && m.state !== 'good' && <> <Go href={LISTINGS}>Open your products</Go></>}</em>}</span>] } })} />}
        <div className="ads-r-two">
          <Card header="What we know" headingLevel={3}><div className="ads-col">
            <Know><b>Searches a week:</b> how often buyers typed it. <b>Views:</b> how often a product was shown for it. One search shows many products, so views are the bigger number.</Know>
            <Know><b>Share of views:</b> your views out of all views of this search, all your products together.</Know>
            <Know><b>Share of clicks:</b> your clicks out of all clicks.</Know>
            <Know><b>Our ads at the very top:</b> of all the times your ad could stand first, how often it did. Amazon gives it for some campaigns only.</Know>
            <Know><b>Small numbers:</b> searches with few views or clicks stand at the end when you sort by share. Their share jumps.</Know>
            <Know><b>A change</b> counts only searches that have a number in both weeks.</Know>
            <Know><b>0%</b> is a real number: nobody saw you. <b>Never measured</b> is not zero.</Know></div></Card>
          <Card header="What nobody knows" headingLevel={3}><div className="ads-col">
            <Know no><b>Your place in the normal results.</b> Amazon sells no such number. If you have a file with places, you can load it. <Button size="xs" onClick={onFile}>Load a file…</Button></Know>
            <Know no><b>Today.</b> A week comes about 10 days after it ends.</Know>
            <Know no><b>All your products.</b> {here?.advertised ? `Amazon counts ${here.products} of your ${here.advertised} advertised products in ${marketName(market)}. ` : 'Amazon counts only some of your products. '}Your real part can only be higher.</Know>
            <Know no><b>Weeks that were read in a wrong way.</b> Nexus leaves them out, and the lines have a gap there.</Know></div></Card>
        </div>
        {r && <Card header="The report" headingLevel={3} description="Nexus asks Amazon every night. A new week comes once a week."><KeyValue columns={3} dense labelCase="sentence" items={[
          { label: 'The newest line came', value: r.lastLineAt ? relWords(r.lastLineAt) : 'Never', hint: r.silentNights > 1 ? `${plural(r.silentNights, 'night')} without a new line` : undefined }, { label: 'Nexus asked last', value: r.lastAskedAt ? relWords(r.lastAskedAt) : 'Not known' },
          { label: 'This week is shown until', value: r.fallsOut ? dayWords(r.fallsOut) : '–', hint: r.fallsOut ? 'if no new week comes' : undefined },
          { label: 'Places that you loaded', value: r.places.count.toLocaleString('en-GB'), hint: r.places.newest ? `the newest from ${dayWords(r.places.newest)}` : `none in the last ${d!.mostDays} days` },
        ]} /></Card>}
        <p className="ads-sub">You cannot add markets together: 3% in one and 1% in another are not 4%. So this page shows one market.</p>
      </div>
    </Modal>
  )
}
