'use client'

/** Above the list: how far Nexus goes with each kind of change, as its rules stand today, and what the judge found. */
import { Lock, SlidersHorizontal } from 'lucide-react'
import type { AdsTodayHelp, AdsTodayJudge, AdsTodayKind, AdsTodayKindLine, AdsTodayStep } from '@nexus/shared/ads-today'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Skeleton } from '@/design-system/primitives'
import { money } from '../campaigns/_manager/format'
import { StepIs, StepPick, stepWord } from '../_today/Step'
import { listOf, plural } from '../_today/values'
import { KIND_LABEL } from './ask'
import { Planned } from '../_parts/Planned'
import { plainWords } from '../_shared/serverWords'

/** "2 on Auto, 3 on Ask me". */
export function stepsWords(k: AdsTodayKindLine): string {
  const has = (['AUTO', 'ASK', 'WATCH', 'OFF'] as AdsTodayStep[]).filter((s) => k.steps[s] > 0)
  return has.length ? listOf(has.map((s) => `${k.steps[s]} on ${stepWord(s)}`)) : 'No rule yet'
}
const fromTo = (xs: Array<number | null | undefined>, say: (n: number) => string): string | null => {
  const all = xs.filter((x): x is number => typeof x === 'number')
  return !all.length ? null : Math.min(...all) === Math.max(...all) ? say(all[0]!) : `${say(Math.min(...all))} to ${say(Math.max(...all))}`
}
/** The limits stand in each rule: the smallest to the largest of them. */
export function limitsOf(k: AdsTodayKindLine): string[] {
  const l = k.rules.map((r) => r.limits), step = fromTo(l.map((x) => x?.maxStepPct), (n) => `${n}%`), day = fromTo(l.map((x) => x?.maxADay), String), low = fromTo(l.map((x) => x?.minCents), (n) => money(n, 'EUR')), high = fromTo(l.map((x) => x?.maxCents), (n) => money(n, 'EUR'))
  return [step && `Biggest step ${step}`, day && `Most changes a day ${day}`, low && `Lowest ${low}`, high && `Highest ${high}`].filter((x): x is string => !!x)
}
/** Why its rules may not go to Auto: the reason most of them have. */
export function closedOf(k: AdsTodayKindLine): { n: number; why: string } | null {
  const shut = k.rules.filter((r) => r.closed)
  if (!shut.length || k.steps.AUTO > 0) return null
  const by = new Map<string, number>()
  for (const r of shut) by.set(r.closed!, (by.get(r.closed!) ?? 0) + 1)
  return { n: shut.length, why: plainWords([...by].sort((a, b) => b[1] - a[1])[0]![0]).replace(/\.?$/, '.') }
}

export function StepCells({ kinds, error, only, onKind, head, onLimits, bidLabel = KIND_LABEL.bid }: { kinds: readonly AdsTodayKindLine[] | null; error: boolean; /** Kinds that exist at the chosen shop. */ only: readonly AdsTodayKind[]; onKind: (k: AdsTodayKind) => void; head?: boolean; onLimits?: () => void; /** eBay has a rate for a listing, too. */ bidLabel?: string }) {
  return (
    <section className="ads-t-steps" aria-label="What may Nexus do alone">
      {head && <div className="hd"><h3>What may Nexus do alone?</h3><p>Auto works only inside your limits. Everything outside them still asks you. <Planned>One step for a whole kind: </Planned></p><Button size="sm" variant="link" onClick={onLimits}>See the limits and the step of each rule</Button></div>}
      <div className="cells" data-five={only.length < 7 || undefined}>{only.map((id) => {
        const k = kinds?.find((x) => x.kind === id), shut = k ? closedOf(k) : null
        return (
          <div className="ads-t-step-cell" key={id}>
            <Button variant="link" inline wrap onClick={() => onKind(id)}>{id === 'bid' ? bidLabel : KIND_LABEL[id]}</Button>
            {k ? <span title={stepsWords(k)}><StepIs step={k.step} /></span> : error ? <span className="ads-t-stepis ads-muted">Not read</span> : <Skeleton width="70%" height={32} />}
            <em>{!k ? error ? 'The rules could not be read' : 'Reading…' : k.alone7d > 0 ? <><b>{k.alone7d.toLocaleString('en-GB')}</b> done alone, 7 days</> : shut ? <span title={shut.why}><Lock size={10} aria-hidden /> Auto is closed</span> : k.rules.length ? stepsWords(k) : id === 'other' ? 'These only ask' : 'No rule yet'}</em>
          </div>
        )
      })}</div>
    </section>
  )
}

