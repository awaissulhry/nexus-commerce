'use client'

/** Under the list: one yes, no or quiet for all ticked questions, then what became of them and their one Stop. */
import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, Undo2, VolumeX } from 'lucide-react'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Menu, Modal, type MenuItemDef } from '@/design-system/components'
import { BulkActionBar } from '@/design-system/patterns'
import { Button, Checkbox } from '@/design-system/primitives'
import { secondsLeft, waitWords } from '../_parts/stopTime'
import { Swap } from '../_parts/Swap'
import { changedSaid } from '../_shared/shown'
import { allInTest, isInTest, type TestMode } from '../_today/testMode'
import { sumWords } from '../_today/values'
import { monthWords, nameWords, nextWords, noYesWords, stepWords, whereWords } from './ask'
import type { Questions } from './useQuestions'

/** eBay takes a change at once: nothing can stop it. */
export const goesAtOnce = (a: AdsTodayAsk): boolean => a.atOnce || a.channel === 'ebay'
const sums = (all: readonly AdsTodayAsk[], way: 'less' | 'more') => sumWords(all.filter((a) => a.money?.way === way).map((a) => ({ cents: a.money!.cents, currency: a.currency })))

/** What they are worth together. A sum that nobody counted, or that was taken out for this person, is left away: it is not zero. Pure. */
export const worth = (all: readonly AdsTodayAsk[]): string[] => (all.some((a) => a.noYes === 'no_money') ? [] : (['less', 'more'] as const).flatMap((way) => (all.some((a) => a.money?.way === way && a.money.cents > 0) ? [way === 'less' ? `about ${sums(all, way)} a month less waste` : `up to ${sums(all, way)} a month more for what sells`] : [])))

export function YesBar({ s, picked, of, heldYes, held, test, onYes, onNo, quiet, onStop, onUndo, onGood }: {
  s: Questions; picked: readonly AdsTodayAsk[]; /** How many wait in this list. */ of: number; heldYes: string | null; held: string | null; test: TestMode
  onYes: (asks: AdsTodayAsk[]) => void; onNo: () => void; quiet: MenuItemDef[]; onStop: () => void; onUndo: () => void; onGood: () => void
}) {
  const can = picked.filter((a) => !noYesWords(a)), [look, setLook] = useState(false), busy = !!s.busy
  if (s.big) {
    const { say, ids } = s.big, ok = ids.filter((id) => s.told.get(id)?.ok), moved = ids.filter((id) => s.told.get(id)?.fresh).length, bad = ids.length - ok.length, wait = s.canStop.filter((w) => ids.includes(w.id)), allTest = allInTest(test, ok.flatMap((id) => s.kept.get(id) ?? [])), once = say === 'yes' ? ok.filter((id) => { const a = s.kept.get(id); return a && goesAtOnce(a) && !isInTest(test, a.channel) }).length : 0
    const words = !ok.length ? 'could not be done' : say === 'no' ? 'times no, saved. Nothing goes to the shop.' : say === 'quiet' ? 'on quiet now. You find them under “Quiet”.' : allTest ? 'saved. Test mode: nothing goes to the shop.'
      : `${ok.length === 1 ? 'is on its' : 'are on their'} way.${wait.length ? ` You can stop ${wait.length < ok.length ? `${wait.length} of them` : wait.length === 1 ? 'it' : 'them'} for ${waitWords(secondsLeft(Math.max(...wait.map((w) => w.stopAt)), s.now))}.` : ' You can take them back later, under “Done by you”.'}`
    return (
      <div className="ads-t-yesbar"><BulkActionBar count={ok.length || bad} noun={words}>
        {once > 0 && <span className="ads-sub">{once} went to eBay at once.</span>}{moved > 0 && <span className="ads-t-bad">{changedSaid(moved, ids.length)}: the new numbers stand in the list</span>}{bad > moved && ok.length > 0 && <span className="ads-t-bad">{bad - moved} not done</span>}
        {wait.length > 0 && <Button disabled={busy} onClick={onStop}><Swap icon={<Undo2 size={14} aria-hidden />} now={s.busy === 'stop' ? 'Stopping…' : wait.length === 1 ? 'Stop it' : 'Stop them'} all={['Stopping…']} /></Button>}
        {say !== 'yes' && ok.length > 0 && <Button disabled={busy} onClick={onUndo}><Swap icon={<Undo2 size={14} aria-hidden />} now={s.busy === 'again' ? 'One moment…' : 'Undo'} all={['One moment…']} /></Button>}
        <Button variant="primary" disabled={s.busy === 'stop'} onClick={onGood}>{bad > 0 ? 'See what was not done' : 'Good'}</Button>
      </BulkActionBar></div>
    )
  }
  if (!picked.length) return null
  return (
    <div className="ads-t-yesbar">
      <BulkActionBar count={picked.length} noun={[`of ${of} picked`, ...worth(picked)].join(' · ')}>
        <Menu align="right" triggerProps={{ className: 'nds-btn', disabled: busy || !!held }} label={<><VolumeX size={14} aria-hidden /> Quiet</>} items={quiet} />
        <Button heldReason={held} disabled={busy} onClick={onNo}>No to {picked.length}</Button>
        <Button variant="primary" disabled={busy} heldReason={heldYes ?? (can.length ? null : 'None of these has a yes')} onClick={() => (can.some(goesAtOnce) ? setLook(true) : onYes(can))}><Swap icon={<Check size={14} aria-hidden />} now={s.busy === 'yes' ? 'Sending…' : `Yes to ${can.length}`} all={['Sending…', `Yes to ${of}`]} /></Button>
      </BulkActionBar>
      {look && <BigYes asks={can} onClose={() => setLook(false)} onYes={(asks) => { setLook(false); onYes(asks) }} />}
    </div>
  )
}

