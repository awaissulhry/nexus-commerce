'use client'

/** Small windows of the Overview: pause all eBay campaigns, the Monday mail, and the first steps of a new business. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { CirclePause, ExternalLink, Rocket } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { AdsLink, marketName } from '../../_frame'
import { Card } from '../../_parts/Card'
import { euro0, many } from '../../_parts/money/format'
import { Review, type Results } from '../../_parts/money/Review'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Planned } from '../../_parts/Planned'
import { everyLine } from '../../budget-manager/_data/useCamps'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { serverWords } from '../../_shared/serverWords'
import { NEEDS_MONEY } from '../../_shared/whole'

/** The only thing that really stops the cost on eBay: its ads have a rate and no bid, so there is no "very low". Each campaign is asked for itself, at once. */
export function EbayPause({ query, onDone, onClose }: { query: Record<string, string>; onDone: () => void; onClose: () => void }) {
  // Every page of the list, not only the first: "all" is what the person presses. Were there more than the most that is read, it is said.
  const asks = JSON.stringify(query), [got, setGot] = useState<{ lines: AdsManagerCampaignLine[]; all: number } | null>(null), [error, setError] = useState(false), [round, setRound] = useState(0), again = useCallback(() => { setError(false); setRound((n) => n + 1) }, [])
  useEffect(() => { const stop = new AbortController(); everyLine(JSON.parse(asks) as Record<string, string>, stop.signal, { channels: 'ebay', status: 'on,sleeping', sets: 'delivery', fresh: '1' }).then(setGot).catch(() => { if (!stop.signal.aborted) setError(true) }); return () => stop.abort() }, [asks, round])
  const lines = useMemo(() => (got?.lines ?? []).filter((l) => l.channel === 'EBAY'), [got]), over = got ? Math.max(0, got.all - got.lines.length) : 0, [go, setGo] = useState(false), [fixed, setFixed] = useState(lines)
  const each = async (xs: readonly AdsManagerCampaignLine[], action: 'pause' | 'resume', good: Results[string]): Promise<Results> => { const out: Results = {}; for (const l of xs) { const a = await call<{ ok?: boolean; error?: string }>('POST', `../ebay-ads/campaigns/${encodeURIComponent(l.id)}/action`, { action }); out[l.key] = a.ok && a.body?.ok !== false ? good : { ok: false, words: serverWords(a.body?.error ?? a.error, { shop: 'eBay' }) } } emitAdsChange('ads.budget.changed'); onDone(); return out }
  if (go) return <Review size={'xl ads-m-top' as 'xl'} atOnce title={`Pause ${many(fixed.length, 'eBay campaign')}`} saveLabel={`Pause ${fixed.length}`} summary="It goes to eBay at once, one campaign after the other." labels={{ undo: 'Start them again', undoing: 'One moment…' }} changes={fixed.map((l) => ({ id: l.key, where: l.name, what: 'Status', now: 'On', next: 'Paused', note: l.market ? marketName(l.market) : undefined }))} send={() => each(fixed, 'pause', { ok: true, words: 'Paused' })} back={(went) => each(fixed.filter((l) => went.includes(l.key)), 'resume', { ok: true, words: 'On again', verb: 'started again' })} onClose={onClose} />
  return (
    <Modal open onClose={onClose} size="md" title={got ? `Pause ${lines.length === 1 ? 'the eBay campaign' : over ? `${lines.length} of ${lines.length + over} eBay campaigns` : `all ${lines.length} eBay campaigns`}?` : 'Pause the eBay campaigns?'} subtitle="This is the only thing that really stops the cost on eBay." footer={<><span className="ads-grow" /><Button onClick={onClose}>Keep them on</Button><Button variant="danger" heldReason={!got ? 'Reading the campaigns' : lines.length ? null : 'No eBay campaign is on'} onClick={() => { setFixed(lines); setGo(true) }}><CirclePause size={14} aria-hidden /> Pause {many(lines.length, 'campaign')}</Button></>}>
      {error && !got ? <NotRead what="The campaigns" onRetry={again}>They go on.</NotRead> : <div className="ads-col ads-gap">{over > 0 && <Banner tone="warning" title={`${over} more run on`}>So many cannot go in one press. Do it once more after this one.</Banner>}<p style={{ lineHeight: 1.5 }}>Your listings stay for sale, only without an ad. You start the campaigns again when you want: Nexus does not do it alone.</p><p className="ads-sub">Most eBay ads have a rate and no bid, so “very low bids” are not possible there. It is sent at once. 20 seconds to stop it: <Planned why="eBay takes a pause at once; Nexus has no waiting time there yet" /></p>{lines.length > 0 && <p className="ads-sub">{lines.slice(0, 4).map((l) => l.name).join(', ')}{lines.length > 4 ? ` and ${lines.length - 4} more` : ''}.{lines.some((l) => l.numbers.spendCents === undefined) ? '' : ` In 30 days they cost ${euro0(lines.reduce((a, l) => a + (l.numbers.spendCents ?? 0), 0), lines[0]!.currency)}.`}</p>}</div>}
    </Modal>
  )
}