export function StepLine({ kind, k, error, onLimits, onAlone }: { kind: AdsTodayKind; k: AdsTodayKindLine | null; error: boolean; onLimits: () => void; onAlone: () => void }) {
  const shut = k ? closedOf(k) : null, limits = k ? limitsOf(k) : []
  return (
    <section className="ads-t-stepline" aria-label={`${KIND_LABEL[kind]}: how far may Nexus go`}>
      <div className="q"><span>{KIND_LABEL[kind]}: how far may Nexus go?</span>{k ? <StepIs step={k.step} /> : error ? <span className="ads-muted">Not read</span> : <Skeleton width={120} height={32} />}</div>
      <div className="m">
        <span>{k ? <><b>{plural(k.rules.length, kind === 'ai' ? 'goal' : 'rule')}:</b> {stepsWords(k)}. {limits.length > 0 && <><b>Limits:</b> {limits.join(' · ')}</>}</> : error ? 'The rules could not be read. This does not mean that nothing runs.' : 'Reading the rules…'}</span>
        <span>{shut ? <><Lock size={12} aria-hidden /> <b>Auto is closed{shut.n < (k?.rules.length ?? 0) ? ` for ${shut.n} of them` : ''}.</b> {shut.why}</> : k?.rules.length ? 'Each rule has its own step and its own limits.' : ''} <Planned>One step for all of them: </Planned></span>
      </div>
      <div className="ads-row">{!!k?.alone7d && <Button size="sm" onClick={onAlone}>{k.alone7d.toLocaleString('en-GB')} done alone this week</Button>}<Button size="sm" onClick={onLimits}><SlidersHorizontal size={13} aria-hidden /> Limits and rules…</Button></div>
    </section>
  )
}

/** The judge looks only at what Nexus did alone. The first answer comes after a week. */
export function Judge({ j, error, pick, onPick, onStep, busy, held }: { j: AdsTodayJudge | null; error: boolean; pick: string | null; onPick: (p: string | null) => void; onStep: (s: AdsTodayStep) => void; busy: boolean; held: string | null }) {
  const n = j ? j.counts.better + j.counts.same + j.counts.worse : 0, seg = (id: AdsTodayHelp, label: string, tone: 'good' | 'neutral' | 'bad' | 'warn') => ({ id, label, value: j?.counts[id] ?? null, tone })
  return (
    <section className="ads-t-judge" aria-label="Did it help?">
      <StageBar label="Changes judged" title="Did it help?" status={j ? 'ready' : error ? 'failed' : 'loading'} summary={<>{n} changes that Nexus made alone, judged in {j?.days ?? 30} days. The first answer comes after a week. “Too few”: not enough clicks to say</>} percent={false} noun="changes" selected={pick} onSelect={onPick}
        segments={[seg('better', 'Better', 'good'), seg('same', 'Same', 'neutral'), seg('worse', 'Worse', 'bad'), seg('few', 'Too few', 'warn')]} />
      <div className="r">
        <b>What got worse: put it back?</b>
        {j ? <StepPick value={j.step} onChange={onStep} busy={busy} name="Put back what got worse" width={150} held={{ AUTO: 'Putting back alone needs its own yes. It is not open yet', ...(held ? { OFF: held, WATCH: held, ASK: held } : {}) }} /> : <Skeleton width={150} height={32} />}
        <p>{!j ? '' : j.step === 'AUTO' ? <>Nexus puts it back by itself. <b>{j.putBack}</b> in {j.days} days.</> : j.step === 'ASK' ? 'Nexus asks you in Approvals before it puts a value back.' : j.step === 'WATCH' ? <>Now it only writes it down: <b>{j.wouldBack} of {j.counts.worse}</b> it would have put back.</> : 'Nobody looks if a change helped.'}</p>
      </div>
    </section>
  )
}
