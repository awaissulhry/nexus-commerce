'use client'

/** One question with its proof: what changes, what a yes does, why Nexus asks, all its numbers, and what was said about it before. */
import { ArrowRight, Check, CheckCircle2, CircleAlert, Ellipsis, VolumeX, Zap } from 'lucide-react'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Banner, KeyValue, Menu, Timeline, type MenuItemDef } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { PercentStepper } from '../_parts/PercentStepper'
import Link from '@/lib/workspaces/Link'
import { AdsLink, channelName, marketName } from '../_frame'
import { count, money, percent, whenCap } from '../campaigns/_manager/format'
import { currencySymbol } from '../rules-automation/bid/_shared/format'
import { Table } from '../_parts/Table'
import { stopSays } from '../_parts/stopTime'
import { Planned } from '../_parts/Planned'
import { plainWords } from '../_shared/serverWords'
import { NEEDS_MONEY } from '../_shared/whole'
import { DaysGraph } from '../_today/DaysGraph'
import { valueWords } from '../_today/values'
import { acosOf, boxStart, byWords, hiddenNext, KIND_LABEL, monthWords, nameWords, nextWords, noYesWords, ownOf, proofOf, shopName, volumeOf, whereWords, yesDoes, yesNotes, yesWord } from './ask'
import { APPROVALS, askerHref, groupHref, placeHref } from './links'
import type { Told } from './send'
import { BoxesOf, useBoxes } from '../_parts/boxes'

export interface AskOneProps {
  a: AdsTodayAsk; ids: readonly string[]; onGo: (id: string) => void; onClose: () => void
  tab: string; onTab: (t: string) => void
  text: string | undefined; onText: (t: string) => void
  /** Why nobody can say yes now; why nothing at all can be said. */
  heldYes: string | null; held: string | null
  told: Told | undefined
  onYes: () => void; onNo: () => void; quiet: MenuItemDef[]
  /** Its rule goes to Auto, with a look first; null: it has none that could. */
  onAlone: (() => void) | null
  /** Lowest bid, pause: only for a keyword. */
  more: MenuItemDef[]
}
const BEFORE: Readonly<Partial<Record<AdsTodayAsk['does'], string>>> = { bid: 'Bid now', rate: 'Rate now', budget: 'Budget a day now', place: 'More for this place now', goal: 'Bid now' }

