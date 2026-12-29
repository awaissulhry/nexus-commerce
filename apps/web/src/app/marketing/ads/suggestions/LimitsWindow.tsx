'use client'

/**
 * The limits of a kind, and the step of each of its rules. The bid limits of a market hold for every bid that Nexus writes (the
 * write gate): they are changed in one place, the Ads settings, and here they are only shown, with how many questions are over them.
 * The other numbers stand in each rule. A step is saved at once, as on the page of the rules; "Auto" opens its own look first.
 */
import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { AdsLimitRow, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import type { AdsTodayAsk, AdsTodayKind, AdsTodayKindLine, AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { Field } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { NotRead } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { Planned } from '../_parts/Planned'
import { serverWords } from '../_shared/serverWords'
import { CHANGE_NEEDS_MONEY, NEEDS_MONEY } from '../_shared/whole'
import { bidOf, shownOf } from '../settings/limitWords'
import { StepIs, StepPick, stepWord } from '../_today/Step'
import { KIND_LABEL } from './ask'
import { KIND_PAGE, ruleOf } from './links'
import { saveStep } from './step'
import { limitsOf, stepsWords } from './Steps'
import { plainWords } from '../_shared/serverWords'
import { NotDone } from '../_parts/NotDone'

const SETTINGS = '/marketing/ads/settings?tab=limits'
interface Cut { clamped: number; higher?: number }
/** Why some questions over the highest bid stay as they are. `higher`: a limit of their product allows it; `counted`: of a goal or an idea. Pure. */
export function stayWords(higher: number, counted: number): string {
  const n = higher + counted, all = [higher ? `${n === higher ? 'a' : `${higher}: a`} limit of the product allows more` : '', counted ? `${n === counted ? 'a' : `${counted}: a`} goal or an idea counts its bid anew, and the limit holds when it is sent` : ''].filter(Boolean)
  return n ? `${n} ${n === 1 ? 'stays' : 'stay'} over it: ${all.join('; ')}.` : ''
}

export function LimitsWindow({ kind, onKind, kinds, error, onRetry, asks, held, onClose, onAuto, onSaid, onChanged }: {
  kind: AdsTodayKind; onKind: (k: AdsTodayKind) => void; kinds: readonly AdsTodayKindLine[] | null; error: string | null; onRetry: () => void
  /** The questions that wait: how many are over a limit. */ asks: readonly AdsTodayAsk[]
  held: string | null; onClose: () => void; onAuto: (r: AdsTodayRule, kind: AdsTodayKind) => void; onSaid: (words: string, bad?: boolean) => void; onChanged: () => void
}) {
  const k = kinds?.find((x) => x.kind === kind) ?? null
  const limits = useRead<AdsLimitsAnswer>('/advertising/ads-settings/limits'), state = useRead<{ defaultTargetAcosPct?: number | null }>('/advertising/automation/state'), [goal, setGoal] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [no, setNo] = useState<string | null>(null)
  // A number that is missing is hidden from this person; one that is null was never set.
  const pct = state.data?.defaultTargetAcosPct, hidden = !!state.data && pct === undefined, was = pct == null ? '' : String(pct), typed = goal ?? was, bad = typed.trim() !== '' && !(Number.isInteger(Number(typed)) && Number(typed) >= 1 && Number(typed) <= 500), dirty = goal !== null && goal.trim() !== was
  const rows = (limits.data?.rows ?? []).filter((x) => x.level === 'MARKET'), over = (x: AdsLimitRow, only: 'all' | 'counted' = 'all') => { const top = bidOf(x, 'hi')?.value; return top == null ? 0 : asks.filter((a) => a.kind === 'bid' && a.channel === 'amazon' && a.market === x.market && a.next?.unit === 'money' && Number(a.next.v) > top && (only === 'all' || a.from !== 'rule')).length }

  const send = async (method: string, path: string, body?: Record<string, unknown>) => { const r = await post({ method, path: `/api/advertising/${path}`, ...(body ? { body } : {}) }), b = r.body as { error?: string }; return r.status < 300 || (method === 'DELETE' && r.status === 404) ? null : serverWords(b.error, { status: r.status }) }
  const save = async () => {
    setBusy('save'); setNo(null)
    try { const why = await send('POST', 'automation/default-target-acos', { pct: typed.trim() === '' ? null : Number(typed) }); if (why) { setNo(why); return } state.again(); setGoal(null); onSaid('The goal is saved. It counts from the next change on.'); onChanged() }
    catch { setNo('No answer from Nexus. Look at the goal again before you save once more') } finally { setBusy(null) }
  }
  // How many the button can cut is counted by the one that cuts them: a product can have a limit of its own, and only the questions of rules are cut.
  const [can, setCan] = useState<Cut | null>(null), counted = asks.filter((a) => a.from !== 'rule').length ? rows.reduce((n, x) => n + over(x, 'counted'), 0) : 0
  const ask = async (dryRun: boolean): Promise<Cut | string> => { const r = await post({ method: 'POST', path: '/api/advertising/suggestions/enforce-max-bid', body: dryRun ? { dryRun: true } : {} }), b = r.body as unknown as Cut & { error?: string }; return r.status < 300 && typeof b.clamped === 'number' ? b : serverWords(b.error, { status: r.status }) }
  useEffect(() => { if (kind !== 'bid' || held) return; let on = true; ask(true).then((r) => { if (on) setCan(typeof r === 'string' ? null : r) }, () => {}); return () => { on = false } }, [kind, held, asks]) // eslint-disable-line react-hooks/exhaustive-deps
  const cut = async () => {
    setBusy('cut'); setNo(null)
    try { const r = await ask(false); if (typeof r === 'string') setNo(r); else { setCan({ ...r, clamped: 0 }); onSaid(`${r.clamped} cut to the highest bid. ${stayWords(r.higher ?? 0, counted)}`.trim()); onChanged() } } catch { setNo('No answer from Nexus') } finally { setBusy(null) }
  }
  const step = async (r: AdsTodayRule, next: AdsTodayStep) => {
    if (next === 'AUTO') { onAuto(r, kind); return }
    setBusy(r.id); setNo(null)
    const why = await saveStep(r, next)
    setBusy(null)
    if (why) setNo(`“${r.name}”: ${why}`); else { onSaid(`“${r.name}” is on ${stepWord(next)} now.`); onChanged() }
  }
  const page = KIND_PAGE[kind], many = can?.clamped ?? 0, stay = stayWords(can?.higher ?? 0, counted)
  return (
    <DetailModal open fixedHeight onClose={onClose} title="Limits and rules" subtitle="How far Nexus may go with each kind of change. A person can always go further by hand." activeTab={kind} onTabChange={(t) => { setNo(null); onKind(t as AdsTodayKind) }} tabs={(Object.keys(KIND_LABEL) as AdsTodayKind[]).map((id) => ({ id, label: KIND_LABEL[id] }))}
      footer={kind === 'bid' ? <><span className="ads-sub">A limit works for all rules, goals and the Brain, from the next change on.</span><span className="ads-grow" /><Button onClick={onClose}>{dirty ? 'Cancel' : 'Close'}</Button><Button variant="primary" heldReason={held ?? (hidden ? CHANGE_NEEDS_MONEY : bad ? 'The number is not right yet' : dirty ? null : 'Nothing is changed')} disabled={busy === 'save'} onClick={() => void save()}><Swap now={busy === 'save' ? 'Saving…' : 'Save'} all={['Saving…']} /></Button></> : <><span className="ads-sub">A step is saved as soon as you pick it. Each change is in the change log.</span><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="ads-col ads-gap">
        {no && <NotDone title="Not saved" words={no} />}
        <div className="ads-row"><h4 className="ads-h">{KIND_LABEL[kind]}: how far may Nexus go?</h4>{k && <><StepIs step={k.step} /><span className="ads-sub">{stepsWords(k)}</span></>}<span className="ads-grow" /><Planned>One step for all of them: </Planned></div>
        {kind === 'bid' && <>
          <div className="ads-t-four">
            <Field label="Goal for the ACoS" hint={state.error && !state.data ? 'Could not be read' : hidden ? NEEDS_MONEY : 'When a campaign has none of its own'} error={bad ? 'A whole number from 1 to 500' : undefined}><Input suffix="%" inputMode="numeric" maxLength={3} value={typed} onChange={(e) => setGoal(e.target.value)} disabled={!!held || hidden || !state.data} placeholder={!state.data ? '…' : hidden ? '–' : 'None'} /></Field>
            <Field label="Biggest step, most changes a day" hint="Each rule has its own"><span className="ads-t-stepis">{k ? limitsOf(k).filter((x) => /step|changes/.test(x)).map((x) => x.replace(/^Biggest step /, '').replace(/^Most changes a day /, '')).join(' · ') || 'No limit in a rule' : '…'}</span></Field>
            <Field label="Live bids over a limit" hint="They stay as they are"><span className="ads-t-stepis"><Planned>Pull them down</Planned></span></Field>
          </div>
          {limits.error && !limits.data ? <NotRead what="The bid limits" onRetry={() => limits.again()}>They hold as before. {limits.error}</NotRead> : !limits.data ? <Skeleton height={140} /> : <Table narrow label="Bid limits by market" columns={['Market', 'Lowest bid', 'Highest bid', 'Waiting questions over it', '']} widths={['22%', '17%', '17%', '26%', '18%']} align={[undefined, 'right', 'right', undefined, 'right']} rows={rows.map((x) => { const n = over(x), low = shownOf(x, 'lo'), high = shownOf(x, 'hi')
            return { id: x.id, cells: [<b key="b">{marketName(x.market)}</b>, low.words, high.words, n ? <Tag key="n" tone="warning">{n} over it</Tag> : <span key="n" className="ads-sub">{high.words === 'Not set' ? 'No limit' : high.words === 'Hidden' ? '–' : 'None'}</span>, <Button key="c" size="sm" asChild><AdsLink href={`${SETTINGS}&open=${x.id}`} aria-label={`Change the limits of ${marketName(x.market)}`}>Change…</AdsLink></Button>] } })} />}
          <div className="ads-row"><span className="ads-sub">Bids that are live now are not pulled in. Questions of rules that wait can be cut to your highest bid.{stay && ` ${stay}`}</span>{many > 0 && <Button size="sm" heldReason={held} disabled={busy === 'cut'} onClick={() => void cut()}><Swap now={busy === 'cut' ? 'Cutting…' : `Cut ${many} to the highest bid`} all={['Cutting…']} /></Button>}</div>
          <p className="ads-sub">A product, a category or a campaign may have its own limits, then those count. All of them stand in <AdsLink className="ads-link" href={SETTINGS}>Ads settings, Limits</AdsLink>.</p>
        </>}
        {kind !== 'bid' && kind !== 'ai' && kind !== 'other' && k && <p className="ads-sub">{limitsOf(k).length ? <><b>The limits of its rules:</b> {limitsOf(k).join(' · ')}. </> : ''}Each rule has its own limits: open the rule to change them. <Planned>One limit for all rules: </Planned></p>}
        {kind === 'block' && <p className="ads-sub">No rule may block one of your protected words. The list stands on <AdsLink className="ads-link" href={`${KIND_PAGE.block!.href}?protected=1`}>Negative targeting</AdsLink>.</p>}
        {kind === 'ai' && <p className="ads-sub">Each goal has its own ACoS goal, lowest and highest bid, and money a day. Change them in the goal. A goal can change bids and budgets. For anything else it only writes an idea: then there is No and Quiet, but no Yes.</p>}
        {kind === 'other' && <p className="ads-sub">Claude and the helpers may only ask. What they may ask for stands in Approvals.</p>}
        <h4 className="ads-h">The {kind === 'ai' ? 'goals' : 'rules'} behind it</h4>
        {error ? <NotRead what="The rules" onRetry={onRetry}>This does not mean that none runs. {error}</NotRead> : !k ? <Skeleton height={160} /> : !k.rules.length ? <p className="ads-sub">There is none yet.</p>
          : <Table narrow label="Rules" columns={['Rule', 'You said, 30 days', 'How far', 'Auto']} widths={['34%', '20%', '170px', undefined]} align={[undefined, undefined, undefined, undefined]} rows={k.rules.map((r) => {
            const href = ruleOf(kind, { id: r.id, ebay: r.channel === 'ebay', goal: r.from === 'goal' })
            return { id: r.id, cells: [
              <span key="b" className="ads-two-line"><b>{href ? <AdsLink className="ads-link" href={href}>{r.name}</AdsLink> : r.name}</b><em>{r.channel === 'ebay' ? 'eBay' : r.from === 'goal' ? 'AI goal' : 'Amazon'}{r.alone7d ? ` · ${r.alone7d} done alone, 7 days` : ''}</em></span>,
              r.yes + r.no ? `${r.yes} yes, ${r.no} no` : <span key="y" className="ads-muted">Nothing yet</span>,
              r.from === 'goal' ? <StepIs key="p" step={r.step} /> : <StepPick key="p" value={r.step} busy={busy === r.id} onChange={(s) => void step(r, s)} name={r.name} width={150} held={{ ...(r.closed ? { AUTO: plainWords(r.closed) } : {}), ...(r.channel === 'ebay' ? { WATCH: 'eBay rules have no Watch: pick Ask me' } : {}), ...(held ? { OFF: held, WATCH: held, ASK: held, AUTO: held } : {}) }} />,
              r.from === 'goal' ? <span key="o" className="ads-sub">Set it in the goal</span> : r.step === 'AUTO' ? <Tag key="o" tone="positive">Runs alone</Tag> : <span key="o" className="ads-sub">{r.closed ? plainWords(r.closed) : (r.step === 'OFF' ? 'Off' : 'May run alone')}</span>,
            ] }
          })} />}
        {page && <div><Button size="sm" variant="link" asChild><AdsLink href={page.href}>Open the page {page.name} <ExternalLink size={12} aria-hidden /></AdsLink></Button></div>}
      </div>
    </DetailModal>
  )
}
