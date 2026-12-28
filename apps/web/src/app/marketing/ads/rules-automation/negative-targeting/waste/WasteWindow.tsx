'use client'

/** The window of one row of Wasting: the answer in one sentence, the sum behind it, what a yes does, and every check. */
import { keywordWords } from '../../_shared/aimWords'
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { Ban, Check, CirclePause, ShieldCheck, X } from 'lucide-react'
import { Banner, Card, KeyValue, RecordLayout, Sparkline, SummaryTable, type TimelineStep } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName } from '../../../_frame'
import { Wraps } from '../../../_parts/Wraps'
import { dayWords, relWords } from '../../bid/_shared/format'
import { Go, HowTag } from '../../_searches/parts'
import type { RowTab } from '../address'
import { Drop, Expected, Place, StateCell } from '../parts'
import { HistoryTab, News, thereOf, WhereTab } from '../tabs'
import { useDetail } from '../../_searches/useDetail'
import { freeHeldOf } from './FreeWindow'
import { said } from './history'
import { ACCOUNTS, askedSaid, asker, badBlock, cash, checksOf, clashSaid, expectOf, followSaid, holdOf, isBrainAsk, isOwn, isPage, kindOf, kindWord, lockOf, mayskip, nameOf, NO_FOREVER, onlyRead, ownerWord, plural, productWord, roundSales, safeBy, SKIPS, stateOf, stopHeld, termOf, together, verbWord, type Row } from './rows'
import type { WasteTasks } from './useWasteTasks'
import { readRow, readSteps } from './wasteApi'
import type { Opens } from './WasteList'
import { Swap } from '../../../_parts/Swap'

export interface WasteWindowProps {
  r: Row | null; loading: boolean; error?: string | null; onRetry: () => void; tab: RowTab; onTab: (t: RowTab) => void; nav?: DetailNav; all: Row[]
  ruleName: (id: string) => string | null; /** How many words are protected; null while nobody knows. */ safeWords: number | null; dataDay: string | null
  t: WasteTasks; opens: Opens; held: string | null; freeHeld: string | null; protectHeld: string | null; onSafe: () => void; onStopped: (id: string) => void
  onClose: () => void; returnFocusTo?: () => HTMLElement | null
}
const LIMITS = '/marketing/ads/settings?tab=limits'
const Say = ({ title, ...rest }: ComponentProps<typeof Banner>) => <Banner {...rest} title={<Wraps>{title}</Wraps>} />

