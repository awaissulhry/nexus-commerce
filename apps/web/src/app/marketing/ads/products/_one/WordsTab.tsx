'use client'

/** Words: what buyers search, our part of what they see, click and buy, and what the ads did with the same word. */
import { useMemo, useState } from 'react'
import type { AdsProductWord, AdsProductWords } from '@nexus/shared/ads-products'
import { EmptyState, Listbox } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button, Input } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead } from '../../_parts/states'
import { listOf, plural } from '../../_today/values'
import { count, dayWords, money, percent } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { ADS } from '../_list/model'
import { Got } from './parts'
import { wordTip, wordTiles } from './words'

const STAGES = [['seenPct', 'Seen'], ['clickedPct', 'Clicked'], ['boughtPct', 'Bought']] as const
export function WordsTab({ id, read, amazon, market, markets, onMarket }: { id: string; read: Read<AdsProductWords>; /** Amazon is chosen in the bar "Where". */ amazon: boolean; market: string | null; markets: readonly string[]; onMarket: (m: string) => void }) {
  const [q, setQ] = useState(''), [many, setMany] = useState(25), words = read.data?.words, fit = useMemo(() => (words ?? []).filter((w) => w.word.toLowerCase().includes(q.trim().toLowerCase())), [words, q])
  if (!market) return <Card title="No words yet"><EmptyState title="It has no Amazon market" description="Words come from Amazon. eBay promotes the whole listing." /></Card>
  if (!amazon) return <Card title="Words come from Amazon"><EmptyState title="eBay does not say the words of one product" description="It gives the searches of a keyword campaign, for all its listings together." action={<Button asChild><AdsLink href={`${ADS}/campaigns?chs=ebay&level=searches`}>The searches of eBay</AdsLink></Button>} /></Card>
  const at = (w: AdsProductWord) => `${ADS}/campaigns?level=searches&product=${encodeURIComponent(id)}&q=${encodeURIComponent(w.word)}`
  return (
    <Got read={read} what="its words" rows={9}>{(d) => { const t = wordTiles(d.words); return (
      <>
        {d.unread.length > 0 && <NotRead what={listOf(d.unread).replace(/^./, (c) => c.toUpperCase())} onRetry={() => void read.again()}>What stands below is right, but not all of it is here.</NotRead>}
        <Tiles minTileWidth={180} metrics={[{ label: 'Searches with a click', value: count(t.clicked), accent: 'var(--nds-viz-cat-1)', hint: 'on its ads, 30 days' }, { label: 'Best 2 words bring', value: t.best === null ? '–' : percent(t.best, 0), accent: 'var(--nds-success)', hint: t.best === null ? 'No orders from ads' : 'of the orders from ads' }, { label: 'Seen too little', value: count(t.little), accent: 'var(--nds-warning)', hint: 'They buy it, but few see it' }, { label: 'Clicks, no sale', value: count(t.empty), accent: 'var(--nds-danger)', hint: t.emptyCents === null ? 'Ten clicks and more' : `cost ${money(t.emptyCents, d.currency)}` }]} />
        <Card title="Where do we win and lose the buyer?" sub={d.week ? `Our part of the market for each search on Amazon, the week from ${dayWords(d.week)}. The longer the bar, the bigger our part.` : 'Amazon sent no report about our part of the market yet. The orders and clicks of the ads are here.'}
          right={<span className="ads-row">{markets.length > 1 && <Listbox size="sm" ariaLabel="Market" value={market} onChange={(v) => onMarket(String(v))} options={markets.map((m) => ({ value: m, label: marketName(m) }))} />}<Input size="sm" type="search" placeholder="Find a word" aria-label="Find a word" value={q} onChange={(e) => setQ(e.target.value)} /><Button size="sm" asChild><AdsLink href={`${ADS}/campaigns?level=keywords&product=${encodeURIComponent(id)}`}>Its keywords</AdsLink></Button></span>}>
          {!d.words.length ? <EmptyState title="No words yet" description={`Nobody clicked on its ads in ${marketName(market)} in 30 days, and Amazon sent no report.`} /> : !fit.length ? <p className="ads-sub">No word fits “{q}”.</p> : <ul className="ads-p-words">
            <li className="h" aria-hidden><span>Search</span>{STAGES.map(([, s]) => <span key={s}>{s}</span>)}<span>Orders</span><span>ACoS</span><span>What we see</span></li>
            {fit.slice(0, many).map((w) => <li key={w.word}><span className="w"><b>{w.word}</b><em>{w.volume ? `${count(w.volume)} searches a week` : 'Not in the report of Amazon'}{w.hasKeyword ? ' · has a keyword' : ''}</em></span>
              {STAGES.map(([k, s], i) => <span key={k} className="m" data-lack={(w[k] !== null && i > 0 && w[STAGES[i - 1]![0]] !== null && w[STAGES[i - 1]![0]]! >= 1 && w[k]! < w[STAGES[i - 1]![0]]! * 0.6) || undefined}><i style={{ width: `${w[k] ?? 0}%` }} /><b>{w[k] === null ? '–' : percent(w[k], w[k]! < 10 ? 1 : 0)}</b><em>{s}</em></span>)}
              <span className="n" data-k="Orders">{count(w.orders)}</span><span className="n" data-k="ACoS">{w.salesCents ? percent(((w.spendCents ?? 0) / w.salesCents) * 100, 0) : w.clicks ? 'No sale' : '–'}</span><span className="d"><span>{wordTip(w)}</span><Button size="xs" variant="tonal" asChild><AdsLink href={at(w)} aria-label={`Change the ads of ${w.word}`}>Open</AdsLink></Button></span></li>)}
          </ul>}
          {fit.length > many && <div><Button size="sm" onClick={() => setMany((n) => n + 50)}>Show {Math.min(50, fit.length - many)} more</Button></div>}
          <p className="ads-sub">{d.total > d.words.length ? `The ${d.words.length} biggest of ${count(d.total)} words. ` : ''}{d.sharedGroups > 0 ? `${plural(d.sharedGroups, 'ad group')} also ${d.sharedGroups === 1 ? 'holds' : 'hold'} other products: their clicks are not counted here. ` : ''}Bids, own campaigns and blocked words: <AdsLink className="ads-link" href={`${ADS}/campaigns?level=searches&product=${encodeURIComponent(id)}`}>all its searches</AdsLink>. The place of every word: <AdsLink className="ads-link" href={`${ADS}/rules-automation/keyword-tracker`}>Rank &amp; share</AdsLink>.</p>
        </Card>
      </>) }}</Got>
  )
}
