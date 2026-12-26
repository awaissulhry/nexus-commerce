'use client'

/** Claude: its kinds of change at the left, the picked kind at the right with its steps, its watch week and its limits. One pause for all. */
import { useMemo, useState } from 'react'
import { Eye, KeyRound, MessageSquareText, Pause, Play, Power, Zap, type LucideIcon } from 'lucide-react'
import type { WatchSummary } from '@nexus/shared/approval-queue'
import type { AdsTodayLog } from '@nexus/shared/ads-today'
import { claudeApi } from '@/app/settings/ai/claude/claudeApi'
import { limitFields, noApprovalOf, noApprovalSince, type ClaudeRule, type ClaudeRules, type ClaudeTrust } from '@/app/settings/ai/claude/claudeWords'
import { Banner, Listbox, useNarrow } from '@/design-system/components'
import { DetailModal, type ReviewConflict } from '@/design-system/patterns'
import { Button, Input, RadioCard, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { dayWords, whenCap, ymd } from '../../../campaigns/_manager/format'
import { NotRead } from '../../../_parts/states'
import { Table } from '../../../_parts/Table'
import { changeWords, titleOf, underOf, WENT, whyOf } from '../../../_today/change'
import { plural } from '../../../_today/values'
import { useRead } from '../../dayparting/_data/api'
import { CLAUDE_MEANS, CLAUDE_WORD, claudeLimitRows, claudeName, claudeRaises, claudeReachWords } from '../claudeKinds'
import { Line } from './HelperWindow'
import { inOrder, type LookLine, type Said, type WayLine } from './lines'
import { LookAndSave } from './LookAndSave'
import type { ClaudeLine } from './model'

const ICON: Readonly<Record<ClaudeTrust, LucideIcon>> = { off: Power, ask: MessageSquareText, confirm: KeyRound, watch: Eye, auto: Zap }
export const CLAUDE_TABS = ['kinds', 'did', 'all'] as const
export type ClaudeTab = (typeof CLAUDE_TABS)[number]
const why = (e: unknown): string => (e instanceof Error ? e.message : 'Nexus did not answer'), no = (e: unknown): Said => (e instanceof TypeError ? { words: 'Nexus did not answer. Look at it again', lost: true } : why(e))
const CAP = 'cap'

export function ClaudeWindow({ rules, watch, lines, kind, onKind, tab, onTab, mayChange, mayRaise, onPause, onClose, onSaved }: {
  rules: ClaudeRules; watch: WatchSummary | null | undefined; lines: readonly ClaudeLine[]; kind: string | null; onKind: (tool: string) => void; tab: ClaudeTab; onTab: (t: ClaudeTab) => void
  mayChange: boolean; mayRaise: boolean; /** Ask before Claude is paused, or goes on. */ onPause: (pause: boolean) => void; onClose: () => void; onSaved: () => void
}) {
  const [days] = useState(() => `from=${ymd(new Date(Date.now() - 29 * 86_400_000))}&to=${ymd(new Date())}`)
  const phone = useNarrow(), tools = useMemo(() => lines.flatMap((l) => l.tools), [lines]), t = tools.find((x) => x.name === kind) ?? tools[0]!, [draft, setDraft] = useState<Readonly<Record<string, ClaudeTrust>>>({}), [cap, setCap] = useState<string | null>(null), [look, setLook] = useState(false)
  const a = rules.autonomy, free = noApprovalOf(a), at = (x: ClaudeRule) => draft[x.name] ?? x.level, step = at(t), did = useRead<AdsTodayLog>(`today/log?maker=claude&per=20&${days}`)
  const set = (x: ClaudeRule, l: ClaudeTrust) => setDraft((d) => { const { [x.name]: _was, ...rest } = d; return l === x.level ? rest : { ...rest, [x.name]: l } })
  const capTo = cap === null || cap.trim() === String(a.dailyAutoCap) ? null : /^\d{1,5}$/.test(cap.trim()) ? Number(cap) : NaN, n = Object.keys(draft).length + (capTo !== null ? 1 : 0)
  const ups = tools.filter((x) => x.name in draft && claudeRaises(x.level, draft[x.name]!)), held = !mayChange ? 'Needs the permission to use the AI' : ups.length && !mayRaise ? 'A higher step needs the security permission' : n === 0 ? 'Nothing is changed yet' : Number.isNaN(capTo) ? 'The day limit needs a whole number' : null
  // A lower limit for all goes before a kind goes up, and a higher one after a kind went down. The kinds do not wait for each other.
  const lookLines = (): LookLine[] => inOrder([
    ...tools.filter((x) => x.name in draft).map((x): WayLine => { const to = draft[x.name]!, put = (level: ClaudeTrust) => claudeApi.setRule(x.name, { level }).then(() => null, no); return { step: true, way: claudeRaises(x.level, to) ? 'more' : 'less', change: { id: x.name, where: claudeName(x), what: 'Step', now: CLAUDE_WORD[x.level], next: CLAUDE_WORD[to], note: CLAUDE_MEANS[to], ...(claudeRaises(x.level, to) ? { raise: true } : {}) }, save: () => put(to), back: () => put(x.level) } }),
    ...(capTo !== null && !Number.isNaN(capTo) ? [{ way: capTo > a.dailyAutoCap ? 'more' as const : 'less' as const, change: { id: CAP, where: 'All kinds together', what: 'Changes alone in 24 hours, at most', now: String(a.dailyAutoCap), next: String(capTo), ...(capTo > a.dailyAutoCap ? { raise: true } : {}) }, save: () => claudeApi.setDailyCap(capTo).then(() => null, no), back: () => claudeApi.setDailyCap(a.dailyAutoCap).then(() => null, no) }] : []),
  ], (x, y) => x.change.id === CAP || y.change.id === CAP)
  const check = async (): Promise<ReviewConflict[] | string> => { try { const now = await claudeApi.rules(), by = new Map(now.tools.map((x) => [x.name, x])); return tools.filter((x) => x.name in draft && by.get(x.name) && by.get(x.name)!.level !== x.level).map((x) => ({ label: claudeName(x), was: CLAUDE_WORD[x.level], now: CLAUDE_WORD[by.get(x.name)!.level] })) } catch (e) { return why(e) } }

  const w = watch?.kinds.find((x) => x.tool === t.name), reach = claudeReachWords(t), limits = claudeLimitRows(limitFields(t.limitsSchema, t.limits ?? t.defaultLimits))
  const seen: ReadonlyArray<readonly [string, string]> = !w ? [] : [['It asked', `${plural(w.wouldRun.changes + w.outside.changes, 'time')}${w.watchingSince ? `, since ${dayWords(w.watchingSince.slice(0, 10))}` : ''}`], ['Auto would do it too', plural(w.wouldRun.changes, 'time')], ['Of these you said', `yes ${w.wouldRun.approved}, no ${w.wouldRun.rejected}${w.wouldRun.waiting ? `, ${w.wouldRun.waiting} wait` : ''}`], ['Outside its limits', `${plural(w.outside.changes, 'time')}${w.outside.topReasons[0] ? `: ${w.outside.topReasons[0].why}` : ''}`]]
  const kinds = (
    <div className="ads-cr-claude">
      {phone ? <Listbox width="100%" ariaLabel="Kind of change" value={t.name} onChange={onKind} options={tools.map((x) => ({ value: x.name, label: claudeName(x), note: CLAUDE_WORD[at(x)] }))} />
        : <div className="side" role="listbox" aria-label="Kinds of change">{lines.map((l) => <div key={l.id} role="group" aria-label={l.name}><h4>{l.name}</h4>{l.tools.map((x) => <Button variant="quiet" block role="option" aria-selected={x.name === t.name} key={x.name} data-off={at(x) === 'off'} onClick={() => onKind(x.name)}><b>{claudeName(x)}</b><em>{x.name in draft ? <Tag tone="warning">{CLAUDE_WORD[at(x)]}</Tag> : CLAUDE_WORD[at(x)]}</em></Button>)}</div>)}</div>}
      <div className="main">
        <div><h3>{claudeName(t)}</h3><p className="ads-sub">It works on: {reach.reach.replace(/^Your/, 'your')}. {reach.undo === 'No' ? 'It cannot be taken back.' : reach.undo === 'Yes' ? 'You can take it back.' : reach.undo === 'In part' ? 'You can take back a part of it.' : ''}</p></div>
        {t.limitsInvalid && <Banner tone="warning" title="Its limits cannot be read">{t.limitsInvalid}. Until they are set again it asks you.</Banner>}
        <div className="ads-cr-two">
          <div className="ads-cr-box"><section><h4>How far it may go</h4><div className="five" role="radiogroup" aria-label={`Step of ${claudeName(t)}`}>{(['off', 'ask', 'confirm', 'watch', 'auto'] as const).map((l) => { const Icon = ICON[l], shut = !t.levels.includes(l); return <RadioCard key={l} variant="row" name={`claude-${t.name}`} checked={step === l} selected={step === l} aria-disabled={shut || !mayChange || undefined} onChange={() => { if (!shut && mayChange) set(t, l) }} title={<span className="ads-lv"><Icon size={14} aria-hidden /> {CLAUDE_WORD[l]}</span>} description={shut ? 'This kind cannot have this step' : !mayChange && step !== l ? 'Needs the permission to use the AI' : CLAUDE_MEANS[l]} /> })}</div></section></div>
          <div className="ads-cr-box">
            <section><h4>The watch week</h4>{seen.length ? <><div>{seen.map(([x, y]) => <Line key={x} title={x}>{y}</Line>)}</div>{step === 'watch' && t.levels.includes('auto') && <span><Button size="sm" heldReason={mayRaise ? null : 'A higher step needs the security permission'} onClick={() => set(t, 'auto')}><Zap size={13} aria-hidden /> Put it on Auto</Button></span>}</> : <p className="say ads-muted">{watch !== undefined ? 'Not watched. Choose “Ask me + watch” for a week. Then you see here what Auto would do.' : 'The watch week could not be read.'}</p>}</section>
            <section><h4>Its limits on Auto</h4>{limits.length ? <div>{limits.map((l) => <Line key={l.label} title={l.label} sub={l.hint}>{l.value}</Line>)}</div> : <p className="say">No limits of its own.</p>}<p className="say ads-muted">Outside these limits it always asks you. You change them in the settings of <AdsLink className="ads-link" href="/settings/ai/claude">Claude in Commerce</AdsLink>.</p></section>
          </div>
        </div>
      </div>
    </div>
  )
  const changed = did.error && !did.data ? <NotRead what="What Claude changed" onRetry={() => void did.again()}>{did.error}</NotRead> : !did.data ? <div role="status" aria-label="Reading"><Skeleton height={120} /></div> : <>
    {did.data.items.length ? <Table narrow label="What Claude changed" density="roomy" stackOnPhone columns={['When', 'What', 'Change', 'Why', 'At the shop']} widths={['15%', '29%', '19%', '23%', '14%']} rows={did.data.items.map((c) => ({ id: c.id, cells: [whenCap(c.at), <span className="ads-two-line ads-wraps" key="w"><b>{titleOf(c)}</b><em>{underOf(c)}</em></span>, changeWords(c), <span className="ads-wraps" key="y">{whyOf(c)}</span>, <Tag key="s" tone={WENT[c.went].tone}>{WENT[c.went].word}</Tag>] }))} /> : <p className="ads-sub">Claude changed nothing in 30 days.</p>}
    <div className="ads-row"><span className="ads-sub ads-grow">{did.data.total > did.data.items.length ? `The newest ${did.data.items.length} of ${did.data.total}, in 30 days.` : 'In 30 days.'}</span><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?maker=claude">All in the change log</AdsLink></Button></div></>
  const all = (
    <div className="ads-cr-two">
      <div className="ads-cr-box"><section><h4>For all kinds together</h4><div>
        <Line title="Changes alone in 24 hours, at most" sub={Number.isNaN(capTo) ? <span className="ads-cr-bad">A whole number, please</span> : 'In all of Nexus'}><span className="ads-cr-num"><Input size="sm" inputMode="numeric" value={cap ?? String(a.dailyAutoCap)} disabled={!mayChange} aria-label="Changes alone in 24 hours, at most" aria-invalid={Number.isNaN(capTo) || undefined} onChange={(e) => setCap(e.target.value)} /></span></Line>
        <Line title="Alone in the last 24 hours">{a.autoRunsLastDay}</Line><Line title="When the limit is reached">It asks you again</Line></div></section></div>
      <div className="ads-cr-box"><section><h4>More about Claude</h4><p className="say">Stock, prices and all other parts of Nexus have their own steps in the settings of Commerce.</p><span className="ads-row"><Button size="sm" asChild><AdsLink href="/settings/ai/claude">Claude in Commerce</AdsLink></Button><Button size="sm" asChild><AdsLink href="/fleet/approvals">Questions of Claude</AdsLink></Button></span></section></div>
    </div>
  )
  return (
    <>
      <DetailModal open onClose={onClose} title="Claude" subtitle="What Claude may change when you ask it in a chat." activeTab={tab} onTabChange={(x) => onTab(x as ClaudeTab)}
        meta={<><Tag tone={a.paused ? 'warning' : 'info'}>{a.paused ? 'It asks you, always' : free.on ? 'No approval needed' : 'Each kind by its step'}</Tag><Tag>{plural(tools.length, 'kind')} of change</Tag></>}
        actions={<Button size="sm" variant={a.paused ? 'success' : 'danger-outline'} heldReason={a.paused ? (mayRaise ? null : 'Needs the security permission') : mayChange ? null : 'Needs the permission to use the AI'} onClick={() => onPause(!a.paused)}>{a.paused ? <><Play size={13} aria-hidden /> Go on…</> : <><Pause size={13} aria-hidden /> Pause Claude…</>}</Button>}
        tabs={[{ id: 'kinds', label: 'What it may do' }, { id: 'did', label: 'What it changed', ...(did.data?.total ? { count: did.data.total } : {}) }, { id: 'all', label: 'Limits for all' }]}
        footer={<><span className="ads-sub">{n ? `${plural(n, 'change')}, not saved` : 'A new step is for new requests.'}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => setLook(true)}>Look and save…</Button></>}>
        <div className="ads-col ads-gap">
          {a.paused && <Banner tone="warning" title="Claude is paused">Every change it wants waits for your yes, in ads and in all of Nexus. Press “Go on” to use the steps below again.</Banner>}
          {free.on && !a.paused && <Banner tone="warning" title="Claude’s changes need no approval now" action={<Button size="sm" asChild><AdsLink href="/settings/ai/claude">Change this</AdsLink></Button>}>The steps below do not count until this is switched off, only “Off” does. {noApprovalSince(free) ?? ''}</Banner>}
          {tab === 'kinds' ? kinds : tab === 'did' ? changed : all}
        </div>
      </DetailModal>
      {look && <LookAndSave lines={lookLines()} title={`Look and save ${plural(n, 'change')}`} saveLabel={`Save ${n}`} summary="A new step is for new requests of Claude." ack="I understand: Claude may do more than now." check={check} onClose={() => setLook(false)} onChanged={(saved) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !saved.includes(k)))); if (saved.includes(CAP)) setCap(null); onSaved() }} />}
    </>
  )
}