export function WasteWindow(p: WasteWindowProps) {
  const { r, t, opens, held } = p, d = useDetail(r?.id ?? null, readRow, t.news), [going, setGoing] = useState<string | null>(null)
  useEffect(() => { if (!t.busy) setGoing(null) }, [t.busy])
  const asked = r?.w.waiting, steps = useDetail(asked && !asked.approvalId.startsWith('suggestion:') && ((asked.plan?.steps ?? 0) > 1 || (asked.changes ?? 1) > 1) ? asked.approvalId : null, readSteps)
  const ask = useMemo((): TimelineStep[] => (r?.w.waiting ? [{ key: 'ask', at: r.w.waiting.at, tone: 'warning', label: `${asker(r.w)} ${asker(r.w) === 'You' ? 'asked' : 'asked you'} to ${isOwn(r.w) ? 'pause' : 'block'} it`, detail: r.w.waiting.expiresAt ? `It waits for your yes. It ends ${relWords(r.w.waiting.expiresAt)}` : 'It waits for your yes. It goes away when the rule does not find it for 3 days' }] : []), [r])
  if (!r) return <DetailModal open fixedHeight onClose={p.onClose} title="Search or keyword" loading={p.loading} error={p.loading ? undefined : p.error ?? 'It is not in this list: your filters leave it out, or it is gone.'} onRetry={p.onRetry} returnFocusTo={p.returnFocusTo} />
  const { w, group } = r, own = isOwn(w), act = t.acts[r.id] ?? null, lock = lockOf(r, held), mine = together([r], p.all), changes = w.waiting?.changes ?? w.waiting?.plan?.steps ?? 1, bad = badBlock(w), verb = `${verbWord(w)} it`, hold = group === 'held' ? holdOf(w.verb.held) : null, then = group === 'protected' ? freeHeldOf(r) : null
  const skip = mayskip(r) && group !== 'protected' && <Drop label="Skip" name="Skip this one for" held={lock} items={[...SKIPS.map((s) => ({ id: String(s.days), label: s.label, onSelect: () => void t.skip([r], s.days) })), { id: 'x', label: 'For good', disabled: true, description: NO_FOREVER }]} />
  const another = <Button heldReason={lock ?? stopHeld(r)} onClick={() => opens.stop([r])}><Swap now={own ? 'Pause until…' : 'Block another way…'} all={['Pause until…', 'Block another way…']} /></Button>
  const foot = act ? <><span className="ads-grow" /><Button variant="primary" onClick={p.onClose}>Done</Button></> : <>
    {skip}<Button size="sm" heldReason={group === 'protected' ? null : p.protectHeld} onClick={() => (group === 'protected' ? p.onSafe() : opens.protect([termOf(w)]))}><ShieldCheck size={13} aria-hidden /> {group === 'protected' ? 'Protected words' : 'Protect it…'}</Button><span className="ads-grow" />
    {group === 'read' ? <Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Open {marketName(w.market)}…</AdsLink></Button>
      : group === 'skipped' ? <Button variant="primary" heldReason={lock} onClick={() => void t.unskip([r])}>Bring back</Button>
        : group === 'held' ? <><Button heldReason={hold!.why}>{verb}</Button>{hold!.fix && <Button variant="primary" heldReason={hold!.fix.kind === 'skip7' ? lock : null} onClick={() => opens.mend(r)}>{hold!.fix.label}</Button>}</>
          : group === 'protected' ? <><Button heldReason={held ?? p.freeHeld ?? then} onClick={() => opens.free([r])}>Take protection away and {own ? 'pause' : 'block'}…</Button><Button variant="primary" heldReason={lock} onClick={() => void t.skip([r], 30, true)}>Keep it safe, 30 days</Button></>
            : group === 'on' ? <><Button heldReason={lock} onClick={() => void t.send('loose', [r], [{ id: r.id, items: [{ rowId: r.id, action: 'RELEASE' }] }], { always: true })}>Leave it on</Button><Button variant="primary" heldReason={lock} onClick={() => void t.stopRows([r], true)}><CirclePause size={14} aria-hidden /> Pause again</Button></>
              : group === 'clash' ? <>{own && w.state === 'RUNNING' && <Button heldReason={lock} onClick={() => opens.stop([r])}>Pause the keyword</Button>}<Button variant="primary" heldReason={lock ?? (bad ? bad.held : 'The block has no name here')} onClick={() => void t.unblockFor(r)}>Take the block away</Button></>
                : group === 'waiting' ? <>{w.state === 'RUNNING' && another}<Button heldReason={lock} onClick={() => void t.decide(mine, false)}><X size={14} aria-hidden /> No</Button><Button variant="primary" heldReason={lock} onClick={() => void t.decide(mine, true)}><Check size={14} aria-hidden /> {changes > 1 ? `Yes to all ${changes}` : w.waiting?.action === 'REMOVE_NEGATIVE' ? 'Yes, open it' : `Yes, ${verb.toLowerCase()}`}</Button></>
                  : group === 'wasting' ? <>{another}<Button variant="primary" heldReason={lock} onClick={() => void t.stopRows([r])}>{own ? <CirclePause size={14} aria-hidden /> : <Ban size={14} aria-hidden />} {verb}</Button></>
                    : <>{w.state === 'RUNNING' && <Button heldReason={lock ?? stopHeld(r)} onClick={() => opens.stop([r])}>{verbWord(w)}…</Button>}<Button variant="primary" onClick={p.onClose}>Close</Button></>}</>
  const view: View = { ...p, r, places: d.a?.runsIn.filter((x) => x.rowId !== r.id && x.state === 'RUNNING') ?? null, steps: steps.a?.steps.map((s) => said(s.words).replace(/^./, (x) => x.toUpperCase())) ?? null }
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={<Wraps>{nameOf(w)}</Wraps>} subtitle={<Wraps>{`${kindWord(w)} in ${w.campaign.name}`}</Wraps>} nav={p.nav} activeTab={p.tab} onTabChange={(x) => p.onTab(x as RowTab)}
      meta={/* The state stands last: a press changes its words, and nothing beside it moves. */<><Tag className="ads-wraps">{productWord(w)}</Tag><Tag>Amazon {marketName(w.market)}</Tag><StateCell s={stateOf(r)} act={act} /></>}
      tabs={[{ id: 'overview', label: 'Overview' }, { id: 'where', label: 'Where it runs', count: d.a?.runsIn.length || undefined }, { id: 'history', label: 'History' }]} footer={foot}>
      {p.tab === 'overview' && <div className="ads-col ads-gap"><News t={t} /><RecordLayout main={<Overview {...view} />} aside={<About {...view} />} asideLabel="About it" /></div>}
      {p.tab === 'where' && <WhereTab id={r.id} w={w} detail={d.a} error={d.error} again={d.again} t={t} held={lock} row={r} days={w.test.windowDays} one="this one" title={w.test.met ? 'It costs money here' : 'It runs here'} there={(x) => thereOf(w, x)} onOpen={(id) => (id.startsWith('neg:') ? p.onStopped(id) : opens.row(id, 'overview'))} />}
      {p.tab === 'history' && <HistoryTab items={d.a?.history ?? null} error={d.error} again={d.again} extra={ask} held={lock} t={t} busy={going} onBack={(it) => { setGoing(it.changeId ?? it.changeSetId ?? it.at); void t.backLine(r, it) }} />}
    </DetailModal>
  )
}
interface View extends WasteWindowProps { r: Row; /** Other places where it runs. */ places: Array<NonNullable<ReturnType<typeof readRow> extends Promise<infer A> ? A : never>['runsIn'][number]> | null; /** Every change of its question, in words. */ steps: string[] | null }

