'use client'

/** "New campaign": one simple door, every maker behind the others, the drafts of the person, and ready starts. */
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, BadgePercent, Copy, Goal, Image as Picture, Layers, ListChecks, Megaphone, MonitorPlay, MousePointerClick, Package, Rocket, Sparkles, Trash2, WandSparkles, Zap } from 'lucide-react'
import type { AdsMaker, AdsStart } from '@nexus/shared/ads-makers'
import { Banner, Modal } from '@/design-system/components'
import { Button, Tag, ToolbarButton } from '@/design-system/primitives'
import { AdsLink, ChannelMark } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { DRAFTS, forgetDraft, keepDraft, useRead, type Drafts } from '../_makers/api'
import { agoWords } from '../_makers/draft'
import { StartedBefore } from '../_makers/LaunchWindow'
import { letGo, useLeftDrafts, type LeftDraft } from '../_makers/leftDrafts'
import { CREATE } from '../_makers/MakerShell'
import { channelOf, draftWords, makerHref, mostUsed, openStart, startName } from '../_makers/starts'
import { Finish } from './Finish'
import { useSets } from './sets'
import '../_makers/makers.css'

type Only = 'amazon' | 'ebay' | null
interface DoorInfo { maker: AdsMaker | 'ebay-offsite'; icon: ReactNode; title: string; says: string }
const MANY: DoorInfo[] = [{ maker: 'super-wizard', icon: <WandSparkles size={17} />, title: 'SP Super Wizard', says: '5, 11 or your own set, each with its words' }, { maker: 'guided', icon: <ListChecks size={17} />, title: 'Guided', says: '3 or 4 campaigns, step by step with your words' }, { maker: 'quick', icon: <Zap size={17} />, title: 'Quick', says: '4 campaigns, no words needed' }]
const ONE: DoorInfo[] = [{ maker: 'single', icon: <Megaphone size={17} />, title: 'Single campaign', says: 'Sponsored Products, every field in your hand' }, { maker: 'sponsored-brands', icon: <Picture size={17} />, title: 'Sponsored Brands', says: 'A banner with your logo, over the results' }, { maker: 'sponsored-display', icon: <MonitorPlay size={17} />, title: 'Sponsored Display', says: 'On product pages, or to people who looked' }]
const COPY: DoorInfo[] = [{ maker: 'replicate', icon: <Copy size={17} />, title: 'Copy what works', says: 'Take campaigns of one product to another product or market' }, { maker: 'ai-goal', icon: <Goal size={17} />, title: 'AI goal', says: 'You give the goal, Nexus plans and builds' }]
const EBAY: DoorInfo[] = [{ maker: 'ebay-general', icon: <BadgePercent size={17} />, title: 'General', says: 'Pay a part of the price, only when it sells' }, { maker: 'ebay-priority', icon: <MousePointerClick size={17} />, title: 'Priority, my keywords', says: 'Pay per click for the first place in search' }, { maker: 'ebay-smart', icon: <Sparkles size={17} />, title: 'Priority, eBay picks', says: 'Pay per click, eBay finds the searches' }, { maker: 'ebay-offsite', icon: <Layers size={17} />, title: 'Offsite', says: 'On Google and others. Made at eBay' }]
/** eBay sells no such campaigns there. */
const NO_PRIORITY = 'eBay has no Priority campaigns in Spain'
const READY: ReadonlyArray<{ name: string; says: string; path: string }> = [{ name: 'Protect the margin', says: 'eBay General by a rule, low rate', path: 'ebay-general?tpl=margin' }, { name: 'Clear the stock', says: 'eBay General, ends after 30 days', path: 'ebay-general?tpl=clear' }, { name: 'Push the best', says: 'eBay Priority: you pay per click', path: 'ebay-priority?tpl=hero' }, { name: 'Defend my place', says: 'eBay Priority: you pay per click', path: 'ebay-priority?tpl=defend' }]

