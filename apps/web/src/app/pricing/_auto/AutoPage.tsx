'use client'

/**
 * Pricing › Auto-pricing: rules that watch prices and suggest. What waits for a yes stands on top, because it is the daily work;
 * then the rules, and what was done with what came of it. No rule changes a price by itself: that switch is locked.
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowRight, Lock, OctagonX, Plus } from 'lucide-react'
import { Banner, EmptyState, Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, SegmentedControl, Skeleton, Toggle } from '@/design-system/primitives'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { useAnswer } from '../../insights/_lib/useAnswer'
import type { AutoAnswer, DoneRow, PriceSaved, RuleRow, WaitingRow, Yes } from '../_lib/answers'
import { at, command, send, undoChange } from '../_lib/api'
import { clock, many, momentWords, money, pct, shortTitle } from '../_lib/words'
import { useOffer, useProblem } from '../_shell/messages'
import { usePricingArea } from '../_shell/PricingShell'
import { useQuestion } from '../_shell/useQuestion'
import { BuyBoxWindow } from './BuyBoxWindow'
import { RuleWindow } from './RuleWindow'
import s from './auto.module.css'

const idOf = (w: { ids: string[] }) => w.ids.join()
const GOOD = new Set<DoneRow['outcome']>(['BOX_BACK', 'BOX_KEPT']), BAD = new Set<DoneRow['outcome']>(['BOX_LOST', 'UNDER_FLOOR'])
/** "Amazon Italy" → "Amazon IT". */
const shortPlace = (d: DoneRow) => { const [, market] = d.column.split(':'); return market && market !== 'GLOBAL' ? `${d.where.split(' ')[0]} ${market}` : d.where }

