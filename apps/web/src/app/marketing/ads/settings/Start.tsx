'use client'

/** Ads settings › Start here: the first setup in five steps, each with its true state. Later it is the short summary of all settings. A step is saved by the window of its own part. */
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ExternalLink, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { AdsConnectionsAnswer, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName } from '../_frame'
import { useFrameFacts } from '../_frame/FrameFacts'
import { SetRow } from '../_insight/parts'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { StepIs } from '../_today/Step'
import { count, money } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { rowsOf, stateWords, type AccountsAnswer } from './connectWords'
import { LimitWindow } from './LimitWindow'
import { bidOf, shownOf } from './limitWords'
import { lookAt, stepsOf, type StepState } from './startWords'
import { NEEDS_MONEY } from '../_shared/whole'

const ROOM = '/marketing/ads/rules-automation/control-room', SETTINGS = '/marketing/ads/settings'
export function Start() {
  const accounts = useRead<AccountsAnswer>('/advertising/connections'), more = useRead<AdsConnectionsAnswer>('/advertising/ads-settings/connections'), limits = useRead<AdsLimitsAnswer>('/advertising/ads-settings/limits'), facts = useFrameFacts(), [at, setAt] = useState<number | null>(null), [open, setOpen] = useState<string | null>(null)
  const known = useMemo(() => ({ markets: accounts.data && (more.data || more.error) ? rowsOf(accounts.data.items, more.data?.places ?? []) : null, more: more.data, limits: limits.data, autonomy: facts.state && !facts.state.degraded ? facts.state.autonomy : null, halted: facts.state?.halted ?? false }), [accounts.data, more.data, more.error, limits.data, facts.state]), reading = (!accounts.data && !accounts.error) || (!more.data && !more.error) || (!limits.data && !limits.error)
  const steps = stepsOf(known), next = steps.find((s) => s.done === false) ?? null, unknown = steps.some((s) => s.done === null && !s.hidden), hidden = steps.some((s) => s.hidden), here = at ?? next?.n ?? 0, looks = lookAt(known), markets = known.markets ?? [], mode = known.autonomy, lines = limits.data?.rows.filter((r) => r.level === 'MARKET') ?? [], line = open ? lines.find((l) => l.id === open) ?? null : null, highest = lines.flatMap((l) => { const b = bidOf(l, 'hi'); return b ? [money(b.value, l.currency)] : [] })
  if (reading) return <><Skeleton height={92} /><Skeleton height={420} /></>
  const numbers = (cols: Array<[string, 'target' | 'lo' | 'hi' | 'step' | 'month']>) => <Table narrow label="Your markets" columns={['Market', ...cols.map(([c]) => c), '']} align={[undefined, ...cols.map(() => 'right' as const), 'right']} rows={lines.map((l) => ({ id: l.id, cells: [<b key="b">{marketName(l.market)}</b>, ...cols.map(([, k]) => (k === 'month' ? (l.month ? (l.month.capCents === undefined ? 'Hidden' : money(l.month.capCents, l.currency, true)) : 'No limit') : shownOf(l, k).words)), <Button key="c" size="sm" onClick={() => setOpen(l.id)}>Change…</Button>] }))} />
  const body: Record<StepState['n'], ReactNode> = {
    1: <div>{([['AMAZON', 'Amazon Ads', markets.length ? `${count(markets.length)} markets` : 'You sign in at Amazon. Nexus never sees your password.', markets.length > 0, '/channels?connect=1'], ['EBAY', 'eBay Ads', known.more?.ebay.length ? known.more.ebay.map((e) => e.name).join(', ') : 'Comes with your eBay shop in Commerce.', !!known.more?.ebay.length, '/channels'], ['GOOGLE', 'Google Ads', 'Not needed to start. Nexus only looks', null, '/channels?type=google&part=connection'], ['META', 'Meta Ads', 'Not needed to start. Nexus only looks', null, '/channels?type=meta&part=connection']] as const).map(([c, n, s, on, href]) => <SetRow key={c} icon={<ChannelMark channel={c} size={20} />} tone="neutral" title={n} sub={s}>{on && <Tag tone="positive">Connected</Tag>}{!on && <Button size="sm" variant={on === false && c === 'AMAZON' ? 'primary' : 'secondary'} asChild><AdsLink href={href}>{on === null ? 'The login' : 'Sign in'} <ExternalLink size={12} aria-hidden /></AdsLink></Button>}</SetRow>)}</div>,
    2: <div>{markets.map((m) => <SetRow key={m.account.profileId} icon={<ChannelMark channel="AMAZON" size={18} />} tone="neutral" title={marketName(m.market)} sub={m.place ? `${count(m.place.campaigns)} campaigns, Nexus may change ${count(m.open ? m.place.letIn : 0)}` : 'No campaign yet'}><Tag tone={m.open ? 'positive' : m.account.isActive ? 'info' : 'neutral'}>{stateWords(m)}</Tag>{!m.open && <Button size="sm" asChild><AdsLink href={`${SETTINGS}?tab=connections&ask=${m.market}`}>Let Nexus in…</AdsLink></Button>}</SetRow>)}{known.more?.places.filter((p) => p.channel === 'EBAY').map((p) => <SetRow key={p.id} icon={<ChannelMark channel="EBAY" size={18} />} tone="neutral" title={marketName(p.market)} sub={`${count(p.campaigns)} campaigns`}><Tag tone={p.write ? 'positive' : 'info'}>{p.write ? 'Changes ads' : 'Only reads'}</Tag></SetRow>)}<div className="ads-row ads-i-end"><Button size="sm" asChild><AdsLink href={`${SETTINGS}?tab=connections`}>All switches of the markets</AdsLink></Button></div></div>,
    3: <div className="ads-col ads-gap"><p className="ads-sub">Of 100 euro that the ads bring, how much may they cost? A low number earns more on each sale. A high number sells more. A product or a goal can have its own.</p>{numbers([['Ads may cost', 'target']])}</div>,
    4: <div className="ads-col ads-gap">{numbers([['Money a month', 'month'], ['Highest price of a click', 'hi'], ['Biggest step', 'step']])}<div className="ads-row ads-i-end"><Button size="sm" asChild><AdsLink href={`${SETTINGS}?tab=limits`}>All limits, and the emergency brake</AdsLink></Button></div></div>,
    5: <div className="ads-col ads-gap"><div className="ads-row">{mode ? <StepIs step={mode === 'AUTO' ? 'AUTO' : mode === 'OFF' ? 'OFF' : 'ASK'} /> : <Tag>Not read</Tag>}<span className="ads-sub ads-grow">“Ask me” is a good start: Nexus shows you each change, and you say yes or no. Each rule has its own step too.</span></div><div className="ads-row ads-i-end"><Button size="sm" asChild><AdsLink href={ROOM}>Choose it in the control room</AdsLink></Button></div></div>,
  }
  return (
    <>
      {next ? <NextStepHero tone="info" icon="go" title={`Step ${next.n} of 5: ${next.title.replace(/^./, (c) => c.toLowerCase())}`} description="Nothing changes at your shops before you say so in step 2 and step 5." /> : unknown ? <NextStepHero tone="warning" icon="alert" title="Not all settings could be read" description="This does not mean that they are gone. What is saved holds as before." action={<Button onClick={() => { accounts.again(); more.again(); limits.again() }}>Try again</Button>} />
        : hidden ? <NextStepHero tone="info" icon="go" title="The steps that you may see are done" description={`${NEEDS_MONEY} for the others. Ask the owner of the business if they are done.`} /> : <NextStepHero tone="success" icon="ok" title="All five steps are done" description={`${steps[1]!.sum} You can change each step here at any time.`} action={<Button variant="primary" asChild><AdsLink href={ROOM}>Open the control room</AdsLink></Button>} />}
      <div className="ads-i-split ads-i-start">
        <div className="ads-card ads-i-steplist">{steps.map((s) => { const isOpen = here === s.n; return (
          <section key={s.n} data-open={isOpen || undefined}>
            <div className="hd"><span className={s.done ? 'ads-step done' : 'ads-step'} aria-hidden>{s.done ? <Check size={13} /> : s.n}</span><div className="t"><h3>{s.title}</h3><p>{s.sum}</p></div>{!isOpen && <Button size="sm" aria-label={`${s.done ? 'Change' : 'Open'}: ${s.title}`} onClick={() => setAt(s.n)}>{s.done ? 'Change' : 'Open'}</Button>}</div>
            {isOpen && <div className="bd">{s.hidden ? <p className="ads-sub">{NEEDS_MONEY}: what the ads may cost, and the limits, are hidden from you.</p> : s.done === null ? <NotRead what="This step" onRetry={() => { accounts.again(); more.again(); limits.again() }} /> : body[s.n]}<div className="ads-row ads-i-end">{s.n > 1 && <Button size="sm" onClick={() => setAt(s.n - 1)}>Back</Button>}{s.n < 5 ? <Button size="sm" variant="primary" onClick={() => setAt(s.n + 1)}>Next step <ArrowRight size={13} aria-hidden /></Button> : <Button size="sm" onClick={() => setAt(0)}>Close</Button>}</div></div>}
          </section>) })}</div>
        <aside className="ads-live" aria-label="What Nexus may do now">
          <section><h4>What Nexus may do now</h4>{mode === null ? <p className="say">Not known: the switch could not be read.</p> : known.halted ? <p className="say">Nothing. Everything is stopped.</p> : mode === 'OFF' || !markets.some((m) => m.open) ? <p className="say">Nothing at Amazon. It only reads and shows.</p> : <><p className="say">{mode === 'AUTO' ? <>Change <b>bids, budgets and places</b> alone, where a rule or a plan stands on Auto.</> : <>Ask you before each change.</>}</p>{highest.length > 0 && <p className="say">Never more than <b>{[...new Set(highest)].join(', ')}</b> for a click.</p>}<p className="say">Ask you before each <b>new campaign</b>.</p></>}</section>
          <section><h4>What it never does</h4>{['Raise your limits by itself.', 'Touch your stock at Amazon.', 'Block one of your protected words.'].map((w) => <span key={w} className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>{w}</span></span>)}</section>
          {looks.length > 0 && <section><h4>To look at</h4>{looks.slice(0, 6).map((l) => <span key={l.id} className="ads-check warn"><TriangleAlert size={14} aria-hidden /><span>{l.words} <AdsLink className="ads-link" href={`${SETTINGS}?tab=connections${l.market ? `&ask=${l.market}` : ''}`}>{l.market ? 'Let Nexus in' : 'Look'}</AdsLink></span></span>)}</section>}
        </aside>
      </div>
      {line && <LimitWindow key={line.id} line={line} ids={lines.map((l) => l.id)} onGo={setOpen} onClose={() => setOpen(null)} onSaved={() => limits.again()} />}
    </>
  )
}
