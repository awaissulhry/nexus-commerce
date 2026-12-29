'use client'

/** Ads settings › Connections: per channel and market what Nexus reads and where it may change ads, the login and its test. Words for people, not for developers. */
import { useMemo, useState } from 'react'
import { CheckCircle2, Circle, ExternalLink, FlaskConical, KeyRound, Plus, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { AdsConnectionsAnswer, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import { FEATURES } from '@nexus/shared/permissions'
import { Banner, Disclosure, EmptyState, Menu, Modal, type MenuItemDef } from '@/design-system/components'
import { Button, RadioCard, Skeleton, Spinner, Tag, Toggle } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, ChannelMark, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { plainWords } from '../_shared/serverWords'
import { plural } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count, money, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { loginWords, nextWords, rowsOf, stateWords, STEP_WORDS, stepsToOpen, testedWords, type AccountsAnswer, type MarketRow, type Step, type Tested } from './connectWords'
import { bidOf } from './limitWords'
import { closeMarket, dropAccount, letInAll, openMarket, setReading, setTestMode, testLogin } from './settingsApi'
import { Sure } from './Sure'

const message = (e: unknown) => plainWords(e instanceof Error ? e.message : String(e)), when = (at: string | null | undefined) => (at ? whenCap(at) : 'Never'), SIGN_IN = '/channels?connect=1'
type Ask = { kind: 'read' | 'unread' | 'all' | 'none' | 'test' | 'drop'; row: MarketRow }
async function tested(row: MarketRow): Promise<Tested> {
  const from = performance.now()
  try { const r = await testLogin(row.account.profileId, row.account.region); return { ok: r.ok, ms: performance.now() - from, words: r.error, played: r.mode === 'sandbox' } } catch (e) { return { ok: false, ms: 0, words: message(e), played: false } }
}

export function Connections({ q, put }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void }) {
  const accounts = useRead<AccountsAnswer>('/advertising/connections'), more = useRead<AdsConnectionsAnswer>('/advertising/ads-settings/connections'), router = useRouter(), mayConnect = usePermission(FEATURES.adsConnect), mayChange = usePermission(FEATURES.adsCampaignsManage), heldRead = mayConnect ? null : 'Needs the permission to connect accounts', held = mayChange ? null : 'Needs the permission to change campaigns'
  const [tests, setTests] = useState<Record<string, Tested | 'busy'>>({}), [ask, setAsk] = useState<Ask | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null)
  const rows = useMemo(() => (accounts.data ? rowsOf(accounts.data.items, more.data?.places ?? []) : null), [accounts.data, more.data]), again = () => { accounts.again(); more.again() }, plays = accounts.data?.adsMode === 'sandbox', ebay = more.data?.places.filter((p) => p.channel === 'EBAY') ?? null, open = rows?.find((r) => r.market === q.get('ask')) ?? null
  const test = async (list: readonly MarketRow[]) => { for (const r of list) { setTests((t) => ({ ...t, [r.account.profileId]: 'busy' })); const out = await tested(r); setTests((t) => ({ ...t, [r.account.profileId]: out })) } }
  const close = async (r: MarketRow) => { setBusy(r.account.profileId); setError(null); try { await closeMarket(r.account.profileId); setSaid(`${marketName(r.market)} is closed: Nexus sends nothing there any more. It still reads.`); again() } catch (e) { setError(message(e)) } finally { setBusy(null) } }
  const menu = (r: MarketRow): MenuItemDef[] => [
    { id: 't', label: 'Test the login', onSelect: () => void test([r]) }, { id: 'a', label: 'Choose the campaigns…', onSelect: () => router.push('/marketing/ads/campaigns?level=campaigns') },
    { id: 'o', label: 'Close all campaigns for Nexus…', disabled: !!held || !r.place?.letIn, onSelect: () => setAsk({ kind: 'none', row: r }) },
    { id: 's', label: r.test ? 'It is in the test mode' : 'Only a test: send nothing…', description: 'Nexus acts as if, the shop gets nothing', disabled: !!held || r.test, onSelect: () => setAsk({ kind: 'test', row: r }) },
    { id: 'p', separator: true } as MenuItemDef, { id: 'd', label: 'Take this market away…', tone: 'danger', disabled: !!held, onSelect: () => setAsk({ kind: 'drop', row: r }) }]
  const login = (r: MarketRow) => { const t = tests[r.account.profileId], l = loginWords(r.account); return t === 'busy' ? <span className="ads-check"><Spinner size={13} /> Tests…</span> : t ? <span className={`ads-check ${t.ok && !t.played ? 'ok' : 'warn'}`}>{t.ok && !t.played ? <CheckCircle2 size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />} <span>{testedWords(t)}</span></span> : l.tone === 'warn' ? <Tag tone="warning">{l.words}</Tag> : <span className="ads-small ads-sub">{l.words}</span> }
  if (accounts.error && !accounts.data) return <NotRead what="The connections" onRetry={again}>This does not mean that they are gone. Your ads and rules still run. {accounts.error}</NotRead>
  return (
    <>
      {error && <Banner tone="danger" title="It did not work" onDismiss={() => setError(null)}>{error}</Banner>}
      {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
      {plays && <Banner tone="warning" title="The server is in the test mode">Nexus shows made-up answers of Amazon and sends nothing, whatever stands below. Only the server can change this.</Banner>}
      {(more.error || !!more.data?.unread.length) && <NotRead what={more.data?.unread.join(', ') || 'The campaigns and the last changes'} onRetry={() => more.again()}>The switches below are right.</NotRead>}
      <Card title={<span className="ads-row tight"><ChannelMark channel="AMAZON" size={20} /> Amazon Ads</span>} sub={rows ? `${plural(rows.length, 'market')}, ${count(rows.filter((r) => r.account.isActive).length)} read, ${count(rows.filter((r) => r.open).length)} open for changes.` : 'Which markets Nexus reads, and where it may change ads.'}
        right={<span className="ads-row tight"><Button size="sm" heldReason={!rows?.length ? 'No market yet' : Object.values(tests).includes('busy') ? 'It tests now' : null} onClick={() => void test(rows!)}><FlaskConical size={13} aria-hidden /> Test all</Button><Button size="sm" asChild><AdsLink href={SIGN_IN}><Plus size={13} aria-hidden /> Add a market <ExternalLink size={12} aria-hidden /></AdsLink></Button></span>}>
        {!rows ? <Skeleton height={220} /> : !rows.length ? <EmptyState title="No Amazon Ads account yet" description="You sign in at Amazon. Then your markets stand here." action={<Button variant="primary" asChild><AdsLink href={SIGN_IN}><KeyRound size={14} aria-hidden /> Sign in at Amazon</AdsLink></Button>} />
          : <Table label="Markets of Amazon" columns={['Market', 'Nexus reads', 'Nexus may change ads', 'Campaigns it may change', 'Last read', 'Last change', 'Login', 'More']} widths={['13%', '10%', '13%', '19%', '12%', '12%', '14%', '7%']} align={[undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'right']} rows={rows.map((r) => { const n = marketName(r.market), p = r.place, wait = busy === r.account.profileId; return { id: r.account.profileId, cells: [
            <span key="m" className="ads-two-line ads-i-long"><b>{n}</b><em>{stateWords(r)}{r.test ? ', test mode' : ''}</em></span>,
            <Toggle key="r" checked={r.account.isActive} disabled={!!heldRead || (r.account.isActive && !!r.account.writesEnabledAt)} onChange={(v) => setAsk({ kind: v ? 'read' : 'unread', row: r })} aria-label={`Read ${n}`} />,
            <Toggle key="w" checked={r.open} disabled={!!held || wait || (!r.account.isActive && !!heldRead)} onChange={(v) => { if (v) put({ ask: r.market }, true); else void close(r) }} aria-label={`Change ads in ${n}`} />,
            !p ? <span key="c" className="ads-muted">{more.data ? 'No campaign yet' : 'Reading…'}</span> : <span key="c" className="ads-row tight"><b>{count(p.letIn)} of {count(p.campaigns)}</b>{!r.open && p.letIn > 0 && <span className="ads-small ads-sub">wait for the market</span>}{r.open && p.letIn < p.campaigns && <Button size="xs" heldReason={held} onClick={() => setAsk({ kind: 'all', row: r })}>Let in all…</Button>}</span>,
            when(p?.lastReadAt), when(p?.lastChangeAt ?? r.account.lastWriteAt), <span key="l">{login(r)}</span>, <Menu key="x" align="right" label="More" items={menu(r)} triggerProps={{ 'aria-label': `More for ${n}` }} />] } })} />}
        <p className="ads-small ads-sub">To stop reading a market, first close the changes there. If not, Nexus would change what it cannot see.</p>
        {!!rows?.length && <Disclosure summary="More about each login"><Table narrow label="Logins" columns={['Market', 'Region and account', 'Login of', 'Last error', 'What next']} widths={['14%', '24%', '16%', '26%', '20%']} rows={rows.map((r) => ({ id: r.account.profileId, cells: [<b key="b">{marketName(r.market)}</b>, <span key="a" className="ads-two-line ads-i-long"><span>{r.account.accountLabel ?? 'No name'}</span><em>{{ EU: 'Europe', NA: 'North America', FE: 'Far East' }[r.account.region] ?? r.account.region}, account ending {r.account.profileId.slice(-2)}</em></span>, r.account.tokenIssuedAt ? `${r.account.tokenIssuedAtIsEstimate ? 'About ' : ''}${whenCap(r.account.tokenIssuedAt)}` : 'Not known', r.account.lastError ? <span key="e" className="ads-two-line ads-i-long"><span>{plainWords(r.account.lastError)}</span><em>{when(r.account.lastErrorAt)}</em></span> : 'None', nextWords(r)] }))} /></Disclosure>}
      </Card>
      <Card title={<span className="ads-row tight"><ChannelMark channel="EBAY" size={20} /> eBay Ads</span>} sub="Uses the login of your eBay shop. One switch on the server opens all markets of eBay together." right={<Button size="sm" asChild><AdsLink href="/channels"><KeyRound size={13} aria-hidden /> The login <ExternalLink size={12} aria-hidden /></AdsLink></Button>}>
        {!ebay ? (more.error ? null : <Skeleton height={120} />) : !more.data!.ebay.length ? <EmptyState title="No eBay shop is connected" description="Sign in to your eBay shop in Commerce. Its ads then come by themselves." /> : !ebay.length ? <p className="ads-sub">Your eBay shop has no campaign and no live listing yet.</p>
          : <Table label="Markets of eBay" columns={['Market', 'Nexus reads', 'Nexus may change ads', 'Campaigns', 'Last read', 'Last change']} widths={['20%', '14%', '20%', '16%', '15%', '15%']} rows={ebay.map((p) => ({ id: p.id, cells: [<b key="b">{marketName(p.market)}</b>, <Tag key="r" tone="positive">Yes</Tag>, <span key="w" className="ads-two-line ads-i-long"><span><Tag tone={p.write ? 'positive' : 'neutral'}>{p.write ? 'Yes' : 'No'}</Tag></span>{p.why && <em>{plainWords(p.why)}</em>}</span>, count(p.campaigns), when(p.lastReadAt), when(p.lastChangeAt)] }))} />}
        {more.data?.ebay.filter((s) => s.error).map((s) => <Banner key={s.id} tone="warning" title={`${s.name}: the last read of the shop had an error`}>{plainWords(s.error!)}</Banner>)}
        <p className="ads-small ads-sub">A switch for each market of eBay is planned.</p>
      </Card>
      <div className="ads-i-split">{([['GOOGLE', 'Google Ads', 'Shopping and search ads for your own shop', '/channels?type=google&part=connection'], ['META', 'Meta Ads', 'Ads on Facebook and Instagram', '/channels?type=meta&part=connection']] as const).map(([c, n, s, href]) => <Card key={c} title={<span className="ads-row tight"><ChannelMark channel={c} size={20} /> {n}</span>} sub={s} right={<Tag>Only to look</Tag>}><div className="ads-row"><span className="ads-sub ads-grow">Nexus reads and shows the numbers, it changes nothing. The login is made in Commerce.</span><Button size="sm" asChild><AdsLink href={href}><KeyRound size={13} aria-hidden /> The login <ExternalLink size={12} aria-hidden /></AdsLink></Button></div></Card>)}</div>
      {open && <LetIn key={open.market} r={open} heldRead={open.account.isActive ? null : heldRead} held={held} onClose={(done) => { put({ ask: null }); if (done) again() }} />}
      {ask && <AskOne ask={ask} onClose={() => setAsk(null)} onDone={(words) => { setSaid(words); again() }} />}
    </>
  )
}

function AskOne({ ask: { kind, row }, onClose, onDone }: { ask: Ask; onClose: () => void; onDone: (words: string) => void }) {
  const n = marketName(row.market), id = row.account.profileId, p = row.place, closed = p ? p.campaigns - p.letIn : 0
  const it = {
    read: { title: `Read the ads of ${n}?`, yes: 'Read it', lines: ['Nexus reads the campaigns, the budgets and the reports of this market from its next run on.', 'It changes nothing there. That needs the second switch.', 'You can stop at any time.'], does: () => setReading(id, true), said: `Nexus reads ${n} from its next run on.` },
    unread: { title: `Stop reading ${n}?`, yes: 'Stop reading', lines: ['What was read stays here, and no new numbers come.', 'Your ads at Amazon go on as they are.'], does: () => setReading(id, false), said: `Nexus does not read ${n} any more.` },
    all: { title: `Let Nexus into ${plural(closed, 'more campaign')} of ${n}?`, yes: 'Let in all', lines: ['Your rules, plans and helpers may then change their bids and budgets, inside your limits.', 'Each helper keeps its own mode: Off, Watch, Ask me or Auto.', 'You can close one campaign, or all, at any time.'], does: () => letInAll(row.account.marketplace, true), said: `Nexus may now change every campaign of ${n}.` },
    none: { title: `Close all campaigns of ${n} for Nexus?`, yes: 'Close them all', lines: [`Nexus then changes none of the ${plural(p?.letIn ?? 0, 'campaign')} it may change today. The ads go on with the bids and budgets they have now.`, 'A bid that a plan has made low stays low until you change it.'], does: () => letInAll(row.account.marketplace, false), said: `All campaigns of ${n} are closed for Nexus.` },
    test: { title: `Only a test in ${n}?`, yes: 'Go to the test mode', lines: ['Nexus acts as if, and sends nothing to Amazon.', 'It also closes the market for changes. To open it again you need the window with the steps.'], does: () => setTestMode(id, true), said: `${n} is in the test mode: nothing goes to Amazon.` },
    drop: { title: `Take ${n} away?`, yes: 'Take it away', lines: ['Nexus forgets this account: it does not read it and does not change it any more. The numbers of the past stay.', 'Your ads at Amazon go on.', 'To bring it back you sign in at Amazon again.'], does: () => dropAccount(id), said: `${n} is taken away.` },
  }[kind]
  return <Sure title={it.title} yes={it.yes} lines={it.lines} danger={kind === 'drop' || kind === 'none'} onYes={async () => { await it.does(); onDone(it.said) }} onClose={onClose} />
}

/** Opens a market: the steps that are still to do, one after the other, each with its own answer. It stops at the first one that does not work. */
function LetIn({ r, held, heldRead, onClose }: { r: MarketRow; held: string | null; heldRead: string | null; onClose: (done: boolean) => void }) {
  const [all, setAll] = useState(true), [run, setRun] = useState<{ steps: Step[]; at: number; error: string | null; words: string | null } | null>(null), limits = useRead<AdsLimitsAnswer>('/advertising/ads-settings/limits'), n = marketName(r.market), p = r.place, line = limits.data?.rows.find((x) => x.id === r.market), id = r.account.profileId, done = !!run && run.at === run.steps.length, busy = !!run && !run.error && !done
  const does: Record<Step, () => Promise<string | null>> = {
    read: () => setReading(id, true).then(() => null), real: () => setTestMode(id, false).then(() => null), open: () => openMarket(id).then(() => null), campaigns: () => letInAll(r.account.marketplace, true).then((x) => plural(x.count, 'campaign')),
    login: async () => { const t = await tested(r); if (!t.ok) throw new Error(t.words ?? 'Amazon did not answer'); return testedWords(t) },
  }
  const go = async () => { const steps = stepsToOpen(r, all); let words: string | null = null; for (let at = 0; at < steps.length; at += 1) { setRun({ steps, at, error: null, words }); try { words = await does[steps[at]!]() } catch (e) { setRun({ steps, at, error: message(e), words }); return } } setRun({ steps, at: steps.length, error: null, words }) }
  const hi = line ? bidOf(line, 'hi') : null
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={() => { if (!busy) onClose(!!run) }} title={done ? `${n} is open` : `Nexus may change ads in ${n}?`} subtitle="Nexus does the technical steps for you, one after the other."
      footer={done ? <><span className="ads-grow" /><Button variant="primary" onClick={() => onClose(true)}>Done</Button></> : <><span className="ads-sub">You can close it again with one click.</span><span className="ads-grow" /><Button heldReason={busy ? 'One moment…' : null} onClick={() => onClose(!!run)}>Not now</Button><Button variant="primary" heldReason={held ?? heldRead ?? (busy ? 'One moment…' : null)} onClick={() => void go()}>{run?.error ? 'Try again' : `Yes, open ${n}`}</Button></>}>
      <div className="ads-col ads-gap">
        {!run && <div className="ads-two" role="radiogroup" aria-label="Which campaigns"><RadioCard name="let-in" checked={all} selected={all} onChange={() => setAll(true)} title={p ? `All ${count(p.campaigns)} campaigns` : 'All campaigns'} description="Your rules and plans may start to help them." /><RadioCard name="let-in" checked={!all} selected={!all} onChange={() => setAll(false)} title="I choose them" description={p?.letIn ? `The market opens for the ${plural(p.letIn, 'campaign')} that you let in before. The others stay closed.` : 'The market opens, each campaign stays closed until you let Nexus in.'} /></div>}
        {run?.error && <Banner tone="danger" title={`“${STEP_WORDS[run.steps[run.at]!]}” did not work`}>{run.error} {run.at > 0 ? 'The steps before it are done.' : 'Nothing changed.'}</Banner>}
        <ul className="ads-i-doing">{(run?.steps ?? stepsToOpen(r, all)).map((s, i) => { const at = run ? (i < run.at ? 'ok' : i === run.at ? (run.error ? 'bad' : 'now') : 'later') : 'later'; return <li key={s} data-state={at}>{at === 'ok' ? <CheckCircle2 size={16} aria-hidden /> : at === 'now' ? <Spinner size={15} /> : at === 'bad' ? <TriangleAlert size={16} aria-hidden /> : <Circle size={16} aria-hidden />}<span>{STEP_WORDS[s]}</span></li> })}</ul>
        {limits.error && !limits.data ? <NotRead what="The limits of this market" onRetry={() => limits.again()}>They hold all the same.</NotRead> : <Table narrow label="What holds" columns={['These limits hold from the first minute', '']} align={[undefined, 'right']} rows={[
          ['Money a month', !line ? 'Reading…' : !line.month ? 'No limit' : line.month.capCents === undefined ? 'Hidden' : `${money(line.month.capCents, line.currency, true)} (${money(line.month.spentCents, line.currency, true)} spent)`],
          ['Highest price of a click', !line ? 'Reading…' : hi === undefined ? 'Hidden' : hi ? money(hi.value, line.currency) : 'No limit'],
        ].map(([a, b]) => ({ id: a!, cells: [<b key="b">{a}</b>, b] }))} />}
        {line && (!line.month || hi === null) && !done && <Banner tone="warning" title="One of these limits is missing">Set it first, then nothing can cost more than you want. <AdsLink className="ads-link" href={`/marketing/ads/settings?tab=limits&open=${r.market}`}>Set the limits of {n}</AdsLink></Banner>}
        <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>No bid and no budget changes by this. What your helpers do next depends on their own mode.</span></span>
      </div>
    </Modal>
  )
}
