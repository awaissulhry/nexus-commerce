'use client'

/**
 * Yes and no to a buyer. "Approve" takes the goods back with a label, or lets the buyer keep them for a part of the money; it goes to
 * the channel after 10 seconds, with Undo. Where no tool may answer (Amazon, Etsy, or while the switch is off) the same window leads
 * to the right page, and "I have said it there" notes it.
 */
import { useState } from 'react'
import { Check, ExternalLink, Send, XCircle } from 'lucide-react'
import type { ApproveQuestion } from '@nexus/shared/returns'
import { Banner, Field, useNarrow } from '@/design-system/components'
import { Button, Checkbox, FilterChip, Input, RadioCard, SegmentedControl, Textarea } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { amountError, typedCents } from '@/lib/typed-money'
import { centsWords } from '../../_lib/money'
import { deskOf, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { buyerOf, cash, moneySign } from '../_lib/words'
import { FootWords, partStyles as s, PiecesBox, Reading, Step, WhatHappens } from '../_parts/parts'
import { changedReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AboutLine, AskWindow, Problem, usePress, useQuestion, WAIT, type AskProps } from './ask'

interface Said { stepId: string | null; told: boolean; words: string | null; page: { url: string; words: string } | null }
const undoSaid = (id: string, stepId: string | null) => async () => (await press(deskOf(id, '/decision/undo'), { stepId })).error
const about = (row: AskProps['row']) => <AboutLine row={row} words={[row.order && `order ${row.order.number}`, row.reason.words].filter(Boolean).join(' · ')} />
const portalOf = (page: { words: string } | null, name: string) => page?.words.replace(/^Open (on |in )?/, '') ?? name

export function Approve(props: AskProps) {
  const { row, onClose } = props
  const question = useQuestion<ApproveQuestion>(row.id, () => read<ApproveQuestion>(deskOf(row.id, '/approve')))
  if (!question.data) return <AskWindow title={`Say yes to ${buyerOf(row)}?`} about={about(row)} size="xl" busy={false} onClose={onClose}><Reading error={question.error} again={question.again} /></AskWindow>
  return question.data.where === 'THERE' ? <AnswerThere {...props} page={question.data.page} why={question.data.why} /> : <ApproveHere {...props} data={question.data} />
}

function ApproveHere({ row, onClose, data }: AskProps & { data: ApproveQuestion }) {
  const told = useTold()
  const key = useCommandKey()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const [way, setWay] = useState<'back' | 'keep'>('back')
  const [pays, setPays] = useState(data.wayBack.by)
  const [label, setLabel] = useState(!data.label.held)
  const [sum, setSum] = useState(((data.keep.suggestCents ?? 0) / 100).toFixed(2))
  const [problem, setProblem] = useState<string | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const cents = typedCents(sum) ?? null
  const currency = row.paid?.currency ?? 'EUR'
  const yes = () => run(async () => {
    setProblem(null)
    const answer = await press<Said>(deskOf(row.id, '/approve'), way === 'keep' ? { keep: { cents } } : { label, ...(label && data.label.cents !== null ? { labelCents: data.label.cents } : {}), wayBack: pays }, key)
    if (!answer.data) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(way === 'keep' ? `${buyerOf(row)} keeps it for ${centsWords(cents, currency)}. Now pay it back.` : `${buyerOf(row)}: approved${label ? ', the label goes out' : ''}.`, undoSaid(row.id, answer.data.stepId))
    // The channel does not hear it from Nexus: the person says it there, and it stays open until they did.
    if (way === 'back' && !answer.data.told && answer.data.words && answer.data.stepId) setSaid(answer.data)
    else onClose()
  })
  if (said) return <SayIt row={row} said={said} what="yes" onClose={onClose} />
  const labelYes = data.label.cents === null ? 'Approve and send the label' : `Approve and buy the label, ${centsWords(data.label.cents, 'EUR')}`
  const held = busy ? WAIT : data.held ?? (way === 'keep' ? data.keep.held ?? amountError(sum) ?? (cents ? null : 'Type the sum') : null)
  const cost = data.wayBack.cents === null ? '' : `, ${centsWords(data.wayBack.cents, 'EUR')}`
  return (
    <AskWindow
      title={`Say yes to ${buyerOf(row)}?`} about={about(row)} size="xl" busy={busy} onClose={onClose} foot={<FootWords>Goes out after 10 seconds, with Undo</FootWords>}
      main={<Button variant="primary" heldReason={held} onClick={() => void yes()}><Send size={14} aria-hidden /> <SteadyWords now={busy ? 'Saying it…' : way === 'keep' ? 'Let them keep it' : label ? labelYes : 'Approve'} all={['Approve', 'Let them keep it', 'Saying it…', ...(data.label.held ? [] : [labelYes])]} /></Button>}
    >
      <div className={s.askTwo}>
        <div className={s.ask}>
          {problem && <Problem title="It was not approved">{problem}</Problem>}
          {data.why && <Banner tone="info" title="Why it waits for you">{data.why}</Banner>}
          <PiecesBox row={row} />
          <RadioCard name="yes-way" checked={way === 'back'} selected={way === 'back'} onChange={() => setWay('back')} title="Take it back" description={`Way back${cost}. ${data.wayBack.words} Money after the check.`} />
          {way === 'back' && (
            <div className={s.btns}>
              <SegmentedControl size="sm" touch={narrow} ariaLabel="Who pays the way back" value={pays} onChange={(v) => setPays(v as 'US' | 'BUYER')} options={[{ value: 'US', label: 'We pay the way back' }, { value: 'BUYER', label: 'The buyer pays it' }]} />
              {data.label.held ? <span className={s.note}>No label from here: {data.label.held}</span> : <Checkbox checked={label} onChange={() => setLabel(!label)} label={data.label.test ? 'Make a test label' : `Send a label with it${data.label.cents === null ? '' : `: ${centsWords(data.label.cents, 'EUR')}`}`} />}
            </div>
          )}
          <RadioCard name="yes-way" checked={way === 'keep'} selected={way === 'keep'} disabled={!!data.keep.held} onChange={() => setWay('keep')} title={data.keep.suggestCents ? `Let the buyer keep it for ${centsWords(data.keep.suggestCents, currency)}` : 'Let the buyer keep it for a part of the money'} description={data.keep.held ?? 'No parcel, no check. The buyer can still say no.'} />
          {way === 'keep' && <Field label="How much goes back" hint={`Not more than ${cash(row.paid)}`} error={amountError(sum)}><Input value={sum} inputMode="decimal" prefix={moneySign(currency)} onChange={(e) => setSum(e.target.value)} /></Field>}
        </div>
        <WhatHappens items={way === 'keep' ? [{ icon: 'no_stock', words: 'No parcel comes back', sub: 'The buyer keeps the goods' }, { icon: 'money', words: 'Then you pay the part back', sub: 'It waits for you in “Pay back”' }] : data.happens} />
      </div>
    </AskWindow>
  )
}

/** Our yes or no stands here; the channel must still hear it. */
function SayIt({ row, said, what, onClose }: { row: AskProps['row']; said: Said; what: 'yes' | 'no'; onClose: () => void }) {
  const told = useTold()
  const { busy, run } = usePress()
  const [problem, setProblem] = useState<string | null>(null)
  const portal = portalOf(said.page, row.channelName)
  const done = () => run(async () => {
    const answer = await press(deskOf(row.id, `/steps/${encodeURIComponent(said.stepId!)}/done`))
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`Noted: ${row.channelName} knows it.`)
    onClose()
  })
  return (
    <AskWindow title={`Now say ${what} on ${portal}`} about={about(row)} size="md" busy={busy} onClose={onClose} no="Later" foot={<FootWords>It stays in the return until you did.</FootWords>}
      main={<Button variant="primary" heldReason={busy ? WAIT : null} onClick={() => void done()}><Check size={14} aria-hidden /> I have done it</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not noted">{problem}</Problem>}
        <p className={s.note}>Nexus wrote it down. {said.words}</p>
        {said.page && <span><Button asChild><a href={said.page.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden /> Open {portal}</a></Button></span>}
      </div>
    </AskWindow>
  )
}

/** Amazon and Etsy: the answer is given on their page, in three steps. */
function AnswerThere({ row, onClose, page, why }: AskProps & { page: { url: string; words: string } | null; why: string | null }) {
  const told = useTold()
  const key = useCommandKey()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const [opened, setOpened] = useState(false)
  const [what, setWhat] = useState<'yes' | 'no'>('yes')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const portal = portalOf(page, row.channelName)
  const say = () => run(async () => {
    setProblem(null)
    const answer = what === 'yes' ? await press<Said>(deskOf(row.id, '/approve'), { done: true }, key) : await press<Said>(deskOf(row.id, '/decline'), { done: true, reason: reason.trim() }, key)
    if (!answer.data) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`Noted: you said ${what} on ${portal}.`, undoSaid(row.id, answer.data.stepId))
    onClose()
  })
  const held = busy ? WAIT : page && !opened ? `Open ${portal} first (step 1).` : what === 'no' && !reason.trim() ? 'Write why you said no.' : null
  return (
    <AskWindow title={`Answer ${buyerOf(row)} in ${portal}`} about={about(row)} busy={busy} onClose={onClose} foot={<FootWords>{why ?? `${row.channelName} lets no tool do this.`}</FootWords>}
      main={<Button variant="primary" heldReason={held} onClick={() => void say()}><Check size={14} aria-hidden /> <SteadyWords now={what === 'yes' ? 'I have said yes' : 'I have said no'} all={['I have said yes', 'I have said no']} /></Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not noted">{problem}</Problem>}
        <PiecesBox row={row} />
        <ol className={s.steps}>
          <Step n={1} title={`Open this return in ${portal}`} sub="the right page of the right country" action={page ? <Button size="sm" variant={opened ? 'secondary' : 'primary'} asChild><a href={page.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}><ExternalLink size={13} aria-hidden /> Open {portal}</a></Button> : undefined} />
          <Step n={2} title="Say yes or no there" sub={`${row.channelName} tells the buyer`} />
          <Step n={3} title="What did you say?" sub="then press the button below" action={<SegmentedControl size="sm" touch={narrow} ariaLabel="What did you say" value={what} onChange={(v) => setWhat(v as 'yes' | 'no')} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />} />
        </ol>
        {what === 'no' && <Field label="Why no"><Input value={reason} maxLength={500} placeholder="The days are over" onChange={(e) => setReason(e.target.value)} /></Field>}
      </div>
    </AskWindow>
  )
}

const REASONS = ['The days to send it back are over', 'It was worn, not only tried on', 'It was not bought from us', 'It is a sealed product that was opened']
/** No, with our reason: it goes to the channel after 10 seconds. */
export function Decline({ row, onClose }: AskProps) {
  const told = useTold()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [reason, setReason] = useState('')
  const [note, setNote] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const no = () => run(async () => {
    setProblem(null)
    const answer = await press<Said>(deskOf(row.id, '/decline'), { reason: reason.trim(), note }, key)
    if (!answer.data) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`${buyerOf(row)}: declined.`, undoSaid(row.id, answer.data.stepId))
    if (!answer.data.told && answer.data.words && answer.data.stepId) setSaid(answer.data); else onClose()
  })
  if (said) return <SayIt row={row} said={said} what="no" onClose={onClose} />
  return (
    <AskWindow title={`Say no to ${buyerOf(row)}?`} about={about(row)} size="md" busy={busy} onClose={onClose} foot={<FootWords>Goes out after 10 seconds, with Undo</FootWords>}
      main={<Button variant="danger" heldReason={busy ? WAIT : reason.trim() ? null : 'Write why first: the buyer reads it.'} onClick={() => void no()}><XCircle size={14} aria-hidden /> <SteadyWords now={busy ? 'Saying it…' : 'Say no'} all={['Say no', 'Saying it…']} /></Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not declined">{problem}</Problem>}
        <PiecesBox row={row} />
        <Banner tone="info" title="14 days are a right">A private buyer may send back within 14 days without a reason. Broken or wrong goods must be taken back.</Banner>
        <div className={s.btns} role="group" aria-label="Reasons to start from">{REASONS.map((words) => <FilterChip key={words} pressed={reason === words} onClick={() => setReason(words)}>{words}</FilterChip>)}</div>
        <Field label="Why" hint={REASONS.includes(reason.trim()) ? 'The buyer reads this in their own language.' : 'Your own words go out as you write them: write in the buyer’s language.'}><Textarea value={reason} rows={2} maxLength={500} data-autofocus onChange={(e) => setReason(e.target.value)} /></Field>
        <Checkbox checked={note} onChange={() => setNote(!note)} label="Send the text “We cannot take it” with it, where the channel allows it" />
      </div>
    </AskWindow>
  )
}