export function NewCampaign({ market, starts, only, onStarts }: { market: string; starts: readonly AdsStart[] | null; only: Only; onStarts: () => void }) {
  const at = market ? `?market=${market}` : '', most = mostUsed(starts ?? []), eb = only === 'ebay', sets = useSets(market)
  const door = (d: DoorInfo) => {
    const no = market === 'ES' && (d.maker === 'ebay-priority' || d.maker === 'ebay-smart') ? NO_PRIORITY : null, body = <><span className="ic" aria-hidden>{d.icon}</span><span className="t"><b>{d.title}</b>{d.maker === most && <Tag tone="info">You use it most</Tag>}</span><span className="d">{no ?? d.says}</span></>
    return no ? <span key={d.maker} className="mk-door" aria-disabled="true">{body}</span> : <AdsLink key={d.maker} className="mk-door" href={d.maker === 'ebay-offsite' ? `${CREATE}/ebay-offsite${at}` : makerHref(CREATE, d.maker, at)}>{body}</AdsLink>
  }
  const group = (channel: string, title: string, doors: DoorInfo[]) => <div key={title}><h4><ChannelMark channel={channel} size={14} /> {title}</h4>{doors.map(door)}</div>
  const ready = [...(eb ? [] : (sets.items ?? []).slice(0, 4).map((s) => ({ key: s.id, name: s.name, says: `${s.sourceCampaignIds.length} campaigns, saved by you`, channel: 'amazon' as const, href: `${CREATE}/replicate?set=${encodeURIComponent(s.id)}&market=${market}` }))), ...(only === 'amazon' ? [] : READY.map((r) => ({ key: r.path, name: r.name, says: r.says, channel: 'ebay' as const, href: `${CREATE}/${r.path}${market ? `&market=${market}` : ''}` })))]
  return (
    <>
      <div className="mk-start">{eb ? <EbayHero at={at} /> : <SimpleHero at={at} both={only !== 'amazon'} />}<DraftsCard only={only} starts={starts} onStarts={onStarts} /></div>
      <section className="ads-card"><div className="hd"><div className="t"><h3>Expert: I set everything</h3><p>Every builder you know, all with the same steps, drafts and safe start.</p></div></div>
        <div className="mk-doors" data-one={eb || undefined}>
          {!eb && <>{group('amazon', 'Many campaigns at once', MANY)}{group('amazon', 'One campaign', ONE)}{group('amazon', 'Copy, or give a goal', COPY)}</>}
          {only !== 'amazon' && group('ebay', 'eBay', EBAY)}
        </div>
      </section>
      {(ready.length > 0 || (!eb && sets.state === 'notRead')) && <section className="ads-card"><div className="hd"><div className="t"><h3>Start from something good</h3><p>Name, rate, days and rules are filled in. You pick the products. You can change all of it before the start.</p></div></div>
        <div className="mk-tpls">{ready.map((r) => <AdsLink key={r.key} className="mk-tpl" href={r.href}><ChannelMark channel={r.channel} /><span className="ads-two-line"><b>{r.name}</b><em>{r.says}</em></span></AdsLink>)}</div>{!eb && sets.state === 'notRead' && <NotRead what="Your saved sets" onRetry={sets.again}>They are not lost.</NotRead>}</section>}
    </>
  )
}

const Steps = ({ list }: { list: readonly string[] }) => <ol>{list.map((s, i) => <li key={s}><span className="ads-step" aria-hidden>{i + 1}</span>{s}</li>)}</ol>
const Flow = ({ from, to }: { from: string; to: ReadonlyArray<[string, string, string]> }) => <div className="mk-flow" aria-hidden><span className="from"><span className="pic"><Package size={34} /></span>{from}</span>{to.map(([ch, a, b]) => <span className="to" key={a}><ChannelMark channel={ch} /><b>{a}</b><em>{b}</em></span>)}</div>
const SimpleHero = ({ at, both }: { at: string; both: boolean }) => (
  <section className="mk-hero" aria-label="Simple">
    <div className="txt"><Tag tone="info">Best for a new product</Tag><h2>Simple: products, budget, goal</h2><p className="ads-sub">Nexus builds the right campaigns on Amazon{both && ' and eBay'}, and looks after them.</p>
      <Steps list={['Pick the product', 'Say your goal and a budget a day', 'See what will be built', 'Start at a very low bid']} />
      <Button variant="primary" size="lg" asChild><AdsLink href={`${CREATE}/simple${at}`}>Start simple <ArrowRight size={15} aria-hidden /></AdsLink></Button></div>
    <Flow from="Your product" to={[['amazon', 'Find new searches', 'automatic'], ['amazon', 'Try words', 'in every order'], ['amazon', 'Best words', 'only what sold'], ['amazon', 'Pages of others', 'products like yours'], ...(both ? [['ebay', 'eBay General', 'pays per sale'] as [string, string, string]] : [])]} />
  </section>
)
const EbayHero = ({ at }: { at: string }) => (
  <section className="mk-hero" aria-label="Promote listings">
    <div className="txt"><Tag tone="info">Best way to start on eBay</Tag><h2>Promote your listings</h2><p className="ads-sub">You pay a part of the price, only when an ad sells. Nexus knows all your listings, also the aliases.</p>
      <Steps list={['Pick products', 'Pick their listings: all, or only the best one', 'Look at the rate. Nexus shows what a sale earns', 'Start']} />
      <Button variant="primary" size="lg" asChild><AdsLink href={`${CREATE}/ebay-general${at}`}>Promote listings <ArrowRight size={15} aria-hidden /></AdsLink></Button></div>
    <Flow from="One product" to={[['ebay', 'Main listing', 'its own rate'], ['ebay', 'Winter title', 'sells best'], ['ebay', 'Low price', 'its own rate'], ['ebay', 'New photos', 'left out']]} />
  </section>
)