export function AskOne({ a, ids, onGo, onClose, tab, onTab, text, onText, heldYes, held, told: said, onYes, onNo, quiet, onAlone, more }: AskOneProps) {
  // It moved: nothing was sent, so the question is open again, with its new numbers.
  const boxes = useBoxes(), told = said?.fresh ? undefined : said, quick = a.atOnce || a.channel === 'ebay'
  const { own, bad } = ownOf(a, text), no = noYesWords(a), month = monthWords(a), volume = volumeOf(a), n = a.numbers, proof = proofOf(a), who = askerHref(a), at = placeHref(a), inGroup = groupHref(a), eur = a.next?.unit === 'money', start = Number(boxStart(a)), value = Number((text ?? boxStart(a)).replace(',', '.')), asked = a.from === 'asked'
  return (
    <BoxesOf boxes={boxes}><DetailModal open onClose={onClose} title={nameWords(a)} subtitle={whereWords(a)} nav={{ ids, current: a.id, onGo, noun: 'question' }} activeTab={tab} onTabChange={onTab}
      meta={<><Tag tone="info">{KIND_LABEL[a.kind]}</Tag><Tag>{channelName(a.channel, [])}{a.market ? ` ${marketName(a.market)}` : ''}</Tag><Tag>{byWords(a)}</Tag>{a.strong === 'high' && <Tag tone="warning">High</Tag>}</>}
      actions={<>{who && <Button size="sm" asChild><AdsLink href={who}>{a.by.kind === 'goal' ? 'Open the goal' : 'Open the rule'}</AdsLink></Button>}{at && <Button size="sm" asChild><AdsLink href={at}>Open the campaign</AdsLink></Button>}{inGroup && <Button size="sm" asChild><AdsLink href={inGroup}>Open the ad group</AdsLink></Button>}</>}
      tabs={[{ id: 'why', label: 'The question' }, { id: 'numbers', label: 'All numbers' }, { id: 'before', label: 'Earlier' }]}
      footer={asked ? <><span className="ads-sub">{no}</span><span className="ads-grow" /><Button variant="primary" asChild><Link href={APPROVALS} target="_blank">Open Approvals</Link></Button></> : told ? <><span className={told.ok ? 'ads-sub' : 'ads-t-bad'}>{told.words}{told.note ? `. ${told.note}` : ''}</span><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></> : <>
        <Menu triggerProps={{ className: 'nds-btn', disabled: !!held }} label={<><VolumeX size={14} aria-hidden /> Quiet</>} items={quiet} />
        {onAlone && <Button onClick={onAlone}><Zap size={13} aria-hidden /> Always do this alone…</Button>}
        {more.length > 0 && <Menu triggerProps={{ className: 'nds-btn icon', 'aria-label': 'More' }} label={<Ellipsis size={14} aria-hidden />} items={more} />}
        <span className="ads-grow" />
        {quick && !no && <span className="ads-sub">A yes goes to {shopName(a)} at once: there is no Stop</span>}
        <Button heldReason={held} onClick={onNo}>No</Button>
        <Button variant="primary" heldReason={no ?? boxes.why ?? bad ?? heldYes} onClick={onYes}><Check size={14} aria-hidden /> {yesWord(a, own)}</Button></>}>
      {tab === 'why' && <div className="ads-col ads-gap">
        <div className="ads-t-big">
          {a.now && <><span><em>{BEFORE[a.does] ?? 'Now'}</em><b>{valueWords(a.now, a.currency, a.does === 'place')}</b></span><ArrowRight size={20} aria-hidden /></>}
          <span><em>{hiddenNext(a) ? 'New' : a.does === 'goal' ? 'New, about' : a.own ? 'New, you may change it' : 'New'}</em>
            {a.own && a.next && !told && Number.isFinite(start) ? <PercentStepper key={a.id} decimals={eur ? 2 : 0} value={Number.isFinite(value) ? value : start} min={eur ? 0.01 : 0} max={eur ? 100_000 : 900} step={!eur ? 5 : a.does === 'budget' ? 0.5 : 0.01} suffix={eur ? currencySymbol(a.currency ?? 'EUR') : '%'} onChange={(x) => onText(eur ? x.toFixed(2) : String(Math.round(x)))} aria-label="New value" /> : <b title={hiddenNext(a) ? NEEDS_MONEY : undefined}>{hiddenNext(a) ? '–' : a.next ? nextWords(a, own) : a.does === 'look' ? 'Nothing to send' : 'Set by the rule'}</b>}</span>
          {month && <span className="w"><em>{a.money!.way === 'move' ? 'This money moves with it' : a.money!.way === 'less' ? 'About, less a month' : 'More a month, at most'}</em><b>{month.sum}</b></span>}
        </div>
        {said?.fresh && <p className="ads-check warn" role="status"><CircleAlert size={15} aria-hidden /><span><b>It changed since you looked.</b> Nothing was sent. These are the new numbers: look, and say yes again.{own !== null && ` Your ${nextWords(a, own)} still stands in the field.`}</span></p>}
        <p className="ads-t-words">{[yesDoes(a, own), ...yesNotes(a)].join(' ')}</p>
        {bad && <p className="ads-check warn"><CircleAlert size={15} aria-hidden /><span><b>{bad}.</b> Nothing is sent, and the question stays here.</span></p>}
        {!no && !told && <p className="ads-sub">{a.atOnce || a.channel === 'ebay' ? <>After your yes it is sent at once. <Planned>20 seconds to stop it: </Planned></> : `After your yes it waits. ${stopSays()}`}</p>}
        {own !== null && !bad && <p className="ads-check warn"><CircleAlert size={15} aria-hidden /><span>You changed the number, so your number is sent. That is fine, but a changed yes does not count for Auto.</span></p>}
        {no && !asked && <Banner tone="info" title="There is no yes to this">{no}.</Banner>}
        {a.kind === 'block' && a.does === 'block' && <p className="ads-sub">The rule decides where it blocks. For another place: say no, and block it on <AdsLink className="ads-link" href="/marketing/ads/rules-automation/negative-targeting">Negative targeting</AdsLink>.</p>}
        {a.lands.length > 0 && <Table narrow label="Where it goes" columns={a.does === 'sweep' ? ['Search', 'What happens', 'Where'] : ['Where it goes', 'As', 'Start bid']} widths={['44%', '26%', '30%']} align={[undefined, undefined, a.does === 'sweep' ? undefined : 'right']}
          rows={a.lands.slice(0, 200).map((l, i) => { const block = /NEGATIVE/.test(l.match ?? ''), as = block ? 'Blocked' : 'New keyword'; return { id: String(i), cells: a.does === 'sweep' ? [<b key="b">{l.group ?? '–'}</b>, <Tag key="t" tone={block ? 'warning' : 'positive'}>{as}</Tag>, l.campaign ?? '–'] : [<span key="b" className="ads-two-line"><b>{l.campaign ?? 'Its campaign'}</b>{l.group && <em>{l.group}</em>}</span>, `${as}${l.match ? `, ${l.match.toLowerCase().replace(/^negative_/, '').replace(/_/g, ' ')}` : ''}`, l.bidCents != null ? money(l.bidCents, a.currency) : '–'] } })} />}
        <div className="ads-t-split wide">
          {a.channel === 'amazon' && a.campaign ? <DaysGraph campaign={a.campaign.id} height={196} /> : <span />}
          {proof.length > 0 && <Table narrow label="Why Nexus asks" columns={['Why Nexus asks', 'Is', 'The rule wants']} widths={['36%', '24%', '40%']} align={[undefined, undefined, undefined]} rows={proof.map((x, i) => ({ id: String(i), cells: [x.ok ? <span key="a" className="ads-check ok"><CheckCircle2 size={14} aria-hidden />{x.what}</span> : <span key="a">{x.what}</span>, <b key="b">{x.is}</b>, x.wants] }))} />}
        </div>
      </div>}
      {tab === 'numbers' && <div className="ads-col ads-gap">
        {n ? <KeyValue columns={3} items={([['Views', count(n.views)], ['Clicks', count(n.clicks)], ['Clicks per 100 views', n.views && n.clicks != null ? percent((n.clicks / n.views) * 100, 2) : '–'], ['Price of a click', n.clicks && n.spendCents != null ? money(Math.round(n.spendCents / n.clicks), a.currency) : '–'], ['Ads cost', money(n.spendCents, a.currency)], ['Sales', money(n.salesCents, a.currency)], ['Orders', count(n.orders)],
          ['Orders per 100 clicks', n.clicks && n.orders != null ? percent((n.orders / n.clicks) * 100, 1) : '–'], ['ACoS', acosOf(a) != null ? percent(acosOf(a), 0) : n.salesCents === 0 ? 'No sale' : '–'], ['Sales for 1 of ads', n.spendCents && n.salesCents != null ? (n.salesCents / n.spendCents).toFixed(1) : '–'], ...(a.goal ? [['ACoS goal', percent(a.goal.pct, 0)]] : []), ...(volume ? [[`Searches, week of ${volume.week}`, count(volume.n)]] : [])] as Array<[string, string]>).map(([label, value]) => ({ label, value }))} /> : <Banner tone="info" title="Nobody measured this one">This does not mean that it costs nothing.</Banner>}
        <KeyValue columns={3} items={[{ label: 'First asked', value: whenCap(a.askedAt) }, { label: 'Checked again', value: a.seenAt ? whenCap(a.seenAt) : 'Not known' }, { label: 'Days it looked at', value: a.over ?? (n ? String(n.days) : 'Not known') }, ...(a.product ? [{ label: 'Product', value: a.product.name }] : []), ...(a.portfolio ? [{ label: 'Portfolio', value: a.portfolio.name }] : []), ...(a.group ? [{ label: 'Ad group', value: a.group.name }] : [])]} />
        {n && <p className="ads-sub">Numbers of the last {n.days} days. The newest days still grow: sales come late.</p>}
      </div>}
      {tab === 'before' && <div className="ads-col ads-gap"><Timeline label="Earlier" steps={[
        ...(a.seenAt && a.seenAt !== a.askedAt ? [{ key: 's', label: 'Checked again: it is still true', tone: 'info' as const, when: whenCap(a.seenAt) }] : []),
        { key: 'a', label: `${shopName(a) === 'eBay' ? 'A rule of eBay' : a.from === 'idea' ? 'Nexus' : a.by.name || 'Nexus'} asks${a.now && a.next ? `: ${valueWords(a.now, a.currency, a.does === 'place')} → ${nextWords(a, null)}` : ''}`, tone: 'info', when: whenCap(a.askedAt), detail: plainWords(a.why, { currency: a.currency, shop: shopName(a) }) || undefined },
      ]} />{at && <p className="ads-sub">What was changed here before stands in the <AdsLink className="ads-link" href={`/marketing/ads/changelog?campaign=${encodeURIComponent(a.campaign!.id)}`}>Change log of this campaign</AdsLink>.</p>}</div>}
    </DetailModal></BoxesOf>
  )
}