/** Before a yes to many with eBay among them: what can be stopped is ticked, what goes at once is not. */
export function BigYes({ asks, onClose, onYes, extra }: { asks: readonly AdsTodayAsk[]; onClose: () => void; onYes: (asks: AdsTodayAsk[]) => void; extra?: ReactNode }) {
  const slow = asks.filter((a) => !goesAtOnce(a)), quick = asks.filter(goesAtOnce), [on, setOn] = useState<ReadonlySet<string>>(new Set()), chosen = [...slow, ...quick.filter((a) => on.has(a.id))], all = quick.every((a) => on.has(a.id))
  const step = (a: AdsTodayAsk) => { const s = stepWords(a, null); return s ? <>{s.now} <ArrowRight size={12} aria-label="to" /> {s.next}</> : nextWords(a, null) }
  const flip = (ids: readonly string[], put: boolean) => setOn((s) => { const n = new Set(s); for (const id of ids) { if (put) n.add(id); else n.delete(id) } return n })
  return (
    <Modal open onClose={onClose} size="lg" title={`Yes to ${asks.length}: ${quick.length} of them ${quick.length === 1 ? 'goes' : 'go'} at once`} subtitle="eBay takes a change at once, and nothing can stop it. So those wait here for a tick of their own."
      footer={<><span className="ads-sub">One press{slow.length ? `, one Stop for the ${slow.length} of Amazon` : ''}.</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={chosen.length ? null : 'Tick at least one'} onClick={() => onYes(chosen)}><Swap icon={<Check size={14} aria-hidden />} now={`Yes to ${chosen.length}`} all={[`Yes to ${asks.length}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        {extra}
        {slow.length > 0 && <div><h4 className="ads-h">Amazon: {slow.length}</h4><p className="ads-sub ads-t-words">They wait {waitWords()}. In that time you can stop all of them with one press.</p></div>}
        <div><h4 className="ads-h">eBay: {quick.length}, {quick.length === 1 ? 'goes' : 'go'} at once</h4>
          {quick.length > 1 && <div className="ads-t-words"><Checkbox checked={all} ref={(el) => { if (el) el.indeterminate = !all && quick.some((a) => on.has(a.id)) }} onChange={(e) => flip(quick.map((a) => a.id), e.target.checked)} label={`All ${quick.length}`} /></div>}
          <ul className="ads-t-short words">{quick.map((a) => <li key={a.id}><Checkbox checked={on.has(a.id)} aria-label={`Yes to ${nameWords(a)}`} onChange={(e) => flip([a.id], e.target.checked)} /><span className="nm"><b>{nameWords(a)}</b><em>{whereWords(a)}</em></span><span className="vl"><b>{step(a)}</b>{monthWords(a)?.sum ?? ''}</span></li>)}</ul></div>
      </div>
    </Modal>
  )
}
