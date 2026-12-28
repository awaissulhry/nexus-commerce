'use client'

/** Channels: at the left every account with its state in words, at the right the open one (Problems · Connection · Log). It opens on the worst account. */
import { PageMark } from '@/app/_shared/PageMark'
import { useMemo, useState } from 'react'
import { CircleAlert, CircleCheck, CircleMinus, LogIn, Plus, RefreshCw, Search, TriangleAlert, Zap } from 'lucide-react'
import { Banner, EmptyState, Listbox, MetricStrip, Tabs, useNarrow } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { LiveNote } from '@/design-system/patterns'
import { Button, Input, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { Press } from '../../marketing/content/_parts/Press'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SignInNotice, useSignInFlow } from '../_connect/SignInFlow'
import { ConnectionPart } from '../_connection/ConnectionPart'
import { LogPart } from '../_connection/LogPart'
import { send, useRead } from '../_lib/api'
import type { AccountDetail, DeskAccount, Fact, Tone } from '../_lib/types'
import { accountTitle, agoWords, clock, daysAgo, dayWords, momentWords } from '../_lib/words'
import { ChannelTile } from '../_parts/ChannelTile'
import { DifferentWindow } from '../_parts/DifferentWindow'
import { DESK_EVERY, useDesk } from '../_shell/ChannelsShell'
import { ProblemsPart } from './ProblemsPart'
import s from './channels.module.css'

const ICON: Record<Tone, typeof CircleCheck> = { success: CircleCheck, danger: CircleAlert, warning: TriangleAlert, neutral: CircleMinus }
const PARTS = ['problems', 'connection', 'log'] as const
type Part = (typeof PARTS)[number]
const WORST: Record<DeskAccount['state'], number> = { SIGN_IN_ENDED: 0, PROBLEMS: 1, WEAK: 2, ENDS_SOON: 3, NOT_CHECKED: 4, OK: 5, NOT_CONNECTED: 6 }
export const NO_RIGHT = 'You do not have the right for this. Ask the owner.'

/** The fact as a person reads it: a time becomes "2 min ago" or "07:58, today". */
function factOf(f: Fact, now: Date): { value: string; sub: string } {
  if (!f.at) return { value: f.value, sub: f.sub }
  const at = new Date(f.at)
  if (f.id === 'sent') return { value: agoWords(at, now), sub: f.sub }
  if (f.id === 'order') return { value: clock(at), sub: `${f.sub}, ${daysAgo(at, now) < 2 ? dayWords(at, now).toLowerCase() : dayWords(at, now)}` }
  if (f.id === 'signIn') return { value: f.value, sub: momentWords(at, now) }
  return { value: f.value, sub: `${f.sub} ${momentWords(at, now)}` }
}

