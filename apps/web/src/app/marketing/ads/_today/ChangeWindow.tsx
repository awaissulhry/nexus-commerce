'use client'

/** One change: from what to what, why, its way to the shop, and the way back. In Suggestions ("Done by itself") and in the Change log. */
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, Undo2 } from 'lucide-react'
import type { AdsTodayChange } from '@nexus/shared/ads-today'
import { NotDone } from '../_parts/NotDone'
import { Banner, KeyValue, Timeline } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { whenCap } from '../campaigns/_manager/format'
import { Swap } from '../_parts/Swap'
import { Planned } from '../_parts/Planned'
import { campaignPage } from '../_shared/campaignPage'
import { askMeToo, drift, goBack, lookBefore, lookEbay, stopIt, type Before } from './back'
import { beforeAfter, errorOf, factsOf, failed, HELP, helpWords, MAKER, makerName, mayAgain, noteLines, shopOf, thinOf, titleOf, underOf, WENT, whyOf } from './change'
import { DaysGraph } from './DaysGraph'
import './today.css'

/** Where the thing behind a change is set: its rule, plan or goal. */
const RULES = '/marketing/ads/rules-automation'
export function makerHref(c: Pick<AdsTodayChange, 'maker' | 'makerId' | 'channel'>): string | null {
  if (c.channel === 'ebay' && c.maker === 'rule') return '/marketing/ads/ebay/automation'
  return c.maker === 'rule' ? (c.makerId ? `${RULES}/automations?rule=${encodeURIComponent(c.makerId)}` : `${RULES}/automations`) : c.maker === 'plan' ? `${RULES}/dayparting` : c.maker === 'schedule' ? `${RULES}/budget` : c.maker === 'budget' ? '/marketing/ads/budget-manager' : c.maker === 'goal' ? `/marketing/ads/ai-advertising${c.makerId ? `?plan=${encodeURIComponent(c.makerId)}` : ''}` : c.maker === 'brain' ? `${RULES}/bid` : null
}
export const campaignHref = (c: { campaign: { id: string } | null; channel: 'amazon' | 'ebay' }): string | null => (c.campaign ? campaignPage(c.channel, c.campaign.id) : null)

/** Before something goes back: how many go together, and a rule on Auto may do it again. */
export function TakeBack({ from, to, together, over, rule, whole, moved, ask, setAsk }: { /** It goes over what a sale leaves for ads now, in words (`overWords`). */ over?: string | null; from: string; to: string; /** All that go back, this one too. */ together: number; /** What did it alone, by name: it may do it again. */ rule?: string | null; /** Opened from the look itself: there is no "this one". */ whole?: boolean; /** Changed again since then: these stay. */ moved?: number; ask: boolean; /** None: its step is not set from here. */ setAsk?: (v: boolean) => void }) {
  const many = together > 1 || whole
  return (
    <div className="ads-col">
      <Banner tone="info" title={whole ? `${together} changes go back` : many ? `${together} changes go back: this one and ${together - 1} more of the same look` : from ? `It goes back from ${to} to ${from}` : 'It goes back to what it was before'}>{many ? <>A look goes back as a whole, so that no half of it stays. {moved ? `${moved} of them were changed again since then: those stay as they are. ` : 'What was changed again since then stays as it is. '}</> : 'Only when the value at the shop is still the one that was sent, so nothing of yours is written over. '}<Planned>20 seconds to stop it: </Planned></Banner>
      {over && <Banner tone="warning" title="Over what a sale leaves">{over}</Banner>}
      {rule && <Banner tone="warning" title={`“${rule}” may do it again`}>When it runs alone, it can make the same change once more at its next look.{setAsk && <div className="ads-t-asktoo"><Checkbox checked={ask} onChange={(e) => setAsk(e.target.checked)} label="Set the rule to Ask me too" /></div>}</Banner>}
    </div>
  )
}

