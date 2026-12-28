'use client'

/** A question that was answered: what became of it at the shop, and the way back. */
import { useEffect, useState } from 'react'
import { ArrowRight, RotateCcw, Undo2 } from 'lucide-react'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Banner, Timeline } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { whenCap } from '../campaigns/_manager/format'
import { NotDone } from '../_parts/NotDone'
import { Swap } from '../_parts/Swap'
import { goBack, lookBefore, lookEbay, type Before, type Left } from '../_today/back'
import { TakeBack } from '../_today/ChangeWindow'
import { DaysGraph } from '../_today/DaysGraph'
import { valueWords } from '../_today/values'
import { byName, byWords, KIND_LABEL, nameWords, shopName, whereWords, whyWords } from './ask'
import { nextFor, SHOP, shopHint } from './cols'
import { askerHref, placeHref } from './links'

export function DoneOne({ a, view, ids, held, onGo, onClose, onAgain, onBack }: { a: AdsTodayAsk; view: string; ids: readonly string[]; held: string | null; onGo: (id: string) => void; onClose: () => void; /** It waits again, or wakes up. */ onAgain: () => void; /** It went back. `left`: a part of it stayed, and why. */ onBack: (left: Left | null) => void }) {
  const [before, setBefore] = useState<Before | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  useEffect(() => { setBefore(null); setBad(null) }, [a.id])
  const d = a.done, plus = a.does === 'place', was = valueWords(d?.from ?? a.now, a.currency, plus), is = valueWords(d?.to ?? a.next, a.currency, plus), failed = d?.shop === 'held' || d?.shop === 'refused', shop = shopName(a), who = askerHref(a), at = placeHref(a), back = d?.back && !d.returned && (!d.back.until || Date.parse(d.back.until) > Date.now()) ? d.back : null
  const ask = async () => { if (!back) return; setBusy(true); setBad(null); const b = await (back.via === 'ebay' ? lookEbay : lookBefore)(back.id); setBusy(false); if (b.ok) setBefore(b); else setBad(b.why) }
  const go = async () => { if (!back) return; setBusy(true); const { why, left } = await goBack({ can: 'back', ...back }); setBusy(false); if (why) setBad(why); else onBack(left) }
  return (
    <DetailModal open onClose={onClose} title={nameWords(a)} subtitle={whereWords(a)} nav={{ ids, current: a.id, onGo, noun: 'answer' }} meta={<><Tag tone="info">{KIND_LABEL[a.kind]}</Tag><Tag>{byWords(a)}</Tag>{view === 'you' && <Tag tone={SHOP[d?.shop ?? 'not_known'].tone}>{SHOP[d?.shop ?? 'not_known'].word}</Tag>}</>}
      actions={<>{who && <Button size="sm" asChild><AdsLink href={who}>{a.by.kind === 'goal' ? 'Open the goal' : 'Open the rule'}</AdsLink></Button>}{at && <Button size="sm" asChild><AdsLink href={at}>Open the campaign</AdsLink></Button>}</>}
      footer={view !== 'you' || failed ? <><span className="ads-sub">{failed ? 'It never arrived. The old value is still there.' : `${nextFor(a, view)}.`}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held ?? (view === 'old' && a.from === 'goal' ? 'It asks again by itself when its goal is on' : null)} onClick={onAgain}><RotateCcw size={14} aria-hidden /> {view === 'quiet' ? 'Wake it up' : 'Ask me again'}</Button></>
        : back ? <><span className="ads-sub">{before ? '' : a.channel === 'ebay' ? 'A change of an eBay rule can go back.' : 'A bid can go back for 24 hours, a budget or a place for 7 days.'} <AdsLink className="ads-link" href={`/marketing/ads/changelog${a.campaign ? `?campaign=${encodeURIComponent(a.campaign.id)}` : ''}`}>See it in the change log</AdsLink></span><span className="ads-grow" />{before && <Button onClick={() => setBefore(null)}>Cancel</Button>}
          <Button variant={before ? 'primary' : 'secondary'} heldReason={held} disabled={busy} onClick={() => void (before ? go() : ask())}><Swap icon={<Undo2 size={14} aria-hidden />} now={busy ? 'One moment…' : before ? (before.together > 1 ? `Yes, take back all ${before.together}` : `Yes, back to ${was}`) : 'Take back…'} all={['One moment…', `Yes, back to ${was}`]} /></Button></>
          : <><span className="ads-sub">{d?.returned ? 'This was taken back.' : d?.shop === 'skipped' ? 'It was right already when you said yes. There is nothing to take back.' : 'This cannot go back with one press any more. Set the value by hand in the campaign.'}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title={/^\d/.test(bad) ? 'Not all of it went back' : 'It did not go back'} words={bad} />}
        <div className="ads-t-big"><span><em>Before</em><b>{was}</b></span><ArrowRight size={20} aria-hidden /><span><em>{failed || view !== 'you' ? 'Wanted' : 'After'}</em><b>{is}</b></span><span className="w"><em>{view === 'you' ? d?.who ?? 'Answered' : 'Answered'}</em><b className="ads-t-when">{whenCap(d?.at ?? a.askedAt)}</b></span></div>
        {failed && <Banner tone={d!.shop === 'held' ? 'warning' : 'danger'} title={d!.shop === 'held' ? 'Nexus held it back: nothing was sent' : 'The shop refused it'}>{shopHint(a) ?? 'No reason was written.'}</Banner>}
        {before && <TakeBack from={was} to={is} together={before.together} over={before.over} ask={false} />}
        {d?.note && <p className="ads-sub">{d.note}</p>}
        <div className="ads-t-split even"><div><h4 className="ads-h">What happened</h4><Timeline label="What happened" steps={[
          { key: 'q', label: `${byName(a)} asked`, tone: 'info', when: whenCap(a.askedAt), detail: whyWords(a) },
          ...(view === 'you' ? [{ key: 'y', label: `${d?.who ?? 'Somebody'} said yes`, tone: 'info' as const, when: whenCap(d?.at) }, { key: 's', label: d?.shop === 'arrived' ? `${shop} took it` : d?.shop === 'on_its_way' ? 'Not there yet' : d?.shop === 'held' ? 'The check of Nexus said no' : d?.shop === 'refused' ? `${shop} refused it` : d?.shop === 'skipped' ? 'Nothing to send' : `No answer of ${shop} is written down`, tone: d?.shop === 'arrived' ? 'success' as const : d?.shop === 'refused' ? 'danger' as const : d?.shop === 'on_its_way' || d?.shop === 'skipped' ? 'info' as const : 'warning' as const, ...(d?.shop === 'on_its_way' ? { at: null } : {}) }, ...(d?.returned ? [{ key: 'b', label: 'Taken back', tone: 'neutral' as const }] : [])]
            : [{ key: 'n', label: view === 'no' ? `${d?.who ?? 'Somebody'} said no` : view === 'quiet' ? `${a.quiet?.by ?? 'Somebody'} put it on quiet` : a.from === 'goal' ? 'Its goal was switched off' : 'It was not true any more', tone: 'neutral' as const, when: d ? whenCap(d.at) : undefined, detail: nextFor(a, view) }]),
        ]} /></div>{a.channel === 'amazon' && a.campaign ? <DaysGraph campaign={a.campaign.id} days={14} /> : <span />}</div>
      </div>
    </DetailModal>
  )
}
