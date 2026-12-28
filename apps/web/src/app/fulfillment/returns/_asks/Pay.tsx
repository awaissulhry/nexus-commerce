'use client'

/**
 * The one question before money goes back. On eBay and Shopify Nexus pays (`PayHere`); Amazon and Etsy let no tool pay, so a person does
 * it in three steps and says so (`PayThere`). The server works the amount out after every change and pays only when it is still the one
 * on the button. No answer from the channel = nobody pays again before "Compare".
 */
import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { gradeName, type PayHow, type PayPiece, type PayQuestion } from '@nexus/shared/returns'
import { Banner, DateField, Field, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { amountError, typedCents } from '@/lib/typed-money'
import { centsWords } from '../../_lib/money'
import { copyWords } from '../../../messages/_lib/clipboard'
import { deskOf, press } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { firstName, moneySign, photosOf } from '../_lib/words'
import { FootWords, NameLine, partStyles as s, Photos, PiecesBox, Reading, SizeTile, Step, WhatHappens } from '../_parts/parts'
import { changedReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AboutLine, AskWindow, InPlace, Problem, usePress, useQuestion, WAIT, type AskProps } from './ask'
import { savePhotos } from './savePhotos'

interface Choice { offPercent?: number; pieces?: Array<{ itemId: string; cents: number }>; firstShipping?: boolean; wayBack?: 'US' | 'BUYER'; how?: PayHow }
interface PaidAnswer { channelOutcome?: string; channelMessage?: string }
interface Wrong { title: string; words: string; compare?: boolean }

export function Pay(props: AskProps) {
  const { row, onClose } = props
  const [choice, setChoice] = useState<Choice>({})
  const question = useQuestion<PayQuestion>(JSON.stringify(choice), () => press<PayQuestion>(deskOf(row.id, '/pay-question'), choice))
  const { data } = question
  if (!data) return <AskWindow title={`Pay ${firstName(row)} back`} about={<AboutLine row={row} />} size="xl" busy={false} onClose={onClose}><Reading error={question.error} again={question.again} /></AskWindow>
  return data.where === 'THERE' ? <PayThere {...props} data={data} reading={question.reading} choice={choice} setChoice={setChoice} /> : <PayHere {...props} data={data} reading={question.reading} failed={question.error} choice={choice} setChoice={setChoice} again={question.again} />
}

function PayHere({ row, onClose, onNext, data, reading, failed, choice, setChoice, again }: AskProps & { data: PayQuestion; reading: boolean; failed: string | null; choice: Choice; setChoice: (next: Choice) => void; again: () => void }) {
  const told = useTold()
  const narrow = useNarrow()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [outside, setOutside] = useState(false)
  const [problem, setProblem] = useState<Wrong | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const money = (cents: number | null) => (cents === null ? 'Not known' : centsWords(cents, data.currency))
  const amount = money(data.now)
  const change = (next: Partial<Choice>) => { setProblem(null); setChoice({ ...choice, ...next }) }

  // A typed amount is asked a moment after the last key; the server cuts what is more than is left and says so.
  const wrong = Object.values(typed).map((text) => amountError(text)).find(Boolean)
  const pieces = useMemo(() => (Object.keys(typed).length ? data.pieces.map((p) => ({ itemId: p.itemId, cents: typed[p.itemId] === undefined ? p.to.cents : typedCents(typed[p.itemId]) ?? 0 })) : undefined), [typed, data.pieces])
  const asked = JSON.stringify(choice.pieces), wants = JSON.stringify(pieces)
  useEffect(() => {
    if (wrong || !pieces || asked === wants) return
    const timer = window.setTimeout(() => setChoice({ ...choice, pieces }), 350)
    return () => window.clearTimeout(timer)
  }, [asked, wants, wrong, pieces, choice, setChoice])
  const waits = !wrong && pieces !== undefined && asked !== wants

  const pay = () => run(async () => {
    setProblem(null)
    const answer = await press<PaidAnswer>(deskOf(row.id, '/pay'), { ...choice, expect: data.now }, key)
    const body = (answer.data ?? answer.body ?? {}) as PaidAnswer & { outcomeUnknown?: boolean }
    changedReturn(row.id, row.order?.id)
    if (answer.data) {
      if (body.channelOutcome === 'DRY_RUN') { told.done('Test only: no money left. Refunds are switched off here.', undefined, 'warning'); onClose(); return }
      told.done(choice.how === 'STORE_CREDIT' ? `Noted: ${firstName(row)} has ${amount} store credit. Nothing was sent.` : choice.how === 'BANK' || body.channelOutcome === 'SKIPPED' ? `Noted: ${amount} is paid by bank. Nothing was sent.` : `${row.channelName} said yes: ${amount} goes to ${firstName(row)}.`)
      onClose()
      return
    }
    if (answer.code === 'AMOUNT_CHANGED') { again(); setProblem({ title: 'The amount changed', words: `${answer.error} Look at it, then press again.` }); return }
    if (body.outcomeUnknown || body.channelOutcome === 'UNKNOWN' || answer.status === 0) { setProblem({ title: 'Nobody knows if the money left', words: `${row.channelName} gave no clear answer. Do not pay again: compare first.`, compare: true }); return }
    setProblem({ title: 'Nothing was paid', words: answer.error ?? 'Try again.' })
  })

  if (outside) return <PaidOutside row={row} data={data} busy={busy} run={run} onBack={() => setOutside(false)} onClose={onClose} />
  const label = data.test ? `Test: pay ${amount} back` : choice.how === 'STORE_CREDIT' ? `Note ${amount} store credit` : choice.how === 'BANK' ? `Note ${amount} as paid by bank` : `Pay ${amount} back`
  const held = busy ? WAIT : data.held ?? wrong ?? (reading || waits ? 'Working the amount out…' : problem?.compare ? 'Compare first: the money may be paid.' : data.now <= 0 ? 'There is nothing to pay.' : null)
  return (
    <AskWindow
      title={data.title} about={<AboutLine row={row} />} size="xl" busy={busy} onClose={onClose}
      foot={<FootWords warn>{data.test ?? 'Money that left cannot be taken back.'}</FootWords>}
      main={<Button variant="primary" heldReason={held} onClick={() => void pay()}><SteadyWords now={busy ? 'Paying…' : label} all={[label, 'Paying…']} /></Button>}
    >
      <div className={s.askTwo}>
        <div className={s.ask}>
          {problem && <Problem title={problem.title} action={problem.compare ? <Button size="sm" onClick={() => onNext('compare')}>Compare with {row.channelName}</Button> : undefined}>{problem.words}</Problem>}
          {!problem && data.failed && <Banner tone="danger" title="The last try failed">{row.channelName}: “{data.failed}”. Nothing was paid. Pay another way.</Banner>}
          {failed && <Banner tone="danger" title="The amount could not be read" action={<Button size="sm" onClick={again}>Try again</Button>}>{failed}</Banner>}
          {data.warn && <InPlace><Banner tone="warning" title="Look first">{data.warn}</Banner></InPlace>}
          <div className={s.box}>
            {data.pieces.map((piece) => <AmountLine key={piece.itemId} piece={piece} currency={data.currency} text={typed[piece.itemId]} onText={(text) => setTyped({ ...typed, [piece.itemId]: text })} />)}
            <WearLine data={data} narrow={narrow} onPick={(offPercent) => { setTyped({}); change({ offPercent, pieces: undefined }) }} />
            <ShippingLine data={data} onPick={(firstShipping) => change({ firstShipping })} />
            {(data.wayBack.cents ?? 0) > 0 && (
              <div className={s.line}>
                <span className={s.grow}><span className={s.name}>The way back, {money(data.wayBack.cents)}</span><span className={s.sub}>{data.wayBack.words}</span></span>
                <SegmentedControl size="sm" touch={narrow} ariaLabel="The way back" value={data.wayBack.by} onChange={(v) => change({ wayBack: v as 'US' | 'BUYER' })} options={[{ value: 'US', label: 'We pay' }, { value: 'BUYER', label: 'Take it off' }]} />
              </div>
            )}
            {data.feeCents > 0 && <div className={s.line}><span className={s.grow}><span className={s.name}>Fee after the 14 days</span><span className={s.sub}>from Rules</span></span><span className={s.money}>−{money(data.feeCents)}</span></div>}
            <div className={`${s.line} ${s.total}`} aria-live="polite">
              <span className={s.grow}><span className={s.name}>Pay back now</span><span className={s.sub}>paid {money(data.paid)} · already paid back {money(data.already)}{data.left === null ? '' : ` · left after this ${money(data.left)}`}</span></span>
              <span className={s.money}><b>{amount}</b></span>
            </div>
          </div>
          {data.hows.length > 1 && <Field label="How"><SegmentedControl ariaLabel="How" touch={narrow} value={choice.how ?? 'CARD'} onChange={(v) => change({ how: v as PayHow })} options={data.hows.filter((h) => !h.held).map((h) => ({ value: h.id, label: h.name }))} /></Field>}
        </div>
        <div>
          <WhatHappens items={data.happens} />
          <div className={`${s.btns} ${s.gap}`}><Button size="sm" touch={narrow} heldReason={busy ? WAIT : null} onClick={() => setOutside(true)}>It was paid somewhere else</Button></div>
        </div>
      </div>
    </AskWindow>
  )
}

/** What is taken off for wear: one percent for all pieces, or each piece by its own grade when the grades are not the same. */
function WearLine({ data, narrow, onPick }: { data: PayQuestion; narrow: boolean; onPick: (offPercent: number | undefined) => void }) {
  const differ = new Set(data.pieces.map((p) => p.grade)).size > 1
  const percents = data.offChoices.filter((v) => v <= 50 || v === data.offPercent).map((v) => ({ value: String(v), label: v === 0 ? 'Nothing' : `${v} %` }))
  const options = differ ? [{ value: 'grade', label: 'By grade' }, ...percents] : percents
  return (
    <div className={`${s.line} ${s.under}`} data-many={options.length > 5 ? '' : undefined}>
      <span className={s.grow}><span className={s.name}>Take off for wear</span><span className={s.sub}>{data.offPercent === null ? `Each piece by its own grade. ${data.offWords}` : data.offWords}</span></span>
      <SegmentedControl size="sm" touch={narrow} wrap={narrow} ariaLabel="Take off for wear" value={data.offPercent === null ? 'grade' : String(data.offPercent)} onChange={(v) => onPick(v === 'grade' ? undefined : Number(v))} options={options} />
    </div>
  )
}
/** The first shipping: known, or a sum without a name that a person decides on. It is never ticked by itself then. */
function ShippingLine({ data, onPick }: { data: PayQuestion; onPick: (on: boolean) => void }) {
  const { cents, on, sure, words } = data.firstShipping
  if (!cents) return null
  return (
    <div className={s.line}>
      <span className={s.grow}><Checkbox checked={on} onChange={() => onPick(!on)} label={<span><span className={s.name}>{sure ? 'With the first shipping' : 'It was the shipping: give it back too'}</span><span className={s.sub}>{words}</span></span>} /></span>
      <span className={s.money}>{centsWords(cents, data.currency)}</span>
    </div>
  )
}

function AmountLine({ piece, currency, text, onText }: { piece: PayPiece; currency: string; text: string | undefined; onText: (text: string) => void }) {
  const wrong = text === undefined ? undefined : amountError(text)
  return (
    <div className={s.line}>
      <Thumbnail src={piece.image} alt="" size="lg" /><SizeTile size={piece.size} />
      <span className={s.grow}><NameLine name={piece.name.split(',')[0]} full={piece.name} count={piece.quantity} /><span className={s.sub} role={wrong ? 'alert' : undefined}>{wrong ?? [piece.grade ? gradeName(piece.grade)?.toLowerCase() : 'not checked', piece.paid ? `paid ${centsWords(piece.paid.cents, currency)}` : 'price not known'].join(' · ')}</span></span>
      {/* Always there, so that another percent moves nothing. */}
      <span className={s.offSlot}>{piece.offPercent ? `−${piece.offPercent} %` : ''}</span>
      <span className={s.amount}><Input size="sm" value={text ?? (piece.to.cents / 100).toFixed(2)} inputMode="decimal" style={{ minInlineSize: 0, textAlign: 'right' }} prefix={moneySign(currency)} aria-label={`Amount for ${piece.name}`} aria-invalid={wrong ? true : undefined} onChange={(e) => onText(e.target.value)} /></span>
    </div>
  )
}

/** "It was paid somewhere else": it is noted, nothing is sent. */
function PaidOutside({ row, data, busy, run, onBack, onClose }: { row: AskProps['row']; data: PayQuestion; busy: boolean; run: (work: () => Promise<void>) => Promise<void>; onBack: () => void; onClose: () => void }) {
  const told = useTold()
  const key = useCommandKey()
  const [sum, setSum] = useState((data.now / 100).toFixed(2))
  const [day, setDay] = useState('')
  const [number, setNumber] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const cents = typedCents(sum) ?? null
  const save = () => run(async () => {
    setProblem(null)
    const answer = await press(deskOf(row.id, '/paid'), { cents, ...(day ? { paidAt: day } : {}), ...(number.trim() ? { reference: number.trim() } : {}), ...(data.offPercent ? { offPercent: data.offPercent } : {}) }, key)
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`Noted: ${centsWords(cents, data.currency)} was paid somewhere else. Nothing was sent.`)
    onClose()
  })
  return (
    <AskWindow title="It was paid somewhere else" about={<AboutLine row={row} />} size="md" busy={busy} onClose={onClose} no={null} foot={<FootWords>Nexus only writes it down. Nothing is sent.</FootWords>}
      main={<><Button heldReason={busy ? WAIT : null} onClick={onBack}>Back</Button><Button variant="primary" heldReason={busy ? WAIT : amountError(sum) ?? (cents ? null : 'Type the sum')} onClick={() => void save()}><Check size={14} aria-hidden /> Note it as paid</Button></>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not noted">{problem}</Problem>}
        <div className={s.three}>
          <Field label="How much" error={amountError(sum)}><Input value={sum} data-autofocus inputMode="decimal" prefix={moneySign(data.currency)} onChange={(e) => setSum(e.target.value)} /></Field>
          <Field label="Which day" hint="Empty = today"><DateField value={day} onChange={setDay} clearable /></Field>
          <Field label="Number" hint="If you have one"><Input value={number} maxLength={100} onChange={(e) => setNumber(e.target.value)} /></Field>
        </div>
      </div>
    </AskWindow>
  )
}

/** Amazon and Etsy: copy, open the right page, "I have paid it". A wrong item in the box is told in the same way, and nothing is paid. */
function PayThere({ row, onClose, data, reading, choice, setChoice }: AskProps & { data: PayQuestion; reading: boolean; choice: Choice; setChoice: (next: Choice) => void }) {
  const told = useTold()
  const narrow = useNarrow()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [opened, setOpened] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const there = data.there
  const page = there?.page ?? data.page
  const portal = page?.words.replace(/^Open (on |in )?/, '') ?? row.channelName
  const odd = row.goods.code === 'odd'
  const amount = centsWords(data.now, data.currency)
  // What Nexus works out stands there; a person who paid another sum types it.
  const [typed, setTyped] = useState<string | null>(null)
  const sum = typed ?? (data.now / 100).toFixed(2)
  const wrong = amountError(sum)
  const cents = typedCents(sum) ?? null
  const paid = centsWords(cents ?? 0, data.currency)
  const photos = there?.photos.length ? there.photos : photosOf(row)
  const copy = async () => { if (there && await copyWords(there.copy)) told.done('Copied.'); else told.fail('Your browser did not copy it. Mark the text and copy it by hand.') }
  const say = () => run(async () => {
    setProblem(null)
    const answer = odd ? await press(deskOf(row.id, '/close'), { why: `${row.channelName} was told: ${row.goods.words.toLowerCase()}` }) : await press(deskOf(row.id, '/paid'), { cents, firstShipping: data.firstShipping.on, offPercent: choice.offPercent ?? (data.offPercent || undefined) }, key)
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(odd ? `Noted. If ${row.channelName} pays the buyer all the same, a claim is made ready.` : `Noted: you paid ${paid}. Nexus looks in the money list of ${row.channelName}.`)
    onClose()
  })
  const done = odd ? `I have told ${row.channelName}` : `I have paid ${paid}`
  const held = busy ? WAIT : data.held ?? (page && !opened ? `Open ${portal} first (step 2).` : odd ? null : wrong ?? (reading ? 'Working the amount out…' : !cents ? 'Type how much you paid.' : null))
  return (
    <AskWindow
      title={odd ? `Tell ${row.channelName}: ${row.goods.words.toLowerCase()}` : data.title} about={<AboutLine row={row} words={[row.order && `order ${row.order.number}`, row.buyer].filter(Boolean).join(' · ')} />} busy={busy} onClose={onClose}
      foot={<FootWords>{row.channelName} lets no tool do this. So it is three clicks.</FootWords>}
      main={<Button variant="primary" heldReason={held} onClick={() => void say()}><Check size={14} aria-hidden /> <SteadyWords now={busy ? 'Noting it…' : done} all={[done, 'Noting it…']} /></Button>}
    >
      <div className={s.ask}>
        {problem && <Problem title="It was not noted">{problem}</Problem>}
        {data.warn && <InPlace><Banner tone="warning" title="Look first">{data.warn}</Banner></InPlace>}
        <PiecesBox row={row} />
        {!odd && <div className={s.box}><WearLine data={data} narrow={narrow} onPick={(offPercent) => { setTyped(null); setChoice({ ...choice, offPercent }) }} /><ShippingLine data={data} onPick={(firstShipping) => { setTyped(null); setChoice({ ...choice, firstShipping }) }} /></div>}
        <ol className={s.steps}>
          <Step n={1} title="Copy the facts" sub={odd ? `Nothing back · “${row.goods.words.toLowerCase()}”` : [amount, data.offPercent ? `${data.offPercent} % off` : null, there?.language && `the reason in ${there.language}`].filter(Boolean).join(' · ')} action={there ? <Button size="sm" onClick={() => void copy()}><Copy size={13} aria-hidden /> Copy</Button> : undefined} />
          <Step n={2} title={`Open this return in ${portal}`} sub={page ? 'the right page of the right country' : 'Nexus has no address for this page'} action={page ? <Button size="sm" variant={opened ? 'secondary' : 'primary'} asChild><a href={page.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}><ExternalLink size={13} aria-hidden /> Open {portal}</a></Button> : undefined} />
          <Step n={3} title={odd ? 'Add the photos there, pay nothing' : 'Pay there, then come back'} sub={odd ? `then press “I have told ${row.channelName}”` : 'then press “I have paid it”'} />
        </ol>
        {!odd && <Field label="How much did you pay?" hint={data.paid === null ? undefined : `The order was ${centsWords(data.paid, data.currency)}`} error={wrong}><Input value={sum} inputMode="decimal" prefix={moneySign(data.currency)} onChange={(e) => setTyped(e.target.value)} /></Field>}
        {(photos.length > 0 || there?.photoNeeded) && (
          <div>
            <h3 className={s.h}>{odd ? 'The photos of what was in the box' : there?.photoNeeded ?? 'The photos of the check'}</h3>
            <div className={s.btns}>{photos.length > 0 && <Photos urls={photos} label="Photo from the check" />}{photos.length > 0 ? <Button size="sm" onClick={() => void savePhotos(photos, row.number).then((wrong) => { if (wrong) told.fail(wrong) })}>{photos.length === 1 ? 'Save the photo' : `Save the ${photos.length} photos`}</Button> : <span className={s.note}>There is no photo yet. Take one in Scan in.</span>}</div>
          </div>
        )}
        {!odd && <Banner tone="info" title="“Paid back” comes later">Until {row.channelName} shows the payment, the return says “You said: paid”.{row.channel === 'AMAZON' ? ' Amazon can need two days for it.' : ''}</Banner>}
      </div>
    </AskWindow>
  )
}