function DraftsCard({ only, starts, onStarts }: { only: Only; starts: readonly AdsStart[] | null; onStarts: () => void }) {
  const read = useRead<Drafts>(DRAFTS), left = useLeftDrafts(), again = read.again, [gone, setGone] = useState<string[]>([]), [bad, setBad] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null), [all, setAll] = useState(false), [ask, setAsk] = useState<{ id: string; name: string; says: string } | null>(null)
  const list = (read.data?.items ?? []).filter((d) => !gone.includes(d.id) && (!only || channelOf(d.maker) === only || (d.maker === 'simple' && only === 'amazon'))), last = openStart(starts ?? [])
  useEffect(() => { if (left.kept) again() }, [left.kept]) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = async (id: string) => { setGone((g) => [...g, id]); setBad(null); try { await forgetDraft(id) } catch { setGone((g) => g.filter((x) => x !== id)); setBad('The draft could not be deleted. It is still there.') } }
  return (
    <section className="ads-card" aria-label="Drafts"><div className="hd"><div className="t"><h3>Go on where you stopped</h3><p>Saved while you worked.</p></div></div>
      {left.lost.map((l) => <NotKept key={l.key} of={l} onKept={again} />)}
      {read.state === 'notRead' ? <NotRead what="Your drafts" onRetry={read.again}>They are not lost.</NotRead> : (
        <div className={all ? 'mk-drafts' : undefined}>
          {read.state === 'reading' ? <p className="ads-sub">Reading your drafts…</p> : !list.length && <p className="ads-sub">No drafts. What you begin and do not finish stands here.</p>}
          {list.slice(0, all ? undefined : 5).map((d) => <div className="mk-draft" key={d.id}><ChannelMark channel={channelOf(d.maker)} /><span className="ads-two-line ads-wraps"><b>{d.title || 'No name yet'}</b><em>{draftWords(d, agoWords(d.savedAt))}</em></span><Button size="sm" asChild><AdsLink href={makerHref(CREATE, d.maker, `?draft=${d.id}`)} aria-label={`Go on with ${d.title || 'this draft'}`}>Go on</AdsLink></Button><ToolbarButton size="sm" icon={<Trash2 size={14} />} label={`Delete the draft ${d.title}`} onClick={() => setAsk({ id: d.id, name: d.title || 'No name yet', says: draftWords(d, agoWords(d.savedAt)) })} /></div>)}
        </div>)}
      {list.length > 5 && <span><Button size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show only the last 5' : `Show ${list.length - 5} older`}</Button></span>}
      {bad && <p className="ads-sub mk-over" role="alert">{bad}</p>}
      {last && (!only || last.start.channel === only) && <div className="mk-draft mk-last"><Rocket size={16} aria-hidden className="ads-muted" /><span className="ads-two-line ads-wraps"><b>{startName(last.start)}: {last.start.arrived} of {last.start.asked} arrived</b><em>{last.says}</em></span><Button size="sm" variant="tonal" onClick={() => setOpen(last.start.id)}>Look</Button></div>}
      {open && <StartedBefore id={open} onClose={() => setOpen(null)} onChanged={onStarts} finish={(d) => <Finish of={d} />} />}
      {ask && <Modal open onClose={() => setAsk(null)} size="sm" initialFocus="dialog" title={`Delete the draft “${ask.name}”?`} subtitle={`${ask.says}. What you wrote in it is gone then. Nothing at the shops changes.`} footer={<><Button onClick={() => setAsk(null)}>Keep it</Button><span className="ads-grow" /><Button variant="danger" onClick={() => { const { id } = ask; setAsk(null); void drop(id) }}>Delete the draft</Button></>} />}
    </section>
  )
}

/** The last save of this draft got no answer, and its page was left. What was typed is still in this tab. */
function NotKept({ of, onKept }: { of: LeftDraft; onKept: () => void }) {
  const [busy, setBusy] = useState(false), [no, setNo] = useState(false), name = of.draft.title ? `“${of.draft.title}”` : 'Your last draft'
  const save = async () => { setBusy(true); setNo(false); try { await keepDraft(of.draft); letGo(of.key); onKept() } catch { setNo(true); setBusy(false) } }
  return <Banner tone="warning" title={`${name}: the last changes are not saved`} onDismiss={() => letGo(of.key)} action={<Button size="sm" disabled={busy} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save them now'} all={['Saving…']} /></Button>}>{no ? 'No answer again. ' : ''}They are kept here until you close this page.</Banner>
}
