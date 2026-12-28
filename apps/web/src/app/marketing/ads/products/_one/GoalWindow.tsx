'use client'

/** The goal of one product in one market: what the ads may take of a sale. First the look (nothing is saved), then one press; it can be taken back here. */
import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, Checkbox, Spinner } from '@/design-system/primitives'
import { marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { plural } from '../../_today/values'
import { percent } from '../../campaigns/_manager/format'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { strategyApi, type StrategyChangeBody, type StrategyPreview } from '../../rules-automation/control-room/strategy/strategyApi'
import { goalLine, leavesWords, mayLose, NO_TAX, type Limits } from '../../_shared/leaves'
import { NotDone } from '../../_parts/NotDone'
import { isWithoutTax, MAY_LOSE } from '../../_shared/ownNumber'
import { Swap } from '../../_parts/Swap'

/** Why the yes waits. Without the tax nobody can say if the goal loses money: it needs the tick. */
export const goalHeld = (look: Pick<StrategyPreview, 'direction' | 'mayRaise'> | null, noTax: boolean, sure: boolean): string | null => (!look ? 'Nexus is still looking' : look.direction === 'same' ? 'It is this already' : look.direction === 'raise' && !look.mayRaise ? 'To let ads cost more needs the right to raise limits' : noTax && !sure ? 'Tick the box first' : null)
/** The target is one group for the server: its kind and the number. Sent as two fields it is refused, and nothing can be saved. */
export const goalBody = (productId: string, market: string, pct: number): StrategyChangeBody => ({ channel: 'AMAZON', market, level: 'product', productId, op: 'set', values: { target: { kind: 'ACOS', pct } }, reason: 'Set on the page of the product' })
const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
export function GoalWindow({ id, name, market, now, leaves, target, onClose, onSaved }: { id: string; name: string; market: string; now: number | null; leaves: Limits; target: number; onClose: () => void; onSaved: (words: string, undo: () => Promise<string | null>) => void }) {
  const [look, setLook] = useState<StrategyPreview | null>(null), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false), [round, setRound] = useState(0), [sure, setSure] = useState(false), noTax = isWithoutTax(leaves)
  const [body] = useState(() => goalBody(id, market, target))
  useEffect(() => { let live = true; setBad(null); strategyApi.preview(body).then((p) => { if (live) setLook(p) }, (e) => { if (live) setBad(why(e)) }); return () => { live = false } }, [body, round])
  const own = look?.shadowedCount ?? 0
  const save = async () => {
    if (!look) return
    setBusy(true); setBad(null)
    try {
      const s = await strategyApi.save({ ...body, expectVersion: look.version.from }); emitAdsChange('ads.guardrail.changed')
      onSaved(`${name} may cost ${percent(target, 0)} of its ad sales in ${marketName(market)} now.`, async () => { try { await strategyApi.save({ ...s.undo, expectVersion: s.version }); emitAdsChange('ads.guardrail.changed'); return null } catch (e) { return why(e) } })
    } catch (e) { setBad(why(e)); setBusy(false) }
  }
  return (
    <Modal open sheet onClose={() => { if (!busy) onClose() }} size="md" title={`New goal for ${name}`} subtitle={`${marketName(market)}, Amazon. Look first, then say yes.`}
      footer={<><span className="ads-grow" /><Button disabled={busy} onClick={onClose}>Not now</Button><Button variant="primary" disabled={busy} heldReason={goalHeld(look, noTax, sure)} onClick={() => void save()}><Check size={14} aria-hidden /> <Swap now={busy ? 'Saving…' : 'Yes, save it'} all={['Saving…', 'Yes, save it']} /></Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-p-cap" data-loss={mayLose(target, leaves) || undefined}><div><em>Ads may take</em><span>{now !== null && now !== target && <s>{percent(now, 0)}</s>} <b>{percent(target, 0)} of a sale</b></span></div><p>{leavesWords(leaves)} {goalLine(target, leaves)}</p></div>
        {noTax && <><p className="ads-check warn"><span><b>{NO_TAX}.</b> This is a number of your own.</span></p><Checkbox checked={sure} disabled={busy} onChange={(e) => setSure(e.target.checked)} label={MAY_LOSE} /></>}
        {bad && look && <NotDone title="Not saved" words={bad} />}
        {!look && (bad ? <NotRead what="What it would change" onRetry={() => setRound((n) => n + 1)}>{bad}</NotRead> : <p className="ads-check"><Spinner size={14} /> <span>Nexus looks at what it would change…</span></p>)}
        {look && <><p className="ads-check"><span><b>{plural(look.affects.campaigns, 'campaign')}</b> {look.affects.campaigns === 1 ? 'follows' : 'follow'} it. No bid jumps: the helpers that you allowed go there in small steps.</span></p>
          {own > 0 && <p className="ads-check warn"><span><b>{plural(own, 'campaign')} {own === 1 ? 'has a goal' : 'have a goal'} of {own === 1 ? 'its' : 'their'} own</b> and {own === 1 ? 'keeps' : 'keep'} it.</span></p>}{(look.warnings ?? []).map((w) => <p key={w} className="ads-check warn"><span>{w}</span></p>)}</>}
      </div>
    </Modal>
  )
}