function Answer({ r, ruleName, opens }: View) {
  const { w, group } = r, own = isOwn(w), e = expectOf(w), spent = cash(w, w.d?.spendCents), days = w.test.windowDays, shield = <ShieldCheck size={18} aria-hidden />, note = stateOf(r).why, f = followSaid(w), n = w.waiting?.changes ?? w.waiting?.plan?.steps ?? 1
  const should = e.sales === null ? null : roundSales(e.sales) === 1 ? 'once' : `${roundSales(e.sales)} times`, product = w.productCount > 1 ? 'it' : w.product?.name ?? 'it'
  const rule = w.waiting && !isBrainAsk(w) && /^suggestion:/.test(w.waiting.approvalId) ? w.waiting.by : null, askName = rule ? `“${ruleName(rule.id) ?? rule.name}”` : asker(w)
  const late = w.followUp && f && <Say tone={f.bad ? 'warning' : 'info'} title={f.bad ? 'The protection is gone, but it was not stopped' : 'Its protection goes away first'}>{f.bad ? `${f.words}. ` : 'Then Nexus stops it. You do not have to stay here. '}{f.bad && 'Look at the reason, then stop it here by hand.'}</Say>
  const main = ((): ReactNode => {
    if (group === 'read') return <Say tone="info" title={`${onlyRead(w)}, so it cannot ${own ? 'pause' : 'block'} this`}>It cost {spent} in {days} days and sold {w.d?.orders ? plural(w.d.orders, 'time') : 'nothing'}. Open the market in Ads settings, or {own ? 'pause' : 'block'} it by hand in Amazon Ads.</Say>
    if (group === 'protected') return <Say tone="info" icon={shield} title="Protected: Nexus never blocks or pauses this">{safeBy(w)}. It cost {spent} and sold nothing. To stop it, the protection must go first.</Say>
    if (group === 'on') return <Say tone="danger" title="Somebody switched it on again, outside Nexus">You wanted it paused. It cost {spent} in {days} days{w.d?.orders ? ` and sold ${plural(w.d.orders, 'time')}` : ' and sold nothing'}. “Pause again” stops it and keeps it stopped.</Say>
    if (group === 'clash') return own ? <Say tone="warning" title={`A block stops your own keyword “${w.text}”`}>{w.clash?.negative ? `“${w.clash.negative.text}” is blocked ${w.clash.negative.level === 'CAMPAIGN' ? 'in the whole campaign' : 'in this ad group'}. ` : ''}So you pay a bid for a keyword that can hardly show. Take the block away, or pause the keyword.</Say> : <Say tone="warning" title={`${clashSaid(w)}`}>{w.clash?.negative ? `“${w.clash.negative.text}” is blocked ${w.clash.negative.match === 'PHRASE' ? 'with every search that has these words in it' : 'word for word'}. ` : ''}Take the block away, or block only the bad searches, word for word.</Say>
    if (group === 'held') return <Say tone="warning" icon={shield} title={`It wastes money, but Nexus may not stop it: ${holdOf(w.verb.held)!.word.toLowerCase()}`}>{note}.</Say>
    if (group === 'runs') return <Say tone="info" title={w.d?.orders ? `It sells: ${plural(w.d.orders, 'order')} in ${days} days` : stateOf(r).word === 'Not enough yet' ? 'It is not waste now' : stateOf(r).word}>{note ? `${note}. ` : ''}Nothing to do.</Say>
    return <Say tone={group === 'skipped' ? 'info' : 'danger'} icon={<Ban size={18} aria-hidden />} title={w.askOnly ? `${askName} asks you to ${w.waiting?.action === 'REMOVE_NEGATIVE' ? 'take a block away' : own ? 'pause it' : 'block it'}` : `It cost ${spent} in ${days} days and sold ${w.d?.orders ? plural(w.d.orders, 'time') : 'nothing'}`}>
      {should && !w.d?.orders && <>For that money {product} should have sold <b>{should}</b>. </>}
      {group === 'waiting' ? <>{rule ? <Button variant="link" size="xs" inline wrap onClick={() => opens.rule(rule.id)}>{askName}</Button> : askName} {askName === 'You' ? 'ask' : 'asks'} you to {w.waiting?.action === 'REMOVE_NEGATIVE' ? 'take a block away' : own ? 'pause it' : 'block it'}. {askedSaid(w)}.{n > 1 ? ` Your answer decides ${n} changes.` : ''}</> : group === 'skipped' ? `${stateOf(r).word}.` : 'Nobody asked you about it yet.'}</Say>
  })()
  return <>{late}{main}</>
}