export function ChannelsClient() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const narrow = useNarrow()
  const { desk, may } = useDesk()
  const flow = useSignInFlow()
  const { done, failed } = useUndo()
  const [find, setFind] = useState('')
  const [testing, setTesting] = useState(false)
  const [different, setDifferent] = useState(false)

  const accounts = useMemo(() => desk.data?.accounts ?? [], [desk.data])
  const worst = useMemo(() => [...accounts].filter((a) => a.kind === 'shop').sort((a, b) => WORST[a.state] - WORST[b.state] || b.problems - a.problems)[0] ?? accounts[0], [accounts])
  const wanted = params.get('account')
  const missing = desk.data?.toConnect ?? []
  // An old address names only the channel (`?type=google`): its first account, or the place to connect it.
  const type = params.get('type')?.toUpperCase().replace(/-/g, '_') ?? null
  const byType = !wanted && type ? accounts.find((a) => a.channel === type && a.isMain) ?? accounts.find((a) => a.channel === type) : undefined
  const typeToConnect = !wanted && type && !byType ? missing.find((m) => m.channel === type) ?? null : null
  const openChannel = missing.find((m) => wanted === `new:${m.channel}`) ?? typeToConnect
  const open = openChannel ? undefined : accounts.find((a) => a.id === wanted) ?? byType ?? worst
  const asked = params.get('part') as Part
  const part: Part = PARTS.includes(asked) ? asked : 'problems'
  const detail = useRead<AccountDetail>(open ? `/channel-desk/accounts/${open.id}` : null, DESK_EVERY)
  const now = new Date()

  const go = (next: { account?: string; part?: Part }) => {
    const q = new URLSearchParams(params.toString())
    q.delete('type')
    if (next.account ?? open?.id) q.set('account', next.account ?? open!.id)
    if (next.account) { if (!next.part) q.delete('part') }
    if (next.part) { if (next.part === 'problems') q.delete('part'); else q.set('part', next.part) }
    router.replace(q.size ? `${pathname}?${q}` : pathname, { scroll: false })
  }
  const reload = () => { void desk.reload(); void detail.reload() }
  const test = async () => {
    if (!open) return
    setTesting(true)
    const { data, error } = await send<{ success: boolean; error?: string }>('POST', `/cx/connections/${open.id}/heartbeat`)
    setTesting(false)
    reload()
    if (!data) failed(error)
    else if (data.success) done(`${accountTitle(open)} answers. The sign-in is good.`)
    else failed(data.error ?? `${open.channelName} gave no good answer. Look at Log.`)
  }

  const shown = accounts.filter((a) => `${a.channelName} ${a.name}`.toLowerCase().includes(find.trim().toLowerCase()))
  const newOnes = missing.filter((m) => m.channelName.toLowerCase().includes(find.trim().toLowerCase()))
  const adsChannel = (channel: string) => ['AMAZON_ADS', 'GOOGLE', 'META'].includes(channel)
  const groups = [
    { id: 'shop', label: 'Shops and marketplaces', rows: shown.filter((a) => a.kind === 'shop'), empty: newOnes.filter((m) => !adsChannel(m.channel)) },
    { id: 'ads', label: 'Ads', rows: shown.filter((a) => a.kind === 'ads'), empty: newOnes.filter((m) => adsChannel(m.channel)) },
  ]
  const connect = <Button variant="primary" size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={may.connect ? null : NO_RIGHT} onClick={flow.connect}><Plus size={13} aria-hidden /> {narrow ? 'Connect' : 'Connect a channel'}</Button>
  const ended = open?.state === 'SIGN_IN_ENDED'
  const holdAccount = !may.manage ? NO_RIGHT : open?.ownedElsewhere ? 'Another business owns this account. Change it there.' : null
  const buttons = open && <>
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={testing ? 'Asking the channel…' : holdAccount} onClick={() => void test()}><RefreshCw size={13} aria-hidden /> Test</Button>
    {/* On Problems the red card of an ended sign-in has this button; on Connection and Log it stands here. */}
    {(!ended || part !== 'problems') && <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={ended ? 'primary' : undefined} heldReason={holdAccount ?? (flow.busy ? 'A sign-in window is open' : null)} onClick={() => flow.again(open.id)}><LogIn size={13} aria-hidden /> Sign in again</Button>}
  </>
  const facts = detail.data && detail.data.account.id === open?.id ? detail.data.facts : null

  return (
    <AreaPage title="Channels" kind="sheet" actions={<>
      <LiveNote updatedAt={desk.at} live={!desk.error} failed={!!desk.error} reading={desk.reading && !desk.data} onRefresh={reload} pollSeconds={DESK_EVERY / 1000} />
      {connect}
    </>}>
      <GridDensityProvider value="compact">
        <div className={s.split} data-channels-area="" data-channels-fill=""><PageMark is="blue-states" />
          {narrow ? <>
            <div className={s.phoneConnect}>{connect}</div>
            <div className={s.phonePick}>
              <Listbox ariaLabel="Channel" width="100%" value={openChannel ? `new:${openChannel.channel}` : open?.id ?? ''} onChange={(account) => go({ account })}
                options={[...accounts.map((a) => ({ value: a.id, label: `${accountTitle(a)} · ${a.word}` })), ...missing.map((m) => ({ value: `new:${m.channel}`, label: `${m.channelName} · Not connected` }))]} />
            </div>
          </> : (
            <nav className={s.list} aria-label="Channels and accounts">
              <div className={s.find}><Input size="sm" type="search" fieldClassName={s.wide} aria-label="Find a channel" placeholder="Find a channel" leadingIcon={<Search size={13} aria-hidden />} value={find} onChange={(e) => setFind(e.target.value)} /></div>
              {desk.loading && <div className={s.find}><Skeleton height={220} /></div>}
              {groups.map((g) => g.rows.length + g.empty.length > 0 && (
                <section key={g.id} aria-label={g.label}>
                  <h2 className={s.groupName}>{g.label}</h2>
                  {g.rows.map((a) => {
                    const Icon = ICON[a.tone]
                    return (
                      <div key={a.id} className={s.account} data-on={a.id === open?.id || undefined}>
                        <Press aria-current={a.id === open?.id || undefined} onClick={() => go({ account: a.id })}>
                          <span className={s.accountRow}>
                            <ChannelTile channel={a.channel} color={a.color} />
                            <span className={s.accountWords}><span className={s.accountName}><b>{a.channelName}</b> <span>{a.name}</span></span><span className={s.accountSub}>{a.sub}</span></span>
                            <span className={s.state} data-tone={a.tone}><Icon size={14} aria-hidden /> {a.word}</span>
                          </span>
                        </Press>
                      </div>
                    )
                  })}
                  {g.empty.map((m) => (
                    <div key={m.channel} className={s.account} data-on={openChannel?.channel === m.channel || undefined}>
                      <Press aria-current={openChannel?.channel === m.channel || undefined} onClick={() => go({ account: `new:${m.channel}` })}>
                        <span className={s.accountRow}>
                          <ChannelTile channel={m.channel} />
                          <span className={s.accountWords}><span className={s.accountName}><b>{m.channelName}</b></span><span className={s.accountSub}>No data comes in</span></span>
                          <span className={s.state} data-tone="neutral"><CircleMinus size={14} aria-hidden /> Not connected</span>
                        </span>
                      </Press>
                    </div>
                  ))}
                </section>
              ))}
              <p className={s.listFoot}><Zap size={13} aria-hidden /> Nexus checks each sign-in every 15 minutes.</p>
            </nav>
          )}

          <main className={s.open} aria-label={open ? accountTitle(open) : 'Channel'}>
            <div className={s.notice}><SignInNotice /></div>
            {desk.error && !desk.data && <div className={s.body}><Banner tone="danger" title="The channels could not be read" action={<Button size="sm" onClick={() => void desk.reload()}>Try again</Button>}>{desk.error}</Banner></div>}
            {!desk.data && !desk.error && <div className={s.body}><div className={s.skeleton}><Skeleton height={76} /><Skeleton height={320} /></div></div>}
            {openChannel && (
              <div className={s.body}><EmptyState title={`${openChannel.channelName} is not connected`} description="Press Connect. You sign in at the channel, and then choose the accounts here." action={connect} /></div>
            )}
            {open && <>
              <header className={s.head}>
                <ChannelTile channel={open.channel} color={open.color} />
                <h2 className={s.title}>{accountTitle(open)}</h2>
                <Pill tone={open.tone === 'success' ? 'success' : open.tone} dot>{open.word}</Pill>
                {open.isMain && !narrow && <Tag tone="info">Main account</Tag>}
                <span className={s.grow} />
                {!narrow && <span className={s.headActions}>{buttons}</span>}
              </header>
              {narrow
                ? facts && <p className={s.phoneFacts}>{facts.slice(0, 3).map((f) => <span key={f.id}>{f.label} <b data-tone={f.tone}>{factOf(f, now).value}</b></span>)}
                  {facts.some((f) => f.id === 'different' && Number(f.value) > 0) && <Button variant="link" touch onClick={() => setDifferent(true)}>{facts.find((f) => f.id === 'different')!.value} not the same on {open.channelName}</Button>}</p>
                : <div className={s.facts}>{facts ? <MetricStrip size="sm" minTileWidth={112} metrics={facts.map((f) => { const w = factOf(f, now); return { label: f.label, value: <span data-tone={f.tone} className={s.factValue}>{w.value}</span>, hint: w.sub, ...(f.id === 'different' && Number(f.value) > 0 ? { onClick: () => setDifferent(true), title: 'See which, and send our value' } : {}) } })} /> : <Skeleton height={76} />}</div>}
              <DifferentWindow key={open.id} account={open} open={different} others={Math.max(0, Number(facts?.find((f) => f.id === 'different')?.value ?? 0) - (detail.data?.compared ?? 0))} held={!may.send ? NO_RIGHT : ended ? `Sign in to ${open.channelName} first` : null}
                onClose={() => setDifferent(false)} onDone={(words) => { done(words); reload() }} />
              <div className={s.tabs}>
                <Tabs ariaLabel="Parts of this channel" size="sm" active={part} onChange={(id) => go({ part: id as Part })} overflow="scroll"
                  tabs={[{ id: 'problems', label: 'Problems', count: open.problems }, { id: 'connection', label: 'Connection' }, { id: 'log', label: 'Log' }]} />
              </div>
              <div className={s.body}>
                {detail.error && (
                  <div className={s.stale}><Banner tone="danger" title={`${open.channelName} could not be read`} action={<Button size="sm" onClick={() => void detail.reload()}>Try again</Button>}>{detail.at ? `Last good read ${clock(new Date(detail.at))}. ` : ''}{detail.error}</Banner></div>
                )}
                {part === 'problems' && (detail.data ? <ProblemsPart key={open.id} detail={detail.data} may={may} onSignIn={() => flow.again(open.id)} onChanged={reload} onDone={done} onFailed={failed} /> : !detail.error && <Skeleton height={320} />)}
                {part !== 'problems' && !may.manage && <EmptyState title="Only people who may change connections see this" description="You see what goes in and out, and what is wrong. For the sign-in and its keys, ask the owner." />}
                {part === 'connection' && may.manage && <ConnectionPart key={open.id} account={open} buttons={narrow ? buttons : null} held={holdAccount} waiting={detail.data?.waiting.total ?? null} onSignIn={() => flow.again(open.id)} onChanged={reload} onDone={done} onFailed={failed} />}
                {part === 'log' && may.manage && <LogPart key={open.id} account={open} />}
              </div>
            </>}
          </main>
        </div>
      </GridDensityProvider>
    </AreaPage>
  )
}