interface Digest { window: { label: string }; gates: { state: 'off' | 'dry-run' | 'live'; recipientCount: number } }
/** Who gets the mail and when is set on the server; here a person sees it, reads the letter and can send one now. */
export function MailWindow({ held, onClose }: { held: string | null; onClose: () => void }) {
  const seesMoney = usePermission('financials.adspend.view'), read = useRead<Digest>('digest/weekly?mode=previous'), g = read.data?.gates, [sure, setSure] = useState(false), [said, setSaid] = useState<{ ok: boolean; title: string; words: string } | null>(null), [busy, setBusy] = useState(false)
  const send = async () => { setBusy(true); const a = await call<{ status?: string; recipients?: string[]; reason?: string; error?: string }>('POST', 'digest/weekly/send', { mode: 'previous' }), s = a.body?.status; setBusy(false); setSure(false); setSaid(a.ok && s === 'SENT' ? { ok: true, title: 'It is sent', words: `To ${many(a.body?.recipients?.length ?? 0, 'person', 'people')}.` } : { ok: false, title: s === 'SKIPPED' || s === 'DRY_RUN' ? 'Nothing was sent' : 'It was not sent', words: s === 'SKIPPED' ? 'No address is set on this server.' : s === 'DRY_RUN' ? 'The letter was made, but mails from Nexus are off on this server.' : a.error || 'The mail server did not take it.' }) }
  return (
    <Modal open onClose={onClose} size="lg" title="Send me this" subtitle="One short letter about the week of your ads, every Monday." footer={<>{seesMoney ? <Button asChild><a href={`${getBackendUrl()}/api/advertising/digest/weekly/preview?mode=previous`} target="_blank" rel="noopener">Look at the letter <ExternalLink size={13} aria-hidden /></a></Button> : <Button heldReason={NEEDS_MONEY}>Look at the letter</Button>}<span className="ads-grow" />{sure ? <><span className="ads-sub">Send it to {many(g?.recipientCount ?? 0, 'person', 'people')} now?</span><Button onClick={() => setSure(false)}>No</Button><Button variant="primary" aria-busy={busy || undefined} heldReason={busy ? 'One moment…' : null} onClick={() => void send()}>Yes, send it</Button></> : <><Button heldReason={held ?? (!g ? 'Reading who gets it' : g.recipientCount ? null : 'No address is set on this server')} onClick={() => setSure(true)}>Send one now…</Button><Button variant="primary" onClick={onClose}>Close</Button></>}</>}>
      <div className="ads-col ads-gap">
        {said && <Banner tone={said.ok ? 'success' : 'warning'} title={said.title}>{said.words}</Banner>}
        {read.error && !g ? <NotRead what="Who gets the letter" onRetry={() => void read.again()}>It goes out as before.</NotRead> : !g ? <ReadingLines rows={3} label="who gets the letter" /> : <>
          {g.state !== 'live' && <Banner tone="warning" title={g.state === 'off' ? 'The letter is off on this server' : 'Mails from Nexus are off on this server'}>{g.state === 'off' ? 'Nobody gets it by itself. An admin turns it on in the settings of the server.' : 'The letter is made each Monday, but nothing is mailed. An admin turns mails on.'} You can read it here at any time.</Banner>}
          <KeyValue columns={2} items={[{ label: 'Goes to', value: g.recipientCount ? many(g.recipientCount, 'person', 'people') : 'Nobody yet' }, { label: 'When', value: g.state === 'live' ? 'Every Monday morning' : 'Not by itself now' }, { label: 'The last week', value: read.data!.window.label }, { label: 'What is in it', value: 'What Nexus did, what waits, budgets, trouble' }] as never} />
          <p className="ads-sub">Other days, other addresses, and what stands in it: <Planned why="The addresses and the day are in the settings of the server today" /></p></>}
      </div>
    </Modal>
  )
}

/** A new business: no numbers yet, so the page shows the way. */
export function StartGuide() {
  const step = (n: number, title: string, sub: string, right: ReactNode) => <Card key={n} step={n} title={title} sub={sub} right={right} />
  return <>
    <Banner tone="info" title="No ads are read yet" icon={<Rocket size={18} aria-hidden />}>Four steps, about 10 minutes. After the first step Nexus reads the last 60 days, and this page fills up by itself.</Banner>
    {step(1, 'Connect Amazon or eBay', 'You sign in at the shop. Nexus only reads until you say more.', <Button variant="primary" asChild><AdsLink href="/channels">Connect</AdsLink></Button>)}
    {step(2, 'Say what your products cost', 'Without the costs we cannot show profit.', <Button asChild><AdsLink href="/pricing?need=NO_COST">Enter costs</AdsLink></Button>)}
    {step(3, 'Set your limits', 'The highest bid, the most money a month, the words that are never blocked.', <Button asChild><AdsLink href="/marketing/ads/settings?tab=limits">Set limits</AdsLink></Button>)}
    {step(4, 'Let Nexus ask you', 'It starts at “Ask me”: every change waits for your yes. Later you can say “Auto”.', <Button asChild><AdsLink href="/marketing/ads/suggestions">See how it asks</AdsLink></Button>)}
  </>
}
