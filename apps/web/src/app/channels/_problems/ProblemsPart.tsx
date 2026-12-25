'use client'

/** What is wrong on this account, put together by cause, each cause with the one button that repairs it; beside it what waits and who changed what. */
import { useState } from 'react'
import { ArrowRight, BellOff, Check, CircleAlert, CircleCheck, ExternalLink, Eye, LogIn, RotateCcw, Send, TriangleAlert } from 'lucide-react'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, EmptyState, Thumbnail } from '@/design-system/components'
import { ChangeValue } from '@/design-system/grid'
import { Button, FilterChip, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { Picture } from '../../marketing/content/_parts/Press'
import { ordersHref } from '../../orders/_lib/ordersRoutes'
import { query, send, useRead } from '../_lib/api'
import { channelsHref } from '../_lib/channelsRoutes'
import type { AccountDetail, ActivityPage, FaultState, ProblemProduct, ProblemsView, ProblemView, SignInCard } from '../_lib/types'
import { agoWords, changeLine, clock, momentWords } from '../_lib/words'
import { SendAgainWindow } from '../_parts/SendAgainWindow'
import { toneOf } from '../_parts/stateTone'
import { FixWindow } from './FixWindow'
import { WhoChanged } from './WhoChanged'
import s from './problems.module.css'

export const DESK_EVERY = 30_000
const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
/** The cell of the product sheet: the listing's own place. */
const productHref = (p: ProblemProduct, channel: string) => (p.productId ? query(`/products/${p.productId}/edit/studio`, { scope: channel, market: p.market === 'GLOBAL' ? null : p.market }) : null)

function Row({ p, channel }: { p: ProblemProduct; channel: string }) {
  const href = productHref(p, channel)
  return (
    <div className={s.row}>
      <Thumbnail src={p.photo} alt="" />
      <span className={s.rowName}>
        {href ? <Link href={href} className={s.link}>{p.name}</Link> : <b>{p.name}</b>}
        <span className={s.muted}>{p.detail}</span>
      </span>
      <span className={s.market}>{p.place}</span>
      <span className={s.change}>
        {p.change && (p.change.from !== null || p.change.to !== null ? <ChangeValue changes={[changeLine(p.change)]} /> : <span className={s.quiet}>{p.change.label}</span>)}
        {p.change?.note && <span className={s.muted}>{p.change.note}</span>}
      </span>
    </div>
  )
}

function Group({ g, channel, accountId, held, onRun, onState }: { g: ProblemView; channel: string; accountId: string; held: { run: string | null; state: string | null }; onRun: () => void; onState: (to: FaultState) => void }) {
  const [all, setAll] = useState(false)
  const full = useRead<ProblemView>(all ? query(`/channel-desk/accounts/${accountId}/problem`, { key: g.key }) : null)
  const Icon = g.tone === 'danger' ? CircleAlert : TriangleAlert
  const rows = all && full.data ? full.data.products : g.products
  const left = g.total - rows.length
  const now = new Date()
  return (
    <section className={s.group} data-tone={g.tone} aria-label={g.title}>
      <header className={s.groupHead}>
        <Icon size={18} aria-hidden className={s.groupIcon} />
        <div className={s.groupWords}>
          <h3>{g.title}</h3>
          <p>{g.why}</p>
          {g.says && <p className={s.words} title={g.says.text}>{g.says.who} says: “{g.says.text}”</p>}
        </div>
        {g.act === 'open' && g.changes > 0
          ? <Button asChild variant="primary"><Link href={query(channelsHref('activity'), { account: accountId, problem: g.key, about: g.title })}><ArrowRight size={14} aria-hidden /> Open {g.changes}</Link></Button>
          : <Button variant="primary" onClick={g.act === 'open' ? () => setAll(true) : onRun} heldReason={held.run ?? (g.act === 'open' && (all || left === 0) ? 'All of them stand here' : null)}>
            {g.act === 'again' ? <Send size={14} aria-hidden /> : <ArrowRight size={14} aria-hidden />} {g.act === 'fix' ? `Fix ${g.total}` : g.act === 'again' ? `Send ${g.sendIds.length} again` : `Open ${g.total}`}
          </Button>}
      </header>
      {rows.map((p, i) => <Row key={p.listingId ?? `${p.productId}${i}`} p={p} channel={channel} />)}
      <footer className={s.groupFoot}>
        {left > 0 && (
          <span className={s.more}>
            {!all && g.faces.map((photo, i) => <span key={i} className={s.mini}><Picture source={{ url: photo }} px={44} /></span>)}
            <Button variant="link" size="sm" heldReason={full.reading ? 'Reading them…' : null} onClick={() => setAll(true)}>and {left} more</Button>
          </span>
        )}
        {all && left === 0 && g.total > g.products.length && <Button variant="link" size="sm" onClick={() => setAll(false)}>Show less</Button>}
        <span className={s.footDo}>
        <span className={s.muted}>{g.state === 'open' ? `Since ${momentWords(new Date(g.since), now)}` : `${g.state === 'muted' ? 'Muted' : 'Solved'}${g.stateBy ? ` by ${g.stateBy}` : ''}${g.stateAt ? `, ${momentWords(new Date(g.stateAt), now)}` : ''}`}</span>
        {g.link && <Button asChild size="sm" variant="quiet"><a href={g.link.href} target="_blank" rel="noreferrer"><ExternalLink size={12} aria-hidden /> {g.link.words}</a></Button>}
        {g.state === 'open' ? <>
          <Button size="sm" variant="quiet" heldReason={held.state} onClick={() => onState('muted')} title="Hide this until it gets bigger"><BellOff size={12} aria-hidden /> Mute</Button>
          <Button size="sm" variant="quiet" heldReason={held.state} onClick={() => onState('solved')} title="You solved it. It opens again if the fault comes back"><Check size={12} aria-hidden /> Solved</Button>
        </> : <Button size="sm" variant="quiet" heldReason={held.state} onClick={() => onState('open')}><Eye size={12} aria-hidden /> Open again</Button>}
        </span>
      </footer>
    </section>
  )
}

function SignInBlock({ card, held, onSignIn }: { card: SignInCard; held: string | null; onSignIn: () => void }) {
  return (
    <section className={s.ended} role="alert" aria-label="Sign-in ended">
      <div className={s.endedWords}>
        <h3><CircleAlert size={22} aria-hidden /> The {card.name} sign-in ended {momentWords(new Date(card.endedAt), new Date()).replace(/ (\d\d:\d\d)$/, ' at $1')}</h3>
        <p>{card.why}</p>
        <span className={s.endedDo}>
          <Button variant="danger" size="lg" heldReason={held} onClick={onSignIn}><LogIn size={16} aria-hidden /> Sign in again</Button>
          <span>Opens {card.name} in a small window. All waiting changes go out by themselves, only the newest price of each product.</span>
        </span>
      </div>
      <dl className={s.waits}>
        {card.effects.map((e) => <div key={e.what}><dt>{e.what}</dt><dd><b>{e.title}</b><span>{e.words}</span></dd></div>)}
      </dl>
    </section>
  )
}

/** On an account without a problem: the proof that it works. */
function LastRows({ accountId, name }: { accountId: string; name: string }) {
  const { data } = useRead<ActivityPage>(query('/channel-desk/activity', { account: accountId, hours: 24 * 30, pageSize: 6 }), DESK_EVERY)
  if (!data || data.rows.length === 0) return data ? <p className={s.note}>Nothing went to {name} or came from it in the last 30 days.</p> : null
  return (
    <section className={s.card} aria-label="Last in and out">
      <header className={s.cardHead}><h3>Last in and out</h3><Link className={s.link} href={query(channelsHref('activity'), { account: accountId })}>All in Activity</Link></header>
      {data.rows.map((r) => (
        <div key={`${r.kind}${r.id}`} className={s.lastRow}>
          <span className={s.muted} title={momentWords(new Date(r.at), new Date())}>{clock(new Date(r.at))}</span>
          <span className={s.rowName}><b>{r.title}</b><span className={s.muted}>{r.detail}</span></span>
          {r.what.change ? <ChangeValue changes={[changeLine({ label: r.what.change.kind === 'price' ? 'Price' : 'Stock', from: r.what.change.from, to: r.what.change.to, currency: r.what.change.currency })]} /> : <span className={s.quiet}>{r.what.words}</span>}
          <Pill tone={toneOf(r)} dot size="sm">{r.word}</Pill>
        </div>
      ))}
    </section>
  )
}

export function ProblemsPart({ detail, may, onSignIn, onChanged, onDone, onFailed }: {
  detail: AccountDetail; may: { send: boolean; fix: boolean; connect: boolean; history: boolean }; onSignIn: () => void; onChanged: () => void
  onDone: (words: string, back?: () => Promise<string | null>) => void; onFailed: (words: string) => void
}) {
  const { account, waiting, signIn } = detail
  const [view, setView] = useState<FaultState>('open')
  const path = (state: FaultState) => query(`/channel-desk/accounts/${account.id}/problems`, { state })
  const read = useRead<ProblemsView>(path(view), DESK_EVERY)
  const [fix, setFix] = useState<ProblemView | null>(null)
  const [again, setAgain] = useState<{ ids: string[] } | null>(null)
  const counts = read.data?.counts
  const changed = () => { void read.reload(); onChanged() }
  const setState = async (g: ProblemView, to: FaultState) => {
    // At once on the screen; the server answers the state it had, and that is what Undo puts back.
    read.set((v) => ({ counts: { ...v.counts, [g.state]: Math.max(0, v.counts[g.state] - 1), [to]: v.counts[to] + 1 }, groups: v.groups.filter((x) => x.key !== g.key) }))
    const put = (state: FaultState) => send<{ was: FaultState }>('POST', '/channel-desk/problems/state', { accountId: account.id, key: g.key, to: state })
    const { data, error } = await put(to)
    changed()
    if (!data) { onFailed(error); return }
    onDone(to === 'open' ? 'It stands on the list again.' : `${to === 'muted' ? 'Muted' : 'Solved'}: ${g.title}.`, async () => { const back = await put(data.was); changed(); return back.error })
  }
  const name = account.channelName
  const ended = account.state === 'SIGN_IN_ENDED'
  const away = account.ordersNotTaken ?? 0
  return (
    <div className={s.cols}>
      <div className={s.main}>
        {signIn && <SignInBlock card={signIn} held={may.connect ? null : NO_RIGHT} onSignIn={onSignIn} />}
        <div className={s.chips} role="group" aria-label="Which problems">
          <FilterChip pressed={view === 'open'} count={counts?.open} onClick={() => setView('open')}>To solve</FilterChip>
          <FilterChip pressed={view === 'muted'} count={counts?.muted} onClick={() => setView('muted')}>Muted</FilterChip>
          <FilterChip pressed={view === 'solved'} count={counts?.solved} onClick={() => setView('solved')}>Solved, 7 days</FilterChip>
          <span className={s.grow} />
          <Link className={s.link} href={query(channelsHref('activity'), { account: account.id })}>All raw logs</Link>
        </div>
        {read.error && <Banner tone="danger" title={`${name} could not be read`} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.at ? `Last good read ${clock(new Date(read.at))}. ` : ''}{read.error}</Banner>}
        {away > 0 && view === 'open' && (
          <Banner tone="danger" title={away === 1 ? `Nexus could not read 1 order of ${name}` : `Nexus could not read ${away} orders of ${name}`} action={<Button asChild variant="primary" size="sm"><Link href={ordersHref('needs')}>Open Orders</Link></Button>}>
            {away === 1 ? 'It stands in Orders, Needs you, with its reason. This leaves when the order is in.' : 'They stand in Orders, Needs you, each with its reason. This leaves when the orders are in.'}
          </Banner>
        )}
        {read.loading && !read.error && <><Skeleton height={150} /><Skeleton height={150} /></>}
        {read.data?.groups.map((g) => (
          <Group
            key={g.key} g={g} channel={account.channel} accountId={account.id}
            held={{ run: g.act === 'open' ? null : ended ? `Sign in to ${name} first` : (g.act === 'fix' ? may.fix : may.send) ? null : NO_RIGHT, state: may.send ? null : NO_RIGHT }}
            onRun={() => { if (g.act === 'fix') setFix(g); else setAgain({ ids: g.sendIds }) }}
            onState={(to) => void setState(g, to)}
          />
        ))}
        {read.data && read.data.groups.length === 0 && (
          <div className={s.empty}><EmptyState
            icon={<CircleCheck size={20} aria-hidden />} title={view === 'open' ? (ended || away ? 'No other problem' : `${name} is all right`) : 'Nothing here'}
            description={view === 'open' ? <>No product is stopped and nothing was refused.<br />{detail.lastGoodAt ? `Last good send ${agoWords(new Date(detail.lastGoodAt), new Date())}.` : 'Nothing was sent yet.'} {detail.checkedAt ? `Sign-in checked ${agoWords(new Date(detail.checkedAt), new Date())}.` : 'The sign-in was not checked yet.'}</> : undefined} /></div>
        )}
        {view === 'open' && (read.data?.groups.length ?? 2) < 2 && <LastRows accountId={account.id} name={name} />}
      </div>
      <aside className={s.side}>
        <section className={s.card} aria-label="Changes that wait">
          <header className={s.cardHead}><h3>{waiting.total === 0 ? 'Nothing waits' : `${waiting.total} ${waiting.total === 1 ? 'change waits' : 'changes wait'}`}</h3><Link className={s.link} href={query(channelsHref('activity'), { account: account.id, kind: 'push', state: 'wait', hours: 24 * 30 })}>See them</Link></header>
          {waiting.total > 0 ? <>
            <BarList label="Waiting changes by kind" format={(v) => String(v)} items={[{ id: 's', label: 'Stock', value: waiting.stock }, { id: 'p', label: 'Prices', value: waiting.price }, { id: 't', label: 'Texts and photos', value: waiting.other }]} />
            <p className={s.note} data-tone={waiting.stopped ? 'danger' : undefined}>{waiting.stopped && <RotateCcw size={12} aria-hidden />} {waiting.words}</p>
          </> : <p className={s.note}>Everything is sent.</p>}
        </section>
        {may.history && <WhoChanged channel={account.channel} accountId={account.id} onDone={onDone} onFailed={onFailed} onChanged={onChanged} />}
      </aside>
      <FixWindow accountId={account.id} problem={fix} onClose={() => { setFix(null); changed() }} onDone={(words) => { onDone(words); changed() }} />
      <SendAgainWindow ask={again} onClose={() => setAgain(null)} onDone={(words) => { onDone(words); changed() }} onFailed={onFailed} />
    </div>
  )
}