function Overview(p: View) {
  const { r, opens } = p, { w, group } = r, own = isOwn(w), e = expectOf(w), a = w.waiting, whole = (a?.level ?? (w.verb.where === 'campaign' && !own ? 'CAMPAIGN' : null)) === 'CAMPAIGN', act = a?.action ?? w.verb.action, checks = w.askOnly || w.test.judged === false ? null : checksOf(w), days = w.test.windowDays, by = w.test.by
  const after = act === 'REMOVE_NEGATIVE' ? 'The block goes away' : act === 'PAUSE' ? (a?.keepPaused === false ? 'Paused' : 'Paused, stays paused') : `Blocked, ${act === 'NEGATE_PHRASE' ? 'every search with these words' : act === 'NEGATE_ASIN' ? 'product' : 'exact'}${whole ? ', whole campaign' : ''}`
  return (
    <div className="ads-col ads-gap">
      <Answer {...p} />
      {e.sales !== null && e.perSaleCents !== null && typeof w.d?.spendCents === 'number' && <div className="ads-n-sum"><div><span>It cost</span><b>{cash(w, w.d.spendCents)}</b><em>{plural(w.d.clicks, 'click')}{w.d.cpcCents != null && `, ${cash(w, w.d.cpcCents)} each`}</em></div><i aria-hidden>÷</i><div><span>One sale may cost</span><b>{cash(w, e.perSaleCents)}</b><em>your target</em></div><i aria-hidden>=</i><div><span>Enough for</span><b>{e.sales.toFixed(1)} sales</b><em><Expected w={w} /></em></div></div>}
      {w.clash?.negative && <Card header="Blocked by" headingLevel={3}><SummaryTable label="Blocked by" density="roomy" stackOnPhone columns={['The block', 'It stops', 'Where', 'Added by', '']} widths={['20%', '22%', '26%', '16%', '16%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={[{ id: 'b', cells: [<b key="t" className="ads-h-wrap">“{w.clash.negative.text}”</b>, w.clash.negative.match === 'PHRASE' ? 'Every search with it' : 'Only this search', <Place key="w" campaign={w.clash.negative.campaign} adGroup={w.clash.negative.adGroup} whole={w.clash.negative.level === 'CAMPAIGN'} />, ownerWord(w.clash.negative.owner), <Button key="o" size="sm" onClick={() => p.onStopped(w.clash!.negative!.rowId)}>Open</Button>] }]} /></Card>}
      {p.steps && p.steps.length > 1 && <Card header={`One yes decides ${p.steps.length} changes`} description="They belong together: they were sent as one request" headingLevel={3}><ul className="ads-n-steps">{p.steps.map((x, i) => <li key={i}><Check size={14} aria-hidden /><span>{x}</span></li>)}</ul></Card>}
      {['waiting', 'wasting', 'protected', 'skipped', 'on'].includes(group) && <Card header={group === 'waiting' ? 'What Yes does' : `What “${group === 'on' ? 'Pause again' : own ? 'Pause it' : 'Block it'}” does`} headingLevel={3}>
        <SummaryTable label="What it does" density="roomy" stackOnPhone columns={['Where', 'Now', 'After']} widths={['42%', '22%', '36%']} align={[undefined, undefined, 'left']} rows={[{ id: 'this', cells: [<Place key="p" campaign={w.campaign} adGroup={w.adGroup} whole={whole} />, act === 'REMOVE_NEGATIVE' ? 'Blocked' : 'Your ad shows', <span key="a" className="ads-n-after">{act === 'PAUSE' ? <CirclePause size={14} aria-hidden /> : <Ban size={14} aria-hidden />}<b>{after}</b></span>] },
          ...(group === 'waiting' || own ? [] : (p.places ?? []).slice(0, 6)).map((x, i) => { const row = thereOf(w, x), done = row ? p.t.acts[row.id] : null; return { id: `${i}`, cells: [<Place key="p" campaign={x.campaign} adGroup={x.adGroup} />, 'Your ad shows', <span key="a" className="ads-row">Goes on {done ? <span className="ads-sub">{done.words}</span> : row && <Button size="xs" heldReason={lockOf(r, p.held) ?? (x.held ? holdOf(x.held)!.why : null)} onClick={() => void p.t.stopRows([row])}>Block here too</Button>}</span>] } })]} />
        <p className="ads-sub ads-n-under">{own ? 'No rule, plan or Brain can switch it on again. Only you can. ' : act === 'NEGATE_PHRASE' ? 'Every search with these words stops, also a new one. ' : isPage(w) ? 'Your ad does not show on this product page any more. ' : 'Only this search, word for word. Other searches with these words still show your ad. '}{whole && !own ? 'One block in the whole campaign stops it in all its ad groups. ' : ''}{act === 'REMOVE_NEGATIVE' ? 'Amazon deletes a block for good.' : 'You can take it back at any time.'}</p></Card>}
      {checks && <Card header={w.test.met ? 'Why this is waste' : 'Is it waste?'} description={group === 'protected' ? 'Without the protection it would be waste: every check is true.' : 'It is waste when every check is true.'} headingLevel={3}>
        <SummaryTable label="Checks" density="roomy" stackOnPhone columns={['Check', own ? 'This keyword' : isPage(w) ? 'This page' : 'This search', 'Limit', 'Result']} widths={['30%', '22%', '30%', '18%']} align={[undefined, undefined, undefined, 'left']} rows={checks.map((c) => ({ id: c.what, cells: [c.what, <b key="v" className="ads-num">{c.has}</b>, c.under ? <span key="m" className="ads-two-line ads-h-long"><span>{c.must}</span><em>{c.under}</em></span> : c.must, <Tag key="r" tone={c.met ? 'danger' : 'neutral'}>{c.met ? 'True' : 'Not true'}</Tag>] }))} />
        <p className="ads-h-source">These limits come from {!by ? <>the test of Nexus. You can set your own in <AdsLink className="ads-link" href={LIMITS}>Ads settings</AdsLink></> : by.id === 'strategy' ? <AdsLink className="ads-link" href={LIMITS}>your Ads settings</AdsLink> : <>the rule <Button variant="link" size="xs" inline wrap onClick={() => opens.rule(by.id)}>{p.ruleName(by.id) ?? by.name}</Button></>}.</p>
        <p className="ads-sub">{w.stockOutDays > 0 && <><b>{plural(w.stockOutDays, 'day')} without stock {w.stockOutDays === 1 ? 'is' : 'are'} left out.</b> </>}Sales count until today. Clicks and money count until {w.test.settledThrough ? dayWords(w.test.settledThrough) : '3 days ago'}, because late sales can still come. {days} days.</p></Card>}
    </div>
  )
}

function About(p: View) {
  const { r, opens } = p, { w, group } = r, own = isOwn(w), o = w.owner, terms = w.protection?.terms ?? [], weeks = w.spark ?? []
  const see = (words: string) => <Button variant="link" size="xs" inline wrap onClick={p.onSafe}>{words}</Button>
  return (
    <div className="ads-col ads-gap">
      <Card header={own ? 'About this keyword' : isPage(w) ? 'About this page' : 'About this search'} headingLevel={3}><KeyValue dense labelCase="sentence" items={[
        { label: 'Kind', value: <span className="ads-row tight">{kindWord(w)}{own && <HowTag role={w.match} />}</span>, hint: { search: 'What a buyer typed', keyword: 'What you bid on', target: 'What you bid on', page: 'Your ad was shown there' }[kindOf(w)] },
        { label: 'Product', value: w.product && w.productCount <= 1 ? <Go href={w.product.href}>{w.product.name}</Go> : productWord(w) },
        { label: 'Where', value: <span className="ads-h-wrap">{w.portfolio && <><Go href={w.portfolio.href}>{w.portfolio.name}</Go> › </>}<Go href={w.campaign.href}>{w.campaign.name}</Go> › <Go href={w.adGroup.href}>{w.adGroup.name}</Go></span>, hint: `${w.portfolio ? 'portfolio › ' : ''}campaign › ad group` },
        { label: 'Shop', value: <span className="ads-row tight"><ChannelMark channel="amazon" size={15} />Amazon {marketName(w.market)}</span> },
        ...(w.via ? [{ label: 'Shown through', value: <Go href={w.via.href}>{keywordWords(w.via.name)}</Go>, hint: 'it brought your ad to this buyer' }] : []),
        { label: 'Who looks after it', value: o.kind === 'RULE' && o.id ? <Button variant="link" size="xs" inline wrap onClick={() => opens.rule(o.id!)}>{p.ruleName(o.id) ?? ownerWord(o)}</Button> : ownerWord(o) },
        ...(w.stillServesIn ? [{ label: 'Also costs money in', value: plural(w.stillServesIn, 'other ad group'), hint: 'see “Where it runs”' }] : []),
      ]} /></Card>
      <Card header="Spent a week" description={weeks.length ? `The last ${weeks.length} weeks` : undefined} headingLevel={3}>{!w.spark ? <p className="ads-sub">{w.d && w.d.spendCents === undefined ? 'Hidden: money is not shown to you.' : 'No numbers yet.'}</p>
        : <div className="ads-h-spark"><Sparkline values={weeks} label="Spent a week" shape="line" domain={[0, null]} format={(v) => cash(w, v)} fluid height={46} /><KeyValue dense labelCase="sentence" columns={2} phoneColumns={2} items={[{ label: 'Last week', value: cash(w, weeks.at(-1)) }, { label: '90 days', value: cash(w, w.d90 ? w.d90.spendCents : null) }]} /></div>}</Card>
      <Card header="What protects it" headingLevel={3}><p className="ads-sub">{terms.length ? <>{terms.map((x) => `“${x.term}”${x.campaign ? ` in ${x.campaign.name}` : x.market ? ` in ${marketName(x.market)}` : ''}${x.reason ? ` (${x.reason})` : ''}`).join(', ')} {terms.length === 1 ? 'protects' : 'protect'} it: no rule, no Brain and no Claude may stop it.{w.protection?.then ? ` Without that it stays too: ${holdOf(w.protection.then)!.why.replace(/^./, (x) => x.toLowerCase())}.` : ''} {see('Change protected words')}</>
        : group === 'held' ? <>{holdOf(w.verb.held)!.why}. This is one of the cases that Nexus never stops, also not by your hand here. {see('See protected words')}</> : <>Nothing.{p.safeWords !== null && ` None of your ${plural(p.safeWords, 'protected word')} is in it.`} {see('See them')}</>}</p></Card>
    </div>
  )
}
