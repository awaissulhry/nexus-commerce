'use client'

/** Tab Helpers: the jobs, each opens to its helpers. Search and filters above, a step for many, one look before anything is saved. */
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, Archive, ArrowRight, ChevronDown, ChevronRight, Clock, HandCoins, HelpCircle, LayoutGrid, LockKeyhole, MessageSquareText, Plus, Search, ShieldAlert, ShieldBan, ShieldCheck, Sparkles, Sprout, Target, type LucideIcon } from 'lucide-react'
import type { AdsRoom, AdsRoomHelper, AdsRoomJob, AdsRoomStep } from '@nexus/shared/ads-room'
import { ADS_ROOM_JOBS, ADS_ROOM_STEPS, nowOf } from '@nexus/shared/ads-room'
import { EmptyState, Sparkline } from '@/design-system/components'
import { GridSelectionActions, GridToolbar } from '@/design-system/grid'
import { FilterBar, type FilterDimension } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { count, whenCap } from '../../../campaigns/_manager/format'
import { plural } from '../../../_today/values'
import { archiveHeld } from './saves'
import { AI_HIDDEN, byJob, claudeFits, claudeNow, claudeSays, closedWords, fits, heldWords, JOB, KIND, mayPick, mixOf, nameOf, NONE, ORDER, picksOn, SHOP, TROUBLE, underName, WORD, type Chosen, type ClaudeLine, type Draft, type Show } from './model'

const ICON: Readonly<Record<AdsRoomJob, LucideIcon>> = { bids: Target, hours: Clock, budgets: HandCoins, places: LayoutGrid, harvest: Sprout, blocks: ShieldBan, goals: Sparkles, claude: MessageSquareText, guards: ShieldCheck }
const NOW_WORD: Readonly<Record<AdsRoomStep, string>> = { AUTO: 'Changes ads by itself', ASK: 'Asks you', WATCH: 'Only watches', OFF: 'Off' }

/** The steps of one helper, the closed ones held, and one line under them: what holds it now, or why a step is closed. */
export function StepCell({ h, step, onStep, held, room, wide }: { h: AdsRoomHelper; step: AdsRoomStep; onStep: (s: AdsRoomStep) => void; held: string | null; room: AdsRoom; wide?: boolean }) {
  const now = nowOf(h, step, room[h.channel]), holds = heldWords(now, h.channel, step), shut = closedWords(h.closed, h)
  const under = holds ? <span className="held"><ShieldAlert size={12} aria-hidden /> {holds}</span> : shut && !wide ? <Tooltip label={shut.why} portal><em tabIndex={0}>{shut.short}</em></Tooltip> : null
  if (h.kind === 'seen') return <span className="ads-cr-step"><span className="fx">It has no switch</span></span>
  if (h.switchedAt === 'fixed') return <span className="ads-cr-step"><span className="fx"><LockKeyhole size={13} aria-hidden /> Always on</span></span>
  if (h.switchedAt === 'own') return <span className="ads-cr-step"><span className="fx"><b>{WORD[step]}</b>{h.href && <AdsLink className="ads-link" href={h.href}>Switch it there</AdsLink>}</span>{under}</span>
  const seg = <SegmentedControl size="sm" ariaLabel={`Step of ${nameOf(h)}`} value={step} disabled={!!held} onChange={(v) => onStep(v as AdsRoomStep)} options={ADS_ROOM_STEPS.map((s) => ({ value: s, label: WORD[s], ...(mayPick(h, s) || s === h.step ? {} : { disabled: true, title: shut?.why ?? 'It does not have this step' }) }))} />
  return <span className="ads-cr-step">{held ? <Tooltip label={held} portal><span tabIndex={0}>{seg}</span></Tooltip> : seg}{under}</span>
}

function Mix({ steps }: { steps: readonly AdsRoomStep[] }) {
  const mix = mixOf(steps)
  return <span className="ads-cr-mix"><span className="bar" aria-hidden>{mix.map((m) => <i key={m.step} data-m={m.step} style={{ flex: m.n }} />)}</span><span className="w">{mix.map((m) => `${m.n} ${WORD[m.step]}`).join(' · ')}</span></span>
}
/** Questions that wait: a number that opens them. */
const Waits = ({ n, href, of }: { n: number; href: string; of: string }) => <AdsLink className="ads-cr-waits" href={href} aria-label={`Open the ${plural(n, 'question')} of ${of}`}><HelpCircle size={12} aria-hidden /> {n} {n === 1 ? 'waits' : 'wait'}</AdsLink>
const ASK_TAB: Readonly<Partial<Record<AdsRoomJob, string>>> = { bids: 'bid', budgets: 'budget', places: 'place', harvest: 'new', blocks: 'block', goals: 'ai' }
export const asksHref = (h: AdsRoomHelper | null, job: AdsRoomJob) => (h?.kind === 'rule' && h.channel === 'amazon' ? `/marketing/ads/suggestions?rule=${encodeURIComponent(h.id.slice('rule:'.length))}` : `/marketing/ads/suggestions${ASK_TAB[job] ? `?tab=${ASK_TAB[job]}` : ''}`)

