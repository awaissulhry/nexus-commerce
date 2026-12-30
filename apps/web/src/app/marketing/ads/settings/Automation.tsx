'use client'

/** Ads settings › Automation: how far each kind of change goes alone today, taking a bad change back, the test before Auto, what a stop stops. The switches of every day are in the Control room. */
import { useRef, useState } from 'react'
import { ArrowRight, Ban, Bot, FlaskConical, HandCoins, Info, LayoutGrid, MessageSquareText, Percent, Sprout, Target, WandSparkles } from 'lucide-react'
import type { AdsTodayChange, AdsTodayHelp, AdsTodayJudge, AdsTodayKind, AdsTodayKinds, AdsTodayLog, AdsTodayStep } from '@nexus/shared/ads-today'
import { FEATURES } from '@nexus/shared/permissions'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Disclosure, KeyValue } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../_frame'
import { useFrameFacts } from '../_frame/FrameFacts'
import { stateWords } from '../_frame/frameFacts'
import { GOES_ON, STOPS_NOW } from '../_frame/stopAll'
import { IconTile, SetRow } from '../_insight/parts'
import { adsMarketName } from '@nexus/shared/ads-places'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { waitWords } from '../_parts/stopTime'
import { Table } from '../_parts/Table'
import { ebayMarket } from '../_shared/ebayMarket'
import { heldOf, heldShort, type MonthOf } from '../_shared/ebayMonth'
import { serverWords } from '../_shared/serverWords'
import { changeWords, helpWords, titleOf, underOf } from '../_today/change'
import { ChangeWindow } from '../_today/ChangeWindow'
import { Planned } from '../_parts/Planned'
import { StepIs, StepPick } from '../_today/Step'
import { count, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { serverFacts, type EngineLimit, type Guardrails } from '../rules-automation/control-room/limitsWords'
import { KIND_LABEL } from '../suggestions/ask'
import { closedOf, stepsWords } from '../suggestions/Steps'
import { TaxSwitchCard } from './TaxSwitch'
import { Swap } from '../_parts/Swap'

const KINDS: ReadonlyArray<{ kind: AdsTodayKind; says: string; icon: typeof Target; hard?: string }> = [
  { kind: 'bid', says: 'Up and down, inside your bid limits. The hourly plans too', icon: Target }, { kind: 'budget', says: 'A day may move −30% to +50%', icon: HandCoins }, { kind: 'place', says: 'Top of search, product pages', icon: LayoutGrid },
  { kind: 'new', says: 'From searches that sold', icon: Sprout }, { kind: 'block', says: 'Searches that cost and do not sell', icon: Ban }, { kind: 'ai', says: 'Bids and budgets of the campaigns of a goal', icon: Bot }, { kind: 'other', says: 'Rates on eBay, and what fits nowhere else', icon: Percent },
]
const PUT_BACK: Readonly<Record<AdsTodayStep, string>> = {
  OFF: 'Off: nobody asks if a change helped.', WATCH: 'Watch: Nexus only writes down what it would take back. You press the button.', ASK: 'Ask me: each one waits for your yes.', AUTO: 'Auto: Nexus puts a value back by itself. Ask me or Off stops that at once.',
}

export function Automation() {
  const facts = useFrameFacts(), kinds = useRead<AdsTodayKinds>('/advertising/today/kinds'), may = usePermission(FEATURES.adsAutomationManage), held = may ? null : 'Needs the permission to change the automation', ebay = useRead<{ state: { globalMode: string; halted: boolean }; ceilings?: MonthOf[] }>('/ebay-ads/automation/state'), shop = ebay.data?.state, waits = heldShort(heldOf(ebay.data?.ceilings).map((c) => adsMarketName(ebayMarket(c.marketplace)))), amazon = stateWords(facts.state), mode: Readonly<Record<string, string>> = { OFF: 'Off', SUGGEST: 'Ask me', PROPOSE: 'Ask me', AUTO: 'Auto' }
  return (
    <>
      <Card title="Today" sub="The switches of every day, and “Stop everything”, are in the Control room." right={<Button asChild><AdsLink href="/marketing/ads/rules-automation/control-room">Open the control room <ArrowRight size={13} aria-hidden /></AdsLink></Button>}>
        <div className="ads-row"><IconTile tone={facts.state?.halted ? 'danger' : 'success'}><WandSparkles size={16} /></IconTile><span className="ads-row tight">Amazon <Tag tone={!amazon ? 'neutral' : amazon.tone === 'bad' ? 'danger' : amazon.tone === 'good' ? 'positive' : 'neutral'}>{!amazon ? 'Not read' : amazon.stopped ? 'Stopped' : mode[facts.state!.autonomy] ?? amazon.head}</Tag></span><span className="ads-row tight">eBay <Tag tone={!shop ? 'neutral' : shop.halted ? 'danger' : shop.globalMode === 'OFF' ? 'neutral' : 'positive'}>{!shop ? (ebay.error ? (may ? 'Not read' : 'Hidden from you') : 'Reading…') : shop.halted ? 'Stopped' : mode[shop.globalMode] ?? shop.globalMode}</Tag>{shop && !shop.halted && waits && <Tag tone="warning" title="By the month limit. The other markets go on">{waits}</Tag>}</span><Button size="sm" variant="link" asChild><AdsLink href="/marketing/ads/rules-automation/control-room?open=claude"><MessageSquareText size={14} aria-hidden /> What Claude may do</AdsLink></Button></div>
      </Card>
      <Card title="How far each kind goes alone" sub={<>The strongest step of its rules, as it is now. Each rule has its own step and its own limits. <Planned>One highest step for a whole kind: </Planned></>} right={<Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions">Change it in Suggestions</AdsLink></Button>}>
        {kinds.error && !kinds.data ? <NotRead what="The steps of your rules" onRetry={() => kinds.again()}>This does not mean that nothing runs. {kinds.error}</NotRead> : !kinds.data ? <Skeleton height={300} />
          : <div className="ads-i-kinds">{KINDS.map(({ kind, says, icon: I }) => { const k = kinds.data!.kinds.find((x) => x.kind === kind), shut = k ? closedOf(k) : null; return <SetRow key={kind} icon={<I size={16} />} tone={k?.step === 'AUTO' ? 'info' : 'neutral'} title={KIND_LABEL[kind]} sub={!k ? `${says}. No rule yet` : <>{says}. {stepsWords(k)}{k.alone7d ? `, ${count(k.alone7d)} done alone in 7 days` : ''}{shut ? <>. Auto is closed: {shut.why}</> : ''}</>}>{k ? <StepIs step={k.step} /> : <Tag>No rule</Tag>}</SetRow> })}</div>}
        {!!kinds.data?.unread.length && <NotRead what={kinds.data.unread.join(', ')} onRetry={() => kinds.again()} />}
      </Card>
      <TaxSwitchCard />
      <div className="ads-i-split">
        <TakeBackCard held={held} />
        <Card title="Before Auto opens" sub="Each new rule must show first that it is right. This is fixed for your safety." right={<IconTile tone="info"><FlaskConical size={16} aria-hidden /></IconTile>}>
          <div><SetRow title="Asked or watched for"><b>14 days</b></SetRow><SetRow title="Looked at least"><b>10 times</b></SetRow><SetRow title="Found something at least"><b>once</b></SetRow><SetRow title="Protected words are written" sub="For blocked searches"><Button size="sm" asChild><AdsLink href="/marketing/ads/settings?tab=limits">Look at them</AdsLink></Button></SetRow></div>
          <p className="ads-i-note"><Info size={13} aria-hidden /><span>A rule that is not there yet says on its own row what it still needs. A goal of the AI stays on Ask me until its test is built.</span></p>
        </Card>
      </div>
      <div className="ads-i-split">
        <Card title="What “Stop all” stops" sub="The button is at the top of every page."><div>{STOPS_NOW.map(([a, b]) => <SetRow key={a} title={a} sub={b}><Tag tone="info">Stops</Tag></SetRow>)}{GOES_ON.map(([a, b]) => <SetRow key={a} title={a} sub={b}><Tag>Goes on</Tag></SetRow>)}</div></Card>
        <div className="ads-col ads-gap">
          <Card title="Time to stop, time to take back" sub="The same everywhere in Nexus Advertising. This is fixed for your safety."><div>
            <SetRow title="What Nexus does alone" sub="Bids wait before they leave. Budgets of a plan and places may go at once"><b>5 minutes</b></SetRow><SetRow title="Your yes, and what you change by hand"><b>{waitWords()}</b></SetRow><SetRow title="A stop, and bids that go very low" sub="Never waits"><b>at once</b></SetRow>
            <SetRow title="Take back: bids, and a whole look" sub="Changes that went out together go back together"><b>24 hours</b></SetRow><SetRow title="Take back: one budget, one place"><b>7 days</b></SetRow></div></Card>
          <ServerCard />
        </div>
      </div>
    </>
  )
}

function TakeBackCard({ held }: { held: string | null }) {
  const read = useRead<AdsTodayJudge>('/advertising/today/judge'), worse = useRead<AdsTodayLog>(`/advertising/today/log?help=worse&per=10&from=${new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)}`), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), [open, setOpen] = useState<AdsTodayChange | null>(null), [said, setSaid] = useState<string | null>(null), j = read.data, lines = worse.data?.items.slice(0, 3) ?? [], order = useRef<string[]>([]); order.current = lines.map((l) => l.id)
  const set = async (s: AdsTodayStep) => { setBusy(true); setNo(null); try { const { status, body } = await post({ method: 'POST', path: '/api/advertising/automation/engine-switch/auto-undo', body: { mode: { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }[s], confirm: true } }); if (status < 300) read.again(); else setNo(serverWords((body as { error?: string; message?: string }).message ?? (body as { error?: string }).error, { status })) } catch { setNo('No answer from Nexus. Nothing changed.') } finally { setBusy(false) } }
  const seg = (id: AdsTodayHelp, label: string, tone: 'good' | 'neutral' | 'bad' | 'warn') => ({ id, label, value: j?.counts[id] ?? null, tone })
  return (
    <Card title="Take back what made it worse" sub="A week after a change that Nexus made alone it asks: did it help?" right={j ? <StepPick value={j.step} onChange={(s) => void set(s)} busy={busy} name="Take back what made it worse" width={150} held={{ AUTO: 'Putting back alone needs its own yes. It is not open yet', ...(held ? { OFF: held, WATCH: held, ASK: held } : {}) }} /> : <Skeleton width={150} height={32} />}>
      {no && <Banner tone="danger" title="Not changed" onDismiss={() => setNo(null)}>{no}</Banner>}
      {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
      {read.error && !j ? <NotRead what="What the judge found" onRetry={() => read.again()}>{read.error}</NotRead> : <StageBar label="Changes judged" title={`Judged in ${j?.days ?? 30} days`} status={j ? 'ready' : 'loading'} percent={false} noun="changes" segments={[seg('better', 'Better', 'good'), seg('same', 'The same', 'neutral'), seg('worse', 'Worse', 'bad'), seg('few', 'Too few clicks to say', 'warn')]} />}
      {worse.error && !worse.data ? <NotRead what="What got worse" onRetry={() => worse.again()} /> : lines.length > 0 && <Table narrow label="Made it worse" columns={['Made it worse', 'Change', 'What happened', '']} widths={['36%', '20%', '26%', '18%']} align={[undefined, undefined, undefined, 'right']} rows={lines.map((c) => ({ id: c.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{titleOf(c)}</b><em>{underOf(c)}, {whenCap(c.at)}</em></span>, changeWords(c), (c.help && helpWords(c.help)) ?? 'Not known', <Button key="b" size="sm" onClick={() => setOpen(c)}><Swap now={c.back.can === 'back' ? 'Take back…' : 'Look…'} all={['Take back…', 'Look…']} /></Button>] }))} />}
      {j && <p className="ads-sub">{PUT_BACK[j.step]}{j.step === 'WATCH' && j.counts.worse ? ` It would have taken back ${count(j.wouldBack)} of ${count(j.counts.worse)}.` : ''}{j.step === 'AUTO' ? ` ${count(j.putBack)} in ${j.days} days.` : ''}</p>}
      <p className="ads-i-note"><Info size={13} aria-hidden /><span>What you said yes to yourself is not judged: that was your choice. A change older than 24 hours (bids) or 7 days (a budget, a place) cannot go back with one press any more.</span></p>
      {open && <ChangeWindow c={open} ids={order.current} onGo={(id) => setOpen(lines.find((l) => l.id === id) ?? null)} onClose={() => setOpen(null)} held={held} onDone={(_, words) => { setOpen(null); setSaid(words || 'It went back.'); worse.again() }} />}
    </Card>
  )
}

function ServerCard() {
  const read = useRead<Guardrails>('/advertising/control-room/guardrails'), more = useRead<{ engineLimits?: EngineLimit[] }>('/advertising/automation/state'), g = read.data
  return (
    <Card title="Set for all of Nexus" sub="You can see it here. Only the server of Nexus changes it.">
      {read.error && !g ? <NotRead what="What the server says" onRetry={() => read.again()}>{read.error}</NotRead> : !g ? <Skeleton height={150} /> : <div>
        <SetRow title="Works on your real shops" sub={g.adsMode === 'live' ? 'Not a test' : 'Nexus plays Amazon: your real campaigns do not change'}><Tag tone={g.adsMode === 'live' ? 'positive' : 'warning'}>{g.adsMode === 'live' ? 'Yes' : 'No, a test'}</Tag></SetRow>
        <SetRow title="Emergency switch of Nexus" sub="Stops all helpers of the ads at once"><Tag tone={g.envKill ? 'danger' : 'neutral'}>{g.envKill ? 'On: all is stopped' : 'Not used'}</Tag></SetRow>
        {more.data && <SetRow title="Rules, hourly plans and the Brain look" sub="Budgets of the month: every 30 minutes"><b>every 15 minutes</b></SetRow>}
        <Disclosure summary="For whoever runs the server"><KeyValue items={[...serverFacts(g).map((f) => ({ label: f.label, value: f.technical })), { label: 'Most changes of each helper', value: 'NEXUS_ADS_ENGINE_CAPS' }]} /></Disclosure></div>}
    </Card>
  )
}