export interface WentBack { n: number; rule: string | null; asks: boolean; note?: string }
export function ChangeWindow({ c, ids, onGo, onClose, onDone, held, onRun }: { c: AdsTodayChange; ids: readonly string[]; onGo: (id: string) => void; onClose: () => void; /** Something went back or was stopped: read again. */ onDone: (what: WentBack | null, words: string) => void; /** Why nothing can be changed now. */ held: string | null; onRun?: (c: AdsTodayChange) => void }) {
  const [before, setBefore] = useState<Before | null>(null), [sure, setSure] = useState(false), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  useEffect(() => { setBefore(null); setSure(false); setAsk(false); setBad(null) }, [c.id])
  const [was, is] = beforeAfter(c), went = WENT[c.went], shop = shopOf(c), rule = mayAgain(c) ? makerName(c) : null, thin = thinOf(c), facts = factsOf(c), error = errorOf(c), note = c.went === 'note', [, more] = note ? noteLines(c) : ['', ''], reached = c.went === 'arrived' || c.went === 'not_known' || c.went === 'nexus' || c.went === 'changed_there'
  const yes = c.before == null ? 'Yes, take it back' : `Yes, back to ${was}`
  const act = async (work: () => Promise<string | null>, good: () => void) => { setBusy(true); setBad(null); const why = await work(); setBusy(false); if (why) setBad(why); else good() }
  const lateBack = c.back.can === 'back' && c.back.until ? Date.parse(c.back.until) < Date.now() : false
  const askBack = async () => { if (c.back.can !== 'back') return; setBusy(true); const b = await (c.back.via === 'ebay' ? lookEbay : lookBefore)(c.back.id); setBusy(false); setBefore(b); if (b.ok) setSure(true); else setBad(b.why) }
  const doBack = () => { let left: string | null = null; void act(async () => { const r = await goBack(c.back as Extract<AdsTodayChange['back'], { can: 'back' }>); left = r.left?.words ?? null; return r.why }, () => { const done = async () => { const no = ask && c.makerId ? await askMeToo(c.makerId) : null, note = [left && `${left}.`, no && `The rule was not set to Ask me: ${no}`].filter(Boolean).join(' '); onDone({ n: before?.together ?? 1, rule, asks: ask && !no, ...(note ? { note } : {}) }, 'back') }; void done() }) }
  const foot: ReactNode = c.back.can === 'keep' ? <>
    <span className="ads-sub">Until you choose, no rule should touch this value.</span><span className="ads-grow" />
    <Button heldReason={held} disabled={busy} onClick={() => void act(() => drift((c.back as { id: string }).id, false), () => onDone(null, is === 'Gone' ? 'It stays without an ad: that is the wish of Nexus now too.' : 'Nexus works on from the value at eBay now.'))}>{is === 'Gone' ? 'Leave it without an ad' : `Keep ${is}`}</Button>
    <Button variant="primary" heldReason={held} disabled={busy} onClick={() => void act(() => drift((c.back as { id: string }).id, true), () => onDone(null, is === 'Gone' ? 'The ad is back.' : 'The value of Nexus is at eBay again.'))}><Undo2 size={14} aria-hidden /> {is === 'Gone' ? 'Put the ad back' : `Put ${was} back`}</Button></>
    : c.back.can === 'stop' ? <><span className="ads-sub">It has not left yet.</span><span className="ads-grow" /><Button variant="primary" heldReason={held} disabled={busy} onClick={() => void act(async () => (await stopIt([(c.back as { id: string }).id])).words, () => onDone(null, 'Stopped before it was sent. The old value stays at the shop.'))}><Swap now={busy ? 'Stopping…' : 'Stop it before it is sent'} all={['Stopping…']} /></Button></>
      : c.back.can === 'back' && !lateBack ? <>
        <span className="ads-sub">{sure ? '' : c.channel === 'ebay' ? 'A change of an eBay rule can go back.' : 'A bid can go back for 24 hours, a budget or a place for 7 days.'}</span><span className="ads-grow" />
        {sure && <Button onClick={() => setSure(false)}>Cancel</Button>}
        <Button variant={sure ? 'primary' : 'secondary'} heldReason={held} disabled={busy} onClick={() => void (sure ? doBack() : askBack())}><Swap icon={<Undo2 size={14} aria-hidden />} now={busy ? 'One moment…' : sure ? (before && before.together > 1 ? `Yes, take back all ${before.together}` : yes) : 'Take back…'} all={['One moment…', yes]} /></Button></>
        : <><span className="ads-sub">{c.back.can === 'done' ? 'This was taken back.' : note ? '' : !reached ? 'Nothing was sent, so there is nothing to take back.' : lateBack ? 'Too late to take it back with one press. Set the value by hand in the campaign.' : (c.back.can === 'no' && whyNot(c.back.why)) || 'It has no way back here. Set the value by hand.'}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>
  const href = campaignHref(c), maker = makerHref(c)
  return (
    <DetailModal open onClose={onClose} title={titleOf(c)} subtitle={underOf(c)} nav={{ ids, current: c.id, onGo, noun: 'change' }}
      meta={<><Tag tone="info">{MAKER[c.maker]}{c.by ? `: ${c.by}` : ''}</Tag>{!note && <Tag>{shop}{c.market ? ` ${marketName(c.market)}` : ''}</Tag>}{!note && <Tag tone={went.tone}>{went.word}</Tag>}</>}
      actions={<>{maker && <Button size="sm" asChild><AdsLink href={maker}>{c.maker === 'plan' ? 'Open the plan' : c.maker === 'goal' ? 'Open the goal' : c.maker === 'budget' ? 'Open the Budget Manager' : 'Open the rule'}</AdsLink></Button>}{href && <Button size="sm" asChild><AdsLink href={href}>Open the campaign</AdsLink></Button>}</>}
      footer={foot}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title={/^\d/.test(bad) ? 'Not all of it is done' : 'It was not done'} words={bad} />}
        {!note && <div className="ads-t-big"><span><em>Before</em><b>{was}</b></span><ArrowRight size={20} aria-hidden /><span><em>{reached ? 'After' : 'Wanted'}</em><b>{is}</b></span>{c.help ? <span className="w"><em>{helpWords(c.help) ?? 'Judged after a week'}</em><b>{c.help.v === 'better' ? 'It got better' : c.help.v === 'worse' ? 'It got worse' : c.help.v === 'same' ? 'No change' : 'Too few clicks to say'}</b></span> : <span className="w"><em>When</em><b className="ads-t-when">{whenCap(c.at)}</b></span>}</div>}
        {c.went === 'refused' && <Banner tone="danger" title="The shop refused this change">{error || 'The shop gave no reason.'} The old value is still there. <Planned>Send it again: </Planned></Banner>}
        {c.went === 'held' && <Banner tone="warning" title="Nexus held it back: nothing was sent">{error || 'A limit of yours, or the check before each change, said no.'} This is not a no of the shop.</Banner>}
        {c.went === 'not_known' && <Banner tone="warning" title="Not known if it arrived">{error || 'Nobody wrote down what the shop answered.'} The next compare with the shop tells it.</Banner>}
        {(c.went === 'stopped' || c.went === 'replaced' || c.went === 'test') && <Banner tone="neutral" title={`${went.says}.`}>{error || (c.went === 'test' ? 'This line shows what would have been sent.' : 'The old value is still at the shop.')}</Banner>}
        {c.went === 'changed_there' && <Banner tone="warning" title="The shop and Nexus do not say the same">{is === 'Gone' ? 'Nexus had an ad on this listing. Somebody took it away at the shop. “Leave it” makes that your wish.' : `Nexus had ${was}. Somebody changed it at the shop to ${is}. “Keep” makes it your wish, and Nexus works on from there.`} Nobody told Nexus when: the time here is when Nexus set its value.</Banner>}
        {thin && <Banner tone="warning" title="This rests on few numbers">{thin}. A few more can change the picture.</Banner>}
        {sure && before && <TakeBack from={c.before == null ? '' : was} to={is} together={before.together} over={before.over} rule={rule} ask={ask} setAsk={c.maker === 'rule' && c.makerId && c.channel === 'amazon' ? setAsk : undefined} />}
        {note ? <p className="ads-t-words">{more || 'No more words.'}</p> : <div className="ads-t-split even">
          <div className="ads-col ads-gap">
            <div><h4 className="ads-h">Why</h4><p className="ads-t-words">{whyOf(c) || 'No reason was written.'}</p></div>
            {facts.length > 0 ? <KeyValue columns={2} items={facts} /> : mayAgain(c) && <p className="ads-sub">Its maker wrote no numbers down.</p>}
            <Timeline label="Its way" steps={wayOf(c, error)} />
            {c.count > 1 && <p className="ads-sub">{c.count} changes of the same kind, made at the same minute, stand in this one line.{onRun && ' '}{onRun && <Button size="xs" variant="link" onClick={() => onRun(c)}>See each one</Button>}</p>}
          </div>
          {c.channel === 'amazon' && c.campaign ? <DaysGraph campaign={c.campaign.id} days={14} until={new Date(Date.parse(c.at) + 7 * 86_400_000).toISOString()} /> : <span />}
        </div>}
      </div>
    </DetailModal>
  )
}
const whyNot = (w: string): string => (/^Already/i.test(w) ? 'This was taken back.' : w)
function wayOf(c: AdsTodayChange, error: string): Parameters<typeof Timeline>[0]['steps'] {
  const shop = shopOf(c), first = { key: 'a', label: c.maker === 'you' ? `${c.by ?? 'Somebody'} changed it` : c.maker === 'shop' ? `Changed at ${shop}, not in Nexus` : `${makerName(c)} decided it`, tone: 'info' as const, when: whenCap(c.at) }
  const last = { arrived: { label: `${shop} took it`, tone: 'success' as const }, on_its_way: { label: 'Waits, or is being sent', tone: 'info' as const, at: null }, held: { label: 'The check of Nexus said no', tone: 'warning' as const }, refused: { label: `${shop} refused it${c.tries && c.tries > 1 ? `, ${c.tries} times` : ''}`, tone: 'danger' as const, detail: error || undefined }, stopped: { label: 'Stopped before it was sent', tone: 'neutral' as const }, replaced: { label: 'A newer change came', tone: 'neutral' as const }, not_known: { label: `No answer of ${shop} is written down`, tone: 'warning' as const }, test: { label: 'Test mode: not sent', tone: 'neutral' as const }, nexus: { label: 'Kept in Nexus', tone: 'success' as const }, changed_there: { label: 'Nexus saw it at the next compare', tone: 'warning' as const }, note: { label: '', tone: 'neutral' as const } }[c.went]
  return [first, { key: 'b', ...last }, ...(c.help ? [{ key: 'c', label: `Did it help? ${HELP[c.help.v].word}`, tone: c.help.v === 'worse' ? 'warning' as const : 'success' as const, when: 'a week later', detail: helpWords(c.help) ?? undefined }] : mayAgain(c) && !failed(c) && c.channel === 'amazon' && /^(bid|budget|place)/.test(c.what) ? [{ key: 'c', label: 'Did it help?', tone: 'neutral' as const, at: null, when: 'known after a week' }] : [])]
}