export interface HelpersProps {
  room: AdsRoom; /** The helpers of the chosen shops and markets. */ list: readonly AdsRoomHelper[]; claude: readonly ClaudeLine[]; claudeHeld: boolean; claudeUnread: string | null
  show: Show; onShow: (s: Show) => void; chosen: Chosen; onChosen: (f: Chosen) => void
  draft: Draft; onStep: (h: AdsRoomHelper, s: AdsRoomStep) => void; onMany: (list: readonly AdsRoomHelper[], s: AdsRoomStep) => void; onArchive: (list: readonly AdsRoomHelper[]) => void
  held: string | null; onOpen: (id: string) => void; onClaude: (line: ClaudeLine) => void; onNew: () => void
}
export function Helpers(p: HelpersProps) {
  const { room, list, claude, draft, chosen: f, show } = p, [open, setOpen] = useState<ReadonlySet<string>>(new Set()), [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const stepOf = (h: AdsRoomHelper) => draft[h.id] ?? h.step, now = (h: AdsRoomHelper) => nowOf(h, stepOf(h), room[h.channel]).step, on = picksOn(f, show)
  const rows = list.filter((h) => fits(h, now(h), f, show)), lines = claude.filter((l) => claudeFits(l, f, show, p.claudeHeld)), groups = byJob(rows), whole = byJob(list), total = list.length + claude.length, n = rows.length + lines.length
  const jobs = ADS_ROOM_JOBS.filter((j) => (j === 'claude' ? lines.length > 0 : groups.some((g) => g.job === j)))
  const ticked = useMemo(() => list.filter((h) => picked.has(h.id)), [list, picked]), shut = ticked.filter((h) => !mayPick(h, 'AUTO') && h.step !== 'AUTO'), noShelf = ticked.map(archiveHeld).find((x) => x) ?? null
  const set = (change: Partial<Chosen>) => p.onChosen({ ...f, ...change }), clear = () => { p.onChosen(NONE); p.onShow(null) }, many = (k: (h: AdsRoomHelper) => boolean) => list.filter(k).length
  const markets = [...new Set(list.flatMap((h) => (h.market ? [h.market] : [])))].sort()
  const filters: FilterDimension[] = [
    { key: 'kind', label: 'Kind', kind: 'multiselect', value: f.kind, onChange: (kind) => set({ kind }), options: (['rule', 'plan', 'nexus', 'brain', 'goal', 'claude', 'seen'] as const).map((k) => ({ value: k, label: KIND[k].many, count: k === 'claude' ? claude.length : many((h) => h.kind === k) })).filter((o) => o.count > 0) },
    { key: 'market', label: 'Market', kind: 'multiselect', value: f.market, onChange: (market) => set({ market }), options: markets.map((m) => ({ value: m, label: marketName(m), count: many((h) => h.market === null || h.market === m) })) },
    { key: 'now', label: 'May do now', kind: 'multiselect', value: f.now, onChange: (v) => set({ now: v as AdsRoomStep[] }), options: ORDER.map((s) => ({ value: s, label: NOW_WORD[s], count: many((h) => now(h) === s) })) },
  ]
  const more: FilterDimension[] = [
    { key: 'reach', label: 'Reach and state', kind: 'listbox', value: f.reach, onChange: (v) => set({ reach: v as Chosen['reach'] }), options: [{ value: '', label: 'Any' }, { value: 'all', label: 'The whole account' }, { value: 'part', label: 'Only some campaigns' }, { value: 'ready', label: 'Ready for Auto', count: many((h) => h.ready) }, { value: 'trouble', label: 'With trouble', count: many((h) => h.trouble !== null) }, { value: 'never', label: 'Never looked', count: many((h) => !h.lastAt) }] },
    { key: 'by', label: 'Made by', kind: 'listbox', value: f.by, onChange: (v) => set({ by: v as Chosen['by'] }), options: [{ value: '', label: 'Anybody' }, { value: 'person', label: 'A person', count: many((h) => h.madeBy === 'person') }, { value: 'nexus', label: 'Nexus', count: many((h) => h.madeBy === 'nexus') }] },
  ]
  const active = f.kind.length + f.market.length + f.now.length > 0 || f.reach || f.by || show ? 1 : 0, noShut = shut.slice(0, 2).map((h) => `${nameOf(h)} (${(closedWords(h.closed, h)?.short ?? 'closed').replace(/^./, (c) => c.toLowerCase()).replace('auto', 'Auto')})`).join(', ')
  const flip = (id: string, yes: boolean) => setPicked((s) => { const next = new Set(s); if (yes) next.add(id); else next.delete(id); return next })
  return (
    <div className="ads-cr-jobs">
      {picked.size > 0 && ticked.length > 0 ? (
        <div className="ads-cr-ticked"><GridToolbar wrap><GridSelectionActions>
          <b>{ticked.length} picked</b><span className="ads-sub">Put on</span>
          {ADS_ROOM_STEPS.map((s) => <Button key={s} size="sm" heldReason={p.held ?? (ticked.some((h) => mayPick(h, s)) ? null : 'None of them has this step now')} onClick={() => p.onMany(ticked, s)}>{WORD[s]}</Button>)}
          <Button size="sm" heldReason={p.held ?? noShelf} onClick={() => p.onArchive(ticked)}><Archive size={13} aria-hidden /> Archive…</Button>
          <Button size="sm" variant="link" onClick={() => setPicked(new Set())}>Clear</Button>
        </GridSelectionActions></GridToolbar></div>
      ) : (
        <GridToolbar wrap count={<><b>{on ? `${n} of ${total}` : total}</b> helpers</>} right={<Button size="sm" variant="primary" onClick={p.onNew}><Plus size={14} aria-hidden /> New rule</Button>}>
          <span className="find"><Input size="sm" type="search" value={f.q} onChange={(e) => set({ q: e.target.value })} leadingIcon={<Search size={14} />} placeholder="Search helpers" aria-label="Search helpers" /></span>
          <FilterBar layout="chips" dimensions={filters} more={{ dimensions: more }} activeCount={active} onClear={clear} />
        </GridToolbar>
      )}
      {ticked.length > 0 && shut.length > 0 && <p className="note"><AlertTriangle size={13} aria-hidden /> <span>Auto is closed for {shut.length} of them: {noShut}{shut.length > 2 ? ' and more' : ''}. {shut.length === 1 ? 'It stays as it is' : 'They stay as they are'}.</span></p>}
      {jobs.map((job) => {
        const claudeJob = job === 'claude', mine = groups.find((g) => g.job === job)?.rows ?? [], all = whole.find((g) => g.job === job)?.rows ?? [], days = room.jobs.find((j) => j.job === job)?.days ?? null
        return (
          <JobRow key={job} job={job} open={on || open.has(job)} onToggle={() => setOpen((s) => { const next = new Set(s); if (next.has(job)) next.delete(job); else next.add(job); return next })}
            steps={claudeJob ? claude.flatMap((l) => l.tools.map((t) => claudeNow(t, p.claudeHeld))) : all.map(now)} days={all.length === room.helpers.filter((h) => h.job === job).length ? days : null} week={claudeJob ? null : all.every((h) => h.week !== null) ? all.reduce((s, h) => s + h.week!, 0) : null}
            waits={all.reduce((s, h) => s + h.waits, 0)} trouble={all.filter((h) => h.trouble).map((h) => TROUBLE[h.trouble!].word)}>
            {claudeJob ? lines.map((l) => (
              <div className="row" key={l.id}><span className="tick" /><span className="nm"><Button variant="link" inline wrap onClick={() => p.onClaude(l)}>{l.name}</Button><em>{plural(l.tools.length, 'kind')} of change</em></span><Tag>Claude</Tag><span className="last">When you ask</span><span className="wk" /><span className="wt" />
                <span className="ads-cr-step"><Button size="sm" onClick={() => p.onClaude(l)}>{claudeSays(l.tools)} <ChevronRight size={13} aria-hidden /></Button></span></div>
            )) : mine.map((h) => <Row key={h.id} h={h} step={stepOf(h)} dirty={h.id in draft} picked={picked.has(h.id)} onPick={(yes) => flip(h.id, yes)} p={p} />)}
          </JobRow>
        )
      })}
      {p.claudeUnread && !claude.length && <p className="note"><AlertTriangle size={13} aria-hidden /> <span>{p.claudeUnread === AI_HIDDEN ? `${AI_HIDDEN}.` : 'What Claude may do could not be read. This does not mean that it does nothing.'}</span></p>}
      {!jobs.length && <EmptyState title="No helper fits" description={`Take a filter away to see all ${total}.`} action={<Button onClick={clear}>Show all</Button>} />}
    </div>
  )
}

function JobRow({ job, open, onToggle, steps, days, week, waits, trouble, children }: { job: AdsRoomJob; open: boolean; onToggle: () => void; steps: readonly AdsRoomStep[]; days: readonly number[] | null; week: number | null; waits: number; trouble: readonly string[]; children: ReactNode }) {
  const j = JOB[job], Icon = ICON[job]
  return (
    <section className="job" data-open={open} aria-label={j.name}>
      <div className="top">
        <Button variant="quiet" block className="tog" aria-expanded={open} onClick={onToggle}>{open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}<span className="ic"><Icon size={17} aria-hidden /></span><span className="nm"><b>{j.name}</b><em>{j.says}</em></span></Button>
        <Mix steps={steps} />
        <span className="ch">{week === null ? <em>{job === 'claude' ? '' : 'Not known'}</em> : <><b>{count(week)}</b><em>{week === 1 ? 'change' : 'changes'}, 7 days</em></>}</span>
        <span className="sp">{days && days.some((d) => d > 0) && <Sparkline values={[...days]} label={`${j.name}, changes each day`} shape="line" domain={[0, null]} width={92} height={26} />}</span>
        <span className="wt">{trouble.length > 0 && <Tag tone="danger">{trouble.length === 1 ? trouble[0] : `${trouble.length} with trouble`}</Tag>}{waits > 0 && <Waits n={waits} href={asksHref(null, job)} of={j.name} />}</span>
        {j.href ? <AdsLink className="ads-link go" href={j.href}>Open <ArrowRight size={12} aria-hidden /></AdsLink> : <span className="go" />}
      </div>
      {open && <div className="rows">{children}</div>}
    </section>
  )
}

function Row({ h, step, dirty, picked, onPick, p }: { h: AdsRoomHelper; step: AdsRoomStep; dirty: boolean; picked: boolean; onPick: (yes: boolean) => void; p: HelpersProps }) {
  const under = underName(h, p.room.campaigns, !!p.room[h.channel]?.stopped), name = nameOf(h), windowed = /^(rule|ebay|engine):/.test(h.id), can = h.steps.length > 0
  return (
    <div className="row" data-on={picked}>
      <span className="tick">{can && <Checkbox checked={picked} aria-label={`Pick ${name}`} onChange={(e) => onPick(e.target.checked)} />}</span>
      <span className="nm">{windowed ? <Button variant="link" inline wrap onClick={() => p.onOpen(h.id)}>{name}</Button> : h.href ? <AdsLink className="ads-link" href={h.href}>{name}</AdsLink> : <b>{name}</b>}<em>{under.bad ? <span className="bad">{under.words}</span> : under.words}{under.more && <i> · {under.more}</i>}{h.onlyTells && <i> · only tells you</i>}</em></span>
      <Tag tone={h.kind === 'brain' || h.kind === 'nexus' ? 'info' : 'neutral'}>{h.channel === 'ebay' ? `${SHOP.ebay} rule` : KIND[h.kind].one}</Tag>
      <span className="last">{h.kind === 'seen' ? '' : h.lastAt ? whenCap(h.lastAt) : 'Never looked'}</span>
      <span className="wk">{h.week === null ? 'Not known' : h.week ? plural(h.week, 'change') : ''}</span>
      <span className="wt">{h.trouble && <Tooltip label={TROUBLE[h.trouble].says} portal><span className="ads-warn" tabIndex={0}><AlertTriangle size={12} aria-hidden /> {TROUBLE[h.trouble].word}</span></Tooltip>}{h.waits > 0 && <Waits n={h.waits} href={asksHref(h, h.job)} of={name} />}{h.ready && !dirty && <Tag tone="positive">Ready for Auto</Tag>}{dirty && <Tag tone="warning">Not saved</Tag>}</span>
      <StepCell h={h} step={step} onStep={(s) => p.onStep(h, s)} held={p.held} room={p.room} />
    </div>
  )
}
