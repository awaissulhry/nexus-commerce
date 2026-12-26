'use client'

/** At most three decisions: the questions of the rules with the most money in them. A yes and a no here are the same as in Suggestions. */
import { useMemo, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import type { AdsTodayAsk, AdsTodayAsks } from '@nexus/shared/ads-today'
import { Button } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Card } from '../../_parts/Card'
import { useStopClock } from '../../_parts/stopChange'
import { stopAll } from '../../_parts/press'
import { SaidTag } from '../../_parts/SaidTag'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { plural } from '../../_today/values'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { byMoney, monthWords, nameWords, noYesWords, once, shopName, whereWords, whyWords, yesDoes } from '../../suggestions/ask'
import { answer, sayYes, type Told } from '../../suggestions/send'
import { goesAtOnce } from '../../suggestions/YesBar'

type Said = { what: 'yes' | 'no'; told: Told }
const SUGGESTIONS = '/marketing/ads/suggestions'
/** The biggest ones of both shops that a yes can answer from here. Pure. */
export const topThree = (all: readonly AdsTodayAsk[]): AdsTodayAsk[] => [...once(all).lines].filter((a) => !noYesWords(a)).sort(byMoney).slice(0, 3)
/** The same decisions after an answer. `t.fresh`: it moved, so its new numbers stand there; the others stay as they were read. Pure. */
export const withFresh = (asks: readonly AdsTodayAsk[], id: string, t: Told): AdsTodayAsk[] => asks.map((a) => (a.id === id && t.fresh ? t.fresh : a))
/** Another question stands where one stood: the one that was read since takes its place. Pure. */
export const withRead = (asks: readonly AdsTodayAsk[], read: readonly AdsTodayAsk[], again: ReadonlySet<string>): AdsTodayAsk[] => asks.map((a) => (again.has(a.id) ? read.find((r) => r.id === a.id) ?? a : a))
export function Decisions({ amazon, ebay, held }: { amazon: boolean; ebay: boolean; held: string | null }) {
  const rules = useRead<AdsTodayAsks>(amazon ? 'today/questions?from=rule&view=waiting' : null), shop = useRead<AdsTodayAsks>(ebay ? 'today/questions?from=ebay&view=waiting' : null), [said, setSaid] = useState<Readonly<Record<string, Said>>>({}), [busy, setBusy] = useState<string | null>(null), [kept, setKept] = useState<AdsTodayAsk[] | null>(null), [other, setOther] = useState<ReadonlySet<string>>(new Set())
  const all = useMemo(() => [...(rules.data?.items ?? []), ...(shop.data?.items ?? [])], [rules.data, shop.data]), ready = (!amazon || rules.data || rules.error) && (!ebay || shop.data || shop.error), asks = kept ? withRead(kept, all, other) : topThree(all), now = useStopClock(Object.values(said).flatMap((s) => s.told.queued ?? [])), left = asks.filter((a) => !said[a.id]?.told.ok).length
  // Questions that this person cannot answer here (their money is hidden, a yes is closed) still wait: "nothing to decide" would not be true.
  const shut = asks.length ? 0 : once(all).lines.length
  const say = async (a: AdsTodayAsk, what: 'yes' | 'no') => { setKept(asks); setBusy(a.id); const t = (what === 'yes' ? await sayYes([a], () => null) : await answer('no', [a])).get(a.id) ?? { ok: false, words: 'Nexus did not answer' }; setKept(withFresh(asks, a.id, t)); if (t.read || t.fresh) setOther((o) => { const n = new Set(o); if (t.read) n.add(a.id); else n.delete(a.id); return n }); if (t.read) { void rules.again(); void shop.again() } setSaid((s) => ({ ...s, [a.id]: { what, told: t } })); setBusy(null) }
  const back = async (a: AdsTodayAsk, s: Said) => {
    setBusy(a.id)
    const out = s.what === 'no' ? (await answer('again', [a])).get(a.id) ?? null : s.told.queued ? [...(await stopAll([s.told.queued])).values()][0] ?? null : null
    if (out?.ok) setSaid((x) => { const { [a.id]: _gone, ...rest } = x; return rest }); else setSaid((x) => ({ ...x, [a.id]: { ...s, told: { ...s.told, queued: undefined, words: out?.words ?? 'It was not taken back' } } })); setBusy(null)
  }
  const bad = [rules.error && !rules.data ? 'Amazon' : null, shop.error && !shop.data ? 'eBay' : null].filter((x): x is string => !!x)
  return (
    <Card title={!ready ? 'Decisions for you' : left ? `${plural(left, 'decision')} for you` : asks.length ? 'All decided. Have a good week' : bad.length ? 'Decisions for you' : shut ? `${plural(shut, 'question')} ${shut === 1 ? 'waits' : 'wait'}` : 'Nothing to decide'} sub={!ready ? 'Reading…' : left ? 'Never more than three. All other questions wait in Suggestions.' : asks.length ? 'Nexus does the rest.' : bad.length ? undefined : shut ? 'You cannot say yes to them from here. Suggestions says why for each one.' : 'No question waits for you now.'} right={<AdsLink className="ads-link" href={SUGGESTIONS}>All questions</AdsLink>}>
      {bad.length > 0 && <NotRead what={`The questions of ${bad.join(' and ')}`} onRetry={() => { void rules.again(); void shop.again() }}>They still wait in Suggestions.</NotRead>}
      {asks.map((a, i) => { const s = said[a.id], money = monthWords(a), why = whyWords(a), stop = s?.told.queued && s.told.queued.stopAt > now; return (
        <article key={a.id}><b><span>{i + 1}</span><span className="ads-l-ask">{nameWords(a)}: {yesDoes(a, null)}</span></b>
          {!s?.told.ok && <p>{[whereWords(a), why, money && `${money.sum} ${money.under}`].filter(Boolean).join('. ')}</p>}{s && !s.told.ok && <p className="ads-l-bad" role="alert">{s.told.fresh ? `${s.told.words}. These are the new numbers: look, and say yes again.` : `Not done. ${s.told.words}${s.told.read ? '. It is read again: look what stands here, and say yes again.' : ''}`}</p>}{!s?.told.ok && goesAtOnce(a) && <p className="ads-sub">A yes goes to {shopName(a)} at once, and nothing can stop it.</p>}
          <div className="ads-row tight">{s?.told.ok ? <><SaidTag ok quiet={s.what === 'no'} words={s.what === 'yes' ? `Yes. ${s.told.words}` : 'No, saved'} />{(s.what === 'no' || stop) && <Button size="xs" disabled={busy === a.id} onClick={() => void back(a, s)}><Undo2 size={12} aria-hidden /> {s.what === 'no' ? 'Take back' : 'Stop'}</Button>}</>
            : <><Button size="sm" variant="primary" disabled={!!busy} heldReason={held ?? undefined} onClick={() => void say(a, 'yes')}><Swap icon={<Check size={13} aria-hidden />} now={busy === a.id ? 'One moment…' : 'Yes'} all={['Yes', 'One moment…']} /></Button><Button size="sm" disabled={!!busy} heldReason={held ?? undefined} onClick={() => void say(a, 'no')}>No</Button><AdsLink className="ads-link" href={`${SUGGESTIONS}?open=${encodeURIComponent(a.id)}`}>Look</AdsLink></>}</div>
        </article>) })}
    </Card>
  )
}
