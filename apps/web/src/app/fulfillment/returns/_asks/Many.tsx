'use client'

/** Several returns, one question: every line in sight, each with its own answer. What one of them refuses stops nobody else. */
import { useMemo, useState } from 'react'
import { CheckCircle2, CircleAlert } from 'lucide-react'
import { gradeName, type Money, type ReturnRow } from '@nexus/shared/returns'
import { Field, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, Input } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { DESK, deskOf, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { buyerOf, cash, labelWords, pieceName, plural, type LabelSay } from '../_lib/words'
import { FootWords, NameLine, partStyles as s, Reading, SizeTile } from '../_parts/parts'
import { changedReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AskWindow, Problem, usePress, useQuestion, WAIT } from './ask'

export type ManyAct = 'approve' | 'decline' | 'here' | 'pay'
interface Lines { can: number; lines: Array<{ id: string; buyer: string | null; held: string | null; says?: string | null; /** It can go, but a person ticks it: it starts without its tick. */ ask?: boolean; amount: Money | null; /** Approve: a label can go with this yes. */ label?: LabelSay | null }>; max: number }
interface Result { id: string; ok: boolean; words: string; undoUntil?: string | null; stepId?: string | null }
const SAY: Record<ManyAct, { title: (n: number, sum: string) => string; sub: string; /** Nobody is picked, or nobody can. */ none: string; /** The button of that moment. */ word: string; yes: (n: number, sum: string) => string; foot: string; warn?: boolean }> = {
  approve: { none: 'Nobody is picked for a yes', word: 'Approve', title: (n) => `Say yes to ${plural(n, 'buyer')}?`, sub: 'Only where Nexus tells the channel itself. The others are answered one by one', yes: (n) => `Approve ${n}`, foot: 'Goes out after 10 seconds, with Undo' },
  decline: { none: 'Nobody is picked for a no', word: 'Say no', title: (n) => `Say no to ${plural(n, 'buyer')}?`, sub: 'Each one gets the same reason. Only where Nexus tells the channel itself', yes: (n) => `Say no to ${n}`, foot: 'Goes out after 10 seconds, with Undo' },
  here: { none: 'No parcel is picked', word: 'They are here', title: (n) => `${plural(n, 'parcel')} ${n === 1 ? 'is' : 'are'} here?`, sub: 'They wait for their check then', yes: (n) => `Yes, ${n} ${n === 1 ? 'is' : 'are'} here`, foot: 'No stock moves and no money leaves' },
  pay: { none: 'Nobody is picked to be paid', word: 'Pay back', title: (n, sum) => `Pay ${plural(n, 'buyer')} back: ${sum}?`, sub: 'Each one gets their own money, on their own channel', yes: (_n, sum) => `Pay ${sum} back`, foot: 'Money that left cannot be taken back.', warn: true },
}
const sums = (amounts: ReadonlyArray<Money | null>): string => {
  const by = new Map<string, number>()
  for (const m of amounts) if (m) by.set(m.currency, (by.get(m.currency) ?? 0) + m.cents)
  return [...by].map(([currency, cents]) => cash({ cents, currency })).join(' + ') || 'nothing'
}

export function Many({ act, rows, onClose, onDone }: { act: ManyAct; rows: readonly ReturnRow[]; onClose: () => void; onDone: () => void }) {
  const told = useTold()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const ids = rows.map((row) => row.id).join()
  const { data, error, reading, again } = useQuestion<Lines>(ids, () => read<Lines>(`${DESK}/bulk?act=${act}&ids=${encodeURIComponent(ids)}`))
  /** The ticks a person changed. A line that asks first starts without its tick. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set())
  const [reason, setReason] = useState('')
  const [withLabel, setWithLabel] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [results, setResults] = useState<Result[] | null>(null)
  const line = useMemo(() => new Map(data?.lines.map((one) => [one.id, one])), [data])
  const isOff = (id: string) => turned.has(id) !== !!line.get(id)?.ask
  const picked = rows.filter((row) => !isOff(row.id) && line.get(row.id) && !line.get(row.id)!.held)
  const sum = sums(picked.map((row) => line.get(row.id)?.amount ?? null))
  const say = SAY[act]
  const labels = picked.flatMap((row) => line.get(row.id)?.label ?? [])
  const canLabel = !!data?.lines.some((one) => one.label)
  const saysLabel = labelWords(labels)
  const yes = picked.length ? say.yes(picked.length, sum) : say.word
  const more = `${yes}, send ${plural(labels.length, 'label')}`
  const label = withLabel && labels.length ? more : yes
  const go = () => run(async () => {
    setProblem(null)
    const answer = await press<{ ok: number; results: Result[] }>(`${DESK}/bulk/${act}`, { items: picked.map((row) => ({ id: row.id, ...(act === 'pay' ? { expect: line.get(row.id)?.amount?.cents } : {}), ...(act === 'approve' && withLabel && line.get(row.id)?.label?.cents ? { labelCents: line.get(row.id)!.label!.cents } : {}) })), ...(act === 'decline' ? { reason: reason.trim() } : {}), ...(act === 'approve' ? { label: withLabel && labels.length > 0 } : {}) }, key)
    changedReturn(null)
    if (!answer.data) { setProblem(answer.status === 0 && act === 'pay' ? `${answer.error} Some may be paid: look at the list before you press again.` : answer.error); return }
    const done = answer.data.results.filter((one) => one.ok)
    const undo = act === 'approve' || act === 'decline' ? async () => {
      const wrong = (await Promise.all(done.map((one) => press(deskOf(one.id, '/decision/undo'), { stepId: one.stepId ?? null })))).filter((one) => one.error)
      return wrong.length ? `${wrong.length} of ${done.length}: ${wrong[0].error}` : null
    } : undefined
    if (done.length) told.done(act === 'pay' ? `${plural(done.length, 'payment')} said yes.` : act === 'here' ? `${plural(done.length, 'parcel')} noted as here.` : `${done.length} ${act === 'approve' ? 'approved' : 'declined'}.`, undo)
    if (done.length === answer.data.results.length) { onDone(); return }
    setResults(answer.data.results)
  })
  if (!data) return <AskWindow title={say.title(rows.length, '…')} about={say.sub} busy={false} onClose={onClose}><Reading error={error} again={again} /></AskWindow>
  const byId = new Map(results?.map((one) => [one.id, one]))
  return (
    <AskWindow
      title={results ? 'What happened' : picked.length ? say.title(picked.length, sum) : say.none} about={say.sub} busy={busy} onClose={results ? onDone : onClose} no={results ? 'Close' : 'Not now'} foot={results ? <FootWords>{byId.size - [...byId.values()].filter((one) => one.ok).length} did not go through</FootWords> : <FootWords warn={say.warn}>{say.foot}</FootWords>}
      main={results ? null : <Button variant={act === 'decline' ? 'danger' : 'primary'} heldReason={busy ? WAIT : reading ? 'Reading…' : !picked.length ? (data.lines.some((one) => !one.held) ? 'Pick at least one.' : 'None of them can do this now.') : act === 'decline' && !reason.trim() ? 'Write why first: the buyers read it.' : picked.length > data.max ? `${data.max} at once at most.` : null} onClick={() => void go()}><SteadyWords now={busy ? 'Doing it…' : label} all={[yes, 'Doing it…', ...(labels.length ? [more] : [])]} /></Button>}
    >
      <div className={s.ask}>
        {problem && <Problem title="It did not go through">{problem}</Problem>}
        {act === 'decline' && !results && <Field label="Why" hint="Every buyer reads these words as you write them. For a reason in their own language, say no one by one."><Input value={reason} data-autofocus maxLength={500} onChange={(e) => setReason(e.target.value)} /></Field>}
        <div className={s.box}>
          {rows.map((row) => {
            const one = line.get(row.id), piece = row.pieces[0], result = byId.get(row.id)
            const held = one?.held ?? (one ? null : 'This return is not here any more.')
            return (
              <div key={row.id} className={s.line}>
                {results ? result?.ok ? <CheckCircle2 size={18} role="img" aria-label="Done" /> : <CircleAlert size={18} role="img" aria-label="Not done" /> : <Checkbox checked={!held && !isOff(row.id)} disabled={!!held} onChange={() => setTurned((was) => { const next = new Set(was); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); return next })} aria-label={buyerOf(row)} />}
                <Thumbnail src={piece?.image ?? null} alt="" /><SizeTile size={piece?.size ?? null} />
                <span className={s.grow}><NameLine name={buyerOf(row)} /><span className={s.sub}>{result ? result.words : results ? 'Not picked' : held ?? one?.says ?? [row.channelName, piece && pieceName(piece), piece?.grade && gradeName(piece.grade)?.toLowerCase()].filter(Boolean).join(' · ')}</span></span>
                <span className={s.money}>{cash(act === 'pay' ? one?.amount ?? row.toPay : row.paid)}</span>
              </div>
            )
          })}
        </div>
        {canLabel && !results && <div><Checkbox checked={withLabel && labels.length > 0} disabled={!labels.length} onChange={() => setWithLabel(!withLabel)} label={saysLabel.tick} /><p className={s.note}>{saysLabel.note}</p></div>}
      </div>
    </AskWindow>
  )
}
