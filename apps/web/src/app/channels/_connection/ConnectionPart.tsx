'use client'

/** The connection of one account: the sign-in and its keys with their ends, name and colour, what Nexus may do, the markets, the calls. */
import { useState } from 'react'
import { Check, CircleAlert, Clock, KeyRound, Pencil, RefreshCw, RotateCcw, Share2, Star, TriangleAlert, Unplug } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Disclosure, KeyValue, Modal } from '@/design-system/components'
import { Button, ColorSwatchPicker, Input, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { AppSecretsCard } from '@/app/settings/channels/AppSecretsCard'
import { AssignAccountProfileDialog } from '@/app/settings/channels/AssignAccountProfileDialog'
import { useAccounts } from '@/app/settings/channels/channels-data'
import { EbayQuarantinePanel } from '@/app/settings/channels/EbayQuarantinePanel'
import { ShareAccountDialog } from '@/app/settings/channels/ShareAccountDialog'
import { GoogleAccountsCard } from '@/app/settings/channels/[type]/GoogleAccountsCard'
import { MetaConnectionCards } from '@/app/settings/channels/[type]/MetaConnectionCards'
import { ShopifyShadowReportCard } from '@/app/settings/channels/[type]/ShopifyShadowReportCard'
import Link from '@/lib/workspaces/Link'
import { WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { get, send, useRead } from '../_lib/api'
import type { ConnectionView, DeskAccount, KeyView } from '../_lib/types'
import { accountTitle, agoWords, clock, count, dateWords, dayWords, leftWords, momentWords } from '../_lib/words'
import { DisconnectWindow } from './DisconnectWindow'
import { MarketsCard } from './MarketsCard'
import { MessagesCard } from './MessagesCard'
import s from './connection.module.css'

function Key({ k, now, action }: { k: KeyView; now: Date; action?: React.ReactNode }) {
  const end = k.endsAt ? new Date(k.endsAt) : null, since = k.since ? new Date(k.since) : null
  const left = end ? end.getTime() - now.getTime() : 0
  const of = end && since && end > since ? end.getTime() - since.getTime() : 0
  return (
    <div className={s.key}>
      <span className={s.two}><b>{k.name}</b><small>{k.what}</small></span>
      <span className={s.keyEnd}>
        {k.tone === 'bad' ? <Pill tone="danger" dot>{end ? `Ended ${momentWords(end, now)}` : 'Ended'}</Pill>
          : end ? <span>until <b>{left < 2 * 86_400_000 ? `${dayWords(end, now)} ${clock(end)}` : dateWords(end)}</b></span> : <b>{k.id === 'signIn' ? 'No end date' : 'Not known'}</b>}
        {end && left > 0 && (of > 0
          ? <StageBar variant="meter" size="sm" label={`Time left of ${k.name}`} max={of} segments={[{ id: 'left', label: 'left', value: Math.max(0, left), tone: k.tone === 'warn' ? 'warn' : 'good' }]} words={leftWords(end, now)} wordsText={leftWords(end, now)} />
          : <small className={s.muted}>{leftWords(end, now)}</small>)}
      </span>
      {action}
    </div>
  )
}

const secondsWords = (ms: number | null) => (ms === null ? 'Not known' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`)

/** More rights than this (Shopify has about 90) are no list for a person: the missing ones first, a few of them, and ONE button, because one sign-in adds them all. */
const FEW = 8
function Rights({ rights, channelName, held, onSignIn }: { rights: ConnectionView['rights']; channelName: string; held: string | null; onSignIn: () => void }) {
  const [all, setAll] = useState(false)
  const missing = rights.filter((r) => !r.has).length, many = rights.length > FEW
  // Three or more missing: one button for all, not the same button on each line.
  const one = many || missing > 2
  const sorted = many ? [...rights].sort((a, b) => Number(a.has) - Number(b.has)) : rights, shown = many && !all ? sorted.slice(0, FEW) : sorted
  return (
    <section className={`${s.card} ${s.rightsCard}`} aria-label="Rights">
      <header><h3>What Nexus may do</h3>{rights.length > 0 && <span className={s.muted}>{rights.length - missing} of {rights.length}</span>}</header>
      {rights.length === 0 ? <p className={s.quiet}>{channelName} gives rights to the app of Nexus, not to each sign-in. Nexus cannot list them here.</p> : (
        <ul className={s.rights} data-many={many || undefined}>
          {shown.map((r) => <li key={r.words} data-ok={r.has} title={r.scopes.join(', ')}>{r.has ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}<span>{r.words}</span>{!r.has && !one && <Button size="sm" heldReason={held} onClick={onSignIn}>Add this right</Button>}</li>)}
        </ul>
      )}
      {one && (
        <div className={s.rightsFoot}>
          {missing > 0 && <Button size="sm" heldReason={held} onClick={onSignIn}>{missing === 1 ? 'Add this right' : `Add ${missing} rights`}</Button>}
          {many && <Button size="sm" variant="link" onClick={() => setAll((v) => !v)}>{all ? 'Show less' : `and ${rights.length - FEW} more`}</Button>}
        </div>
      )}
      {missing > 0 && <p className={s.note}>{missing > 1 ? 'One sign-in adds all of them.' : 'You add it by signing in again.'}</p>}
    </section>
  )
}

export function ConnectionPart({ account, buttons, held, waiting, onSignIn, onChanged, onDone, onFailed }: {
  account: DeskAccount; /** Test and Sign in again, on a phone. */ buttons: React.ReactNode; held: string | null; /** Changes that wait for it; null = not known. */ waiting: number | null; onSignIn: () => void; onChanged: () => void
  onDone: (words: string, back?: () => Promise<string | null>) => void; onFailed: (words: string) => void
}) {
  const ads = account.kind === 'ads'
  const read = useRead<ConnectionView>(`/channel-desk/accounts/${account.id}/connection`, 60_000)
  // How long after the event at the channel its message came: the same numbers for all accounts of a channel.
  const late = useRead<{ sources: Array<{ source: string; p50Ms: number | null; p95Ms: number | null }> }>(held || ads ? null : '/admin/push-latency?window=24h')
  const { activeProfile } = useProfileScope()
  const [signal, setSignal] = useState(0)
  const full = useAccounts(signal, true, held ? null : activeProfile?.id)
  const row = full.data?.accounts.find((a) => a.id === account.id)
  const others = !!row && !!full.data?.accounts.some((a) => a.id !== row.id && a.channel === row.channel && a.isActive)
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<'disconnect' | 'move' | 'share' | 'main' | null>(null)
  const [noMain, setNoMain] = useState<string | null>(null)
  const [probe, setProbe] = useState<{ ok: boolean; words: string } | null>(null)
  const now = new Date()
  const changed = () => { setSignal((n) => n + 1); void read.reload(); onChanged() }
  const c = read.data
  if (!c) return read.error ? <Banner tone="danger" title="The connection could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner> : <Skeleton height={360} />

  const patch = async (body: Record<string, unknown>, words: string, before: Record<string, unknown>) => {
    setBusy('save')
    const { error } = await send('PATCH', `/accounts/${account.id}`, body)
    setBusy(null); changed()
    if (error) { onFailed(error); return }
    onDone(words, async () => { const back = await send('PATCH', `/accounts/${account.id}`, before); changed(); return back.error })
  }
  const press = async (id: string, path: string, words: string) => {
    setBusy(id)
    const { error } = await send('POST', path)
    setBusy(null); changed()
    if (error) onFailed(error); else onDone(words)
  }
  const rename = () => {
    const next = (name ?? '').trim()
    setName(null)
    if (next && next !== c.account.name) void patch({ accountLabel: next }, `It is called “${next}” now.`, { accountLabel: c.account.name || null })
  }
  const check = async () => {
    setBusy('probe')
    const { data, error } = await get<{ connection?: { tokenOk: boolean }; sampleSearch?: { ok: boolean; error?: string }; recommendation?: string }>('/ebay/diagnostics?marketplaceId=EBAY_IT')
    setBusy(null)
    setProbe(data ? { ok: !!data.sampleSearch?.ok && !!data.connection?.tokenOk, words: data.sampleSearch?.ok ? 'eBay finds categories' : data.recommendation ?? data.sampleSearch?.error ?? 'No good answer' } : { ok: false, words: error })
  }
  // A no stands in the question: a small message is gone before a person has read why.
  const makeMain = async () => {
    setBusy('main'); setNoMain(null)
    const { data, error } = await send<{ before: string | null }>('POST', `/accounts/${account.id}/primary`)
    setBusy(null)
    if (!data) { setNoMain(error); return }
    setOpen(null)
    changed()
    const was = data.before
    onDone(`${accountTitle(account)} is the main account now.`, was && was !== account.id ? async () => { const back = await send('POST', `/accounts/${was}/primary`); changed(); return back.error } : undefined)
  }
  const mainHeld = c.account.isMain && others ? `This is the main account of ${account.channelName}. Make another one the main account first` : null
  const waitFor = (id: string) => (busy === id ? 'One moment…' : held)
  const delay = late.data?.sources?.find((x) => x.source === account.channel && x.p50Ms !== null)
  const mine = !WORKSPACES_ENABLED || activeProfile?.isOwner
  const owner = held ?? (mine ? null : 'Only an owner of the business can do this')
  const quarantine = account.channel === 'EBAY' && !held

  return (
    <div className={s.grid}>
      {buttons && <div className={s.phoneDo}>{buttons}</div>}
      <section className={s.card} aria-label="Sign-in and keys">
        <header><h3><KeyRound size={15} aria-hidden /> Sign-in and keys</h3><span className={s.muted}>{c.checkedAt ? `last check ${agoWords(new Date(c.checkedAt), now)}` : 'not checked yet'}</span></header>
        {c.keys.map((k) => <Key key={k.id} k={k} now={now} action={k.id === 'short' && account.state !== 'SIGN_IN_ENDED' ? <Button size="sm" variant="quiet" heldReason={waitFor('renew') ?? (c.account.managedBy === 'env' ? 'This account uses the keys of the server' : null)} onClick={() => void press('renew', `/cx/connections/${account.id}/refresh`, 'The short key is new.')}><RefreshCw size={12} aria-hidden /> Renew it now</Button> : undefined} />)}
        {c.account.lastError && account.state !== 'OK' && <p className={s.fault} title={c.account.lastError.words}>{account.channelName} says: “{c.account.lastError.words}”</p>}
        <p className={s.note}><Clock size={12} aria-hidden /> Nexus tells you when a sign-in ends: bell, red bar and mail. Before that, the channel shows the day here for 30 days.</p>
      </section>

      <section className={s.card} aria-label="Account">
        <header><h3>Account</h3><span className={s.acts}>{c.account.isMain ? <Tag tone="info">Main account</Tag> : !ads && <Button size="sm" heldReason={waitFor('main')} onClick={() => { setNoMain(null); setOpen('main') }}><Star size={13} aria-hidden /> Make main</Button>}</span></header>
        <div className={s.line} data-edits>
          <span className={s.lab}>Name here</span>
          {name !== null
            ? <Input size="sm" autoFocus aria-label="Name of the account" value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') { e.stopPropagation(); setName(null) } }} />
            : <span className={s.val}>{c.account.name || 'No name yet'} <Button size="sm" variant="quiet" heldReason={waitFor('save')} onClick={() => setName(c.account.name)}><Pencil size={12} aria-hidden /> Rename</Button></span>}
        </div>
        <div className={s.line}><span className={s.lab}>Colour</span><ColorSwatchPicker value={c.account.color} disabled={!!held} onChange={(hex) => void patch({ accountColor: hex }, 'The colour is saved.', { accountColor: c.account.color })} ariaLabel="Colour of the account" /></div>
        {c.account.business && (
          <div className={s.line}><span className={s.lab}>Business</span><span className={s.val}>{c.account.business}
            {WORKSPACES_ENABLED && <> <Button size="sm" variant="quiet" heldReason={owner ?? (row ? null : 'One moment…')} onClick={() => setOpen('move')}>Move</Button> <Button size="sm" variant="quiet" heldReason={owner ?? (row ? null : 'One moment…')} onClick={() => setOpen('share')}><Share2 size={12} aria-hidden /> Share</Button></>}</span></div>
        )}
        <KeyValue columns={2} dense items={[
          { label: `Name at ${account.channelName}`, value: c.account.nameThere ?? 'Not known' },
          { label: 'Connected', value: `${dateWords(new Date(c.account.connectedAt))}${c.account.connectedBy ? `, by ${c.account.connectedBy}` : ''}` },
          ...(ads ? [] : [{ label: 'Listings', value: c.account.listings ? count(c.account.listings) : 'None' }]),
          ...(c.safety ? [{ label: 'Safety switch', value: <span className={s.val}>{c.safety.words} <Button size="sm" variant="quiet" heldReason={c.safety.state === 'on' ? 'Nothing is stopped now' : waitFor('reset')} onClick={() => void press('reset', `/dashboard/circuit-breakers/${account.channel}/reset`, `${account.channelName} sends again.`)}><RotateCcw size={12} aria-hidden /> Reset</Button></span>, hint: 'stops by itself after many errors' }] : []),
        ]} />
      </section>

      <Rights rights={c.rights} channelName={account.channelName} held={held} onSignIn={onSignIn} />

      {!ads && <MarketsCard account={account} markets={c.markets} held={held} onChanged={changed} onDone={onDone} />}
      {ads && <section className={`${s.card} ${s.wide}`} aria-label="Ads">
        <header><h3>Ads</h3></header>
        <p className={s.quiet}>What Nexus reads and changes in this account stands in Advertising, with the switches for live changes.</p>
        <span>{account.channel === 'AMAZON_ADS' ? <Button asChild size="sm"><Link href="/settings/advertising">Open the switches of Amazon Ads</Link></Button> : null}</span>
      </section>}

      <section className={`${s.card} ${s.lone}`} aria-label="Calls">
        <header><h3>Calls, 24 hours</h3></header>
        <KeyValue columns={2} dense items={[
          { label: 'Calls', value: count(c.calls.total), hint: c.calls.total ? `${count(c.calls.failed)} failed, ${((c.calls.failed / c.calls.total) * 100).toFixed(1)} %` : 'no call' },
          { label: 'Slow calls', value: c.calls.slowMs === null ? 'Not known' : `${(c.calls.slowMs / 1000).toFixed(1)} s`, hint: '5 of 100 are slower' },
          { label: 'Room left', value: c.calls.room ? `${count(c.calls.room.left)} of ${count(c.calls.room.of)}` : 'Not known', hint: c.calls.room ? 'at the last call' : `${account.channelName} does not say it` },
          { label: 'Given up', value: count(c.calls.givenUp), hint: c.calls.givenUp ? 'see Problems' : 'all arrived' },
          ...(account.channel === 'EBAY' ? [{ label: 'Category check', value: probe ? (probe.ok ? 'OK' : 'Failed') : <Button size="sm" variant="link" heldReason={waitFor('probe')} onClick={() => void check()}>Check now</Button>, hint: probe?.words ?? 'asks eBay Italy for a category' }] : []),
        ]} />
      </section>

      <MessagesCard account={account} view={c.messages} held={held} comesAfter={delay ? `${secondsWords(delay.p50Ms)}, 5 of 100 after more than ${secondsWords(delay.p95Ms)}` : null} onChanged={changed} onDone={onDone} onFailed={onFailed} />

      {account.channel === 'GOOGLE' && !held && <div className={s.all}><GoogleAccountsCard connectionId={account.id} reloadSignal={signal} onReconnect={onSignIn} /></div>}
      {account.channel === 'META' && !held && <div className={s.all}><MetaConnectionCards connectionId={account.id} reloadSignal={signal} onChanged={changed} /></div>}
      {account.channel === 'SHOPIFY' && !held && <div className={s.all}><Disclosure summary="Orders: compare Nexus with Shopify"><ShopifyShadowReportCard accountId={account.id} /></Disclosure></div>}
      {quarantine && <div className={s.all}><Disclosure summary={<span className={s.sum}><CircleAlert size={13} aria-hidden /> eBay messages without an account</span>}><EbayQuarantinePanel accounts={full.data?.accounts ?? []} loading={full.loading} error={full.error} workspaceId={activeProfile?.id} workspaceName={activeProfile?.name} onAssigned={changed} /></Disclosure></div>}
      {!held && <div className={s.all}><Disclosure summary="App keys of Nexus: end dates, and the keys for Google and Amazon Ads"><AppSecretsCard /></Disclosure></div>}

      <section className={`${s.card} ${s.end}`} aria-label="Disconnect">
        <span><b>Disconnect this account.</b> {mainHeld ? `${mainHeld}. ` : ''}{ads || !c.account.listings ? 'It goes on at the channel, but Nexus does not read or change it.' : `${count(c.account.listings)} listings stay online but get no stock and prices. New orders do not come in.`} You see the full list first.</span>
        <Button variant="danger-outline" heldReason={held ?? mainHeld} onClick={() => setOpen('disconnect')}><Unplug size={14} aria-hidden /> Disconnect</Button>
      </section>
      <Modal open={open === 'main'} onClose={() => setOpen(null)} size="sm" busy={busy === 'main'} title={`Make ${accountTitle(account)} the main account?`}
        footer={<><Button onClick={() => setOpen(null)}>Not now</Button><Button variant="primary" heldReason={waitFor('main')} onClick={() => void makeMain()}><Star size={13} aria-hidden /> Make main</Button></>}>
        <div className={s.ask}>
        {noMain && <Banner tone="danger" title="This did not work">{noMain}</Banner>}
        <p className={s.quiet}>New listings, photos and files that name no shop go to the main account of {account.channelName} from then on. Listings that stand already stay where they are.</p>
        </div>
      </Modal>
      <DisconnectWindow live={c.account.listings} open={open === 'disconnect'} account={account} waiting={waiting} onClose={() => setOpen(null)} onDone={(words) => { onDone(words); changed() }} />
      {open === 'move' && row && activeProfile && <AssignAccountProfileDialog account={row} source={activeProfile} onClose={() => setOpen(null)} onSaved={changed} />}
      {open === 'share' && row && activeProfile && <ShareAccountDialog account={row} source={activeProfile} onClose={() => setOpen(null)} onSaved={changed} />}
    </div>
  )
}