export function AutoPage() {
  const params = useSearchParams()
  const { narrow, ready, tick, refresh, heldEdit, heldRules, setCounts } = usePricingArea()
  const offer = useOffer(), problem = useProblem(), question = useQuestion(narrow)
  const [older, setOlder] = useState(false)
  const [boxes, setBoxes] = useState(false)
  const read = useAnswer<AutoAnswer>(ready ? at('/auto', older ? { older: '1' } : {}) : null, tick)
  const { data } = read
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const [switched, setSwitched] = useState<Readonly<Record<string, boolean>>>({})
  const [state, setState] = useState<AutoAnswer['state'] | null>(null)
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set())
  const [rule, setRule] = useState<RuleRow | 'NEW' | null>(() => (params?.get('new') === 'rule' ? 'NEW' : null))
  // A new answer of the server is right again: what was pressed in between is in it.
  useEffect(() => { if (data) { setAnswered(new Set()); setSwitched({}); setState(null); setUndone(new Set()); setCounts({ auto: data.waiting.length }) } }, [data, setCounts])
  const now = state ?? data?.state ?? 'SUGGESTS', off = now === 'OFF'
  const waiting = (data?.waiting ?? []).filter((w) => !answered.has(idOf(w)))
  const size = narrow ? undefined : 'sm' as const
  const leave = (rows: WaitingRow[]) => { setAnswered((was) => new Set([...was, ...rows.map(idOf)])); if (data) setCounts({ auto: waiting.length - rows.length }) }
  const back = (rows: WaitingRow[]) => { setAnswered((was) => new Set([...was].filter((id) => !rows.some((r) => idOf(r) === id)))); refresh() }

  const use = async (rows: WaitingRow[]) => {
    leave(rows)
    const yes: Yes[] = []
    for (;;) {
      const answer = await command<PriceSaved & { gone?: number }>('POST', at('/auto/suggestions/use'), { ids: rows.flatMap((r) => r.ids), yes })
      if (answer.data === null) { problem(answer.error); back(rows); return }
      const a = answer.data
      if (a.question && !yes.includes(a.question.kind)) {
        if (!(await question.ask({ title: 'Send these prices?', words: a.question.words, yes: 'Send them', no: 'Leave them' }))) { back(rows); return }
        yes.push(a.question.kind)
        continue
      }
      const out = [...a.refused, ...a.low]
      if (out.length) problem(`${many(out.length, 'price')} not changed: ${out[0].words ?? out[0].ask}`)
      if (a.saved && a.changeId) {
        const id = a.changeId, one = rows.length === 1 ? rows[0] : null
        offer(one ? `${money(one.newCents, one.currency)} goes to ${one.where}, ${many(a.saved, 'size')}.` : `${many(a.saved, 'price')} go out.`, async () => { const wrong = await undoChange(id); refresh(); return wrong }, `The old ${one ? 'price is' : 'prices are'} back. ${one ? 'This one is' : 'They are'} not suggested again for 30 days.`)
      } else if (!out.length) problem('These suggestions are not there any more. The prices changed in between.')
      refresh()
      return
    }
  }
  const no = async (row: WaitingRow) => {
    leave([row])
    const answer = await send<object>('POST', at('/auto/suggestions/no'), { ids: row.ids })
    if (answer.data === null) { problem(answer.error); back([row]); return }
    offer('No. The price stays. This price is not suggested again for 30 days.', async () => { const undo = await send('POST', at('/auto/suggestions/undo-no'), { ids: row.ids }); refresh(); return undo.error })
    refresh()
  }
  const setAuto = async (next: AutoAnswer['state']) => {
    if (next === now) return
    setState(next)
    const answer = await send<{ state: string; gone: number }>('POST', at('/auto/state'), { state: next })
    if (answer.data === null) { problem(answer.error); setState(null); return }
    if (next === 'OFF') offer(`Stopped. No rule looks at the prices.${answer.data.gone ? ` ${many(answer.data.gone, 'suggestion')} went away.` : ''}`, async () => { const undo = await send('POST', at('/auto/state'), { state: 'SUGGESTS' }); refresh(); return undo.error })
    else offer('The rules look at the prices again.')
    refresh()
  }
  const toggle = async (r: RuleRow, on: boolean) => {
    setSwitched((was) => ({ ...was, [r.id]: on }))
    const answer = await send<object>('PATCH', at(`/auto/rules/${encodeURIComponent(r.id)}`), { on })
    if (answer.data === null) { problem(answer.error); setSwitched((was) => ({ ...was, [r.id]: !on })); return }
    refresh()
  }
  const undo = async (d: DoneRow) => {
    setUndone((was) => new Set([...was, idOf(d)]))
    const wrong = d.changeId ? await undoChange(d.changeId, d.listingIds) : 'It cannot be undone any more.'
    if (wrong) { problem(wrong); setUndone((was) => new Set([...was].filter((id) => id !== idOf(d)))) } else offer(`${money(d.oldCents, d.currency)} goes back to ${d.where}.`)
    refresh()
  }

  // A phone has no room for two buttons beside the title: this one stands over the rules.
  const newRule = <Button size="sm" touch={narrow} heldReason={heldRules} onClick={() => setRule('NEW')}><Plus size={13} aria-hidden /> New rule</Button>
  const actions = (
    <span className={s.actions}>
      {!narrow && newRule}
      <Button size="sm" touch={narrow} variant="danger" heldReason={heldRules ?? (off ? 'It is stopped already' : null)} onClick={() => void setAuto('OFF')}><OctagonX size={13} aria-hidden /> Stop all</Button>
    </span>
  )
  if (!data) {
    return (
      <AreaPage title="Auto-pricing" kind="sheet" actions={actions}>
        <div className={s.page}>
          {read.noRight ? <EmptyState title="You do not have the right to see price rules" description="Ask an owner of this business." />
            : read.error ? <EmptyState title="Auto-pricing could not be read" description={read.error} action={<Button onClick={read.again}>Try again</Button>} />
              : [72, 240, 320].map((h) => <Skeleton key={h} height={h} />)}
        </div>
      </AreaPage>
    )
  }
  const share = (v: number | null) => (v === null ? 'Not known yet' : pct(v))
  const onNow = (r: RuleRow) => switched[r.id] ?? r.on
  const lost = data.lostWithoutRule
  return (
    <AreaPage title="Auto-pricing" kind="sheet" actions={actions}>
      <div className={s.page}>
        {read.error && <Banner tone="warning" title={`Auto-pricing could not be read. Last read ${read.at ? clock(read.at) : ''}.`} action={<Button size={size} touch={narrow} onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
        <section className={s.state} data-mode={off ? 'off' : 'suggests'} aria-label="What auto-pricing may do">
          <SegmentedControl size={narrow ? 'sm' : 'md'} touch={narrow} ariaLabel="What auto-pricing may do" value={now} disabled={!!heldRules} onChange={(v) => void setAuto(v as AutoAnswer['state'])}
            options={[{ value: 'OFF', label: 'Off' }, { value: 'SUGGESTS', label: 'Suggests' }, { value: 'CHANGES', disabled: true, title: 'Not yet: the rules only suggest, and you say yes', label: <span className={s.lock}><Lock size={12} aria-hidden />{narrow ? 'By itself' : 'Changes prices itself'}</span> }]} />
          <p>{off ? <>No rule looks at the prices. Your master and own prices stay as they are. <Button size={size} touch={narrow} heldReason={heldRules} onClick={() => void setAuto('SUGGESTS')}>Start again</Button></>
            : `The rules look every ${data.everyMinutes} minutes and write a suggestion. No price changes before you say yes.`}</p>
          <dl className={s.facts}>
            <div><dt>Last look</dt><dd>{data.lastLook ? clock(data.lastLook) : 'Not yet'}</dd></div>
            <div><dt>Buy Box won, 7 days ago</dt><dd>{share(data.buyBox.weekAgo)}</dd></div>
            <div title={data.buyBox.askedAt ? `Amazon was asked ${momentWords(data.buyBox.askedAt)}` : undefined}><dt>Buy Box won now</dt><dd>{share(data.buyBox.now)}</dd></div>
            <div><dt>Where, and against whom</dt><dd><Button size={size} touch={narrow} variant="link" inline={!narrow} onClick={() => setBoxes(true)}>Buy Box by market</Button></dd></div>
          </dl>
        </section>

        <section className={s.block} aria-label="Waiting for your yes">
          <header>
            <h2>Waiting for your yes <span>{waiting.length}</span></h2>
            {lost.prices > 0 && <small>{waiting.length ? 'The other' : ''} {many(lost.prices, 'lost price')} {lost.prices === 1 ? 'is' : 'are'} on {lost.where.join(', ')}. No rule works there.</small>}
            <span className={s.grow} />{waiting.length > 1 && <Button size={size} touch={narrow} heldReason={heldEdit} onClick={() => void use(waiting)}>Use all {waiting.length}</Button>}
          </header>
          {waiting.length === 0 ? <p className={s.empty}>{off ? 'Nothing waits: auto-pricing is off.' : data.rules.length === 0 ? 'No rule yet. Make one: it only suggests, you say yes.' : `No suggestion now. The rules look again in ${data.everyMinutes} minutes.`}{!off && data.rules.length === 0 && <> <Button size={size} touch={narrow} variant="primary" heldReason={heldRules} onClick={() => setRule('NEW')}>New rule</Button></>}</p> : (
            <GridDensityProvider value="cozy"><ul className={s.suggestions}>
              {waiting.map((w) => (
                <li key={idOf(w)}>
                  <span className={s.photo}><Thumbnail src={w.photo} alt="" /></span>
                  <span className={s.what}><b title={w.name}>{shortTitle(w.name)}</b><small>{[w.colour, w.sizes.join(', ')].filter(Boolean).join(' · ')}</small></span>
                  <span className={s.where} title={`Rule: ${w.rule}`}>{w.where}<small>{w.reason}</small></span>
                  <span className={s.prices}><span>{money(w.oldCents, w.currency)}</span><ArrowRight size={14} aria-label="to" /><b>{money(w.newCents, w.currency)}</b></span>
                  <span className={s.keep}><span>You keep {w.keepOld === null || w.keepNew === null ? 'Not known' : <>{money(w.keepOld, w.currency)} → <b>{money(w.keepNew, w.currency)}</b></>}</span><small>{w.marginOld === null || w.marginNew === null ? 'margin not known' : `margin ${pct(w.marginOld)} → ${pct(w.marginNew)}`} · floor {w.floorCents === null ? 'not known' : money(w.floorCents, w.currency)}</small></span>
                  <span className={s.buttons}><Button size={size} touch={narrow} variant="primary" heldReason={heldEdit} onClick={() => void use([w])}>Use this price</Button><Button size={size} touch={narrow} heldReason={heldEdit} aria-label={`No: ${shortTitle(w.name)} on ${w.where} keeps its price`} onClick={() => void no(w)}>No</Button></span>
                </li>
              ))}
            </ul></GridDensityProvider>
          )}
        </section>

        <div className={s.two}>
          <section className={s.block} aria-label="The rules">
            <header><h2>The rules <span>{data.rules.filter(onNow).length} of {data.rules.length} on</span></h2>{data.rules.length > 1 && <small>If two rules want the same price, the first one wins.</small>}{narrow && <><span className={s.grow} />{newRule}</>}</header>
            {data.rules.length === 0 ? <p className={s.empty}>No rule yet. “Win the Buy Box” is a good first one.</p> : (
              <ul className={s.rules}>
                {data.rules.map((r) => (
                  <li key={r.id} data-off={!onNow(r) || undefined}>
                    <Toggle checked={onNow(r)} disabled={!!heldRules} title={heldRules ?? undefined} onChange={() => void toggle(r, !onNow(r))} aria-label={`${onNow(r) ? 'Switch off' : 'Switch on'}: ${r.words}`} />
                    <span className={s.rule}><span title={r.name}><b>{r.words}</b>{r.never && `, ${r.never}`}</span><small>{r.whereNames.join(', ')} · {r.forWhat} · {many(r.sizes, 'size')}</small></span>
                    <span className={s.result}>{onNow(r) ? (r.on ? r.state : 'Looks soon') : 'Off'}</span>
                    <Button size={size} touch={narrow} variant="ghost" heldReason={heldRules ?? (r.costHidden ? 'This rule works with what the goods cost us. Only a person who may see money can change it.' : null)} aria-label={`Edit: ${r.words}`} onClick={() => setRule(r)}>Edit</Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className={s.block} aria-label="What was done">
            <header><h2>What was done <span>{older ? 'all days' : 'last 14 days'}</span></h2><Button size={size} touch={narrow} variant="link" inline={!narrow} heldReason={read.reading ? 'Reading…' : null} onClick={() => setOlder(!older)}>{older ? 'Only 14 days' : 'Show older'}</Button></header>
            {data.done.length === 0 ? <p className={s.empty}>Nothing yet. What you say yes to stands here, with what came of it.</p> : (
              <ul className={s.done}>
                {data.done.map((d) => {
                  const gone = undone.has(idOf(d))
                  return (
                    <li key={`${idOf(d)}|${d.at}`} data-undone={gone || undefined}>
                      <span className={s.doneWhat}><b title={d.name}><span>{shortTitle(d.name)}</span><span>, {d.sizes.length === 1 ? d.sizes[0] : many(d.sizes.length, 'size')}</span></b><small>{shortPlace(d)} · {momentWords(d.at)}</small></span>
                      <span className={s.donePrice}><span>{money(d.oldCents, d.currency)} → <b>{money(d.newCents, d.currency)}</b></span><small data-tone={gone ? undefined : BAD.has(d.outcome) ? 'bad' : GOOD.has(d.outcome) ? 'good' : undefined}>{gone ? 'Undone, the old price is back' : d.words}</small></span>
                      {d.canUndo && !gone ? <Button size={size} touch={narrow} heldReason={heldEdit} aria-label={`Undo: ${shortTitle(d.name)} on ${d.where}`} onClick={() => void undo(d)}>Undo</Button> : <span className={s.noUndo} />}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
      {rule && <RuleWindow rule={rule === 'NEW' ? null : rule} data={data} touch={narrow} onClose={() => setRule(null)} onSaved={refresh} />}
      {boxes && <BuyBoxWindow touch={narrow} onClose={() => setBoxes(false)} />}
      {question.window}
    </AreaPage>
  )
}
