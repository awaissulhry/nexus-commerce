'use client'

/** The small questions: the label for the way back, "it was posted", a claim by hand, and closing a return without money. */
import { useState } from 'react'
import { Printer, Trash2, Truck } from 'lucide-react'
import { CLAIM_KINDS, type ClaimKind } from '@nexus/shared/returns'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, FilterChip, Input, SegmentedControl, Textarea } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { attachLabel, deskOf, dropLabel, makeLabel, press, read } from '../_lib/api'
import { returnsHref } from '../_lib/returnsRoutes'
import { useTold } from '../_lib/useTold'
import { buyerOf, eur } from '../_lib/words'
import { FootWords, partStyles as s, PiecesBox, Reading } from '../_parts/parts'
import { changedReturn, useReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AboutLine, AskWindow, Problem, usePress, useQuestion, WAIT, type AskProps } from './ask'

const CARRIERS = ['BRT', 'DHL', 'GLS', 'Poste Italiane', 'UPS', 'FedEx', 'Sendcloud', 'Another'].map((name) => ({ value: name, label: name }))

export function LabelAsk({ row, onClose }: AskProps) {
  const told = useTold()
  const { busy, run } = usePress()
  const { data, error, refresh } = useReturn(row.id)
  const [way, setWay] = useState<'make' | 'own'>('make')
  const [own, setOwn] = useState({ url: '', carrier: 'BRT', trackingNumber: '' })
  const [problem, setProblem] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  // What the carrier asks for this label now; the press names it, and a label that became dearer is not bought.
  const price = useQuestion<{ held: string | null; test: boolean; cents: number | null; carrier: string | null }>(row.id, () => read(deskOf(row.id, '/label-price')))
  const about = <AboutLine row={row} />
  if (!data) return <AskWindow title="Label for the way back" about={about} size="md" busy={false} onClose={onClose}><Reading error={error} again={() => void refresh()} /></AskWindow>
  const label = data.label?.url || data.label?.tracking ? data.label : null
  const after = (words: string) => { changedReturn(row.id, row.order?.id); told.done(words) }
  const make = () => run(async () => { setProblem(null); const answer = await makeLabel(row.id, price.data?.cents ?? null); if (answer.error) { setProblem(answer.error); price.again() } else after(answer.data?.dryRun ? 'A test label is made. No parcel can go with it.' : 'The label is made.') })
  const attach = () => run(async () => { setProblem(null); const answer = await attachLabel(row.id, { ...own, url: own.url.trim(), trackingNumber: own.trackingNumber.trim() }); if (answer.error) setProblem(answer.error); else after('Your label stands in the return.') })
  const remove = () => run(async () => {
    setProblem(null)
    const answer = await dropLabel(row.id, refused)
    if (answer.error) { setProblem(answer.error); setRefused(answer.code === 'CARRIER_REFUSED') } else { setRefused(false); after(refused ? 'The label is gone here. The carrier may still count it.' : 'The label is cancelled at the carrier and gone here.') }
  })
  const held = data.acts.label.held ?? price.data?.held ?? null, cents = price.data?.cents ?? null
  const buy = cents === null ? 'Make the label' : `Buy the label, ${eur(cents)}`
  return (
    <AskWindow title="Label for the way back" about={about} size="md" busy={busy} onClose={onClose} no="Close"
      main={label ? <><Button variant="danger-outline" heldReason={busy ? WAIT : null} onClick={() => void remove()}><Trash2 size={13} aria-hidden /> <SteadyWords now={refused ? 'Take it off only here' : 'Cancel this label'} all={['Cancel this label', 'Take it off only here']} /></Button>{label.url && <Button variant="primary" asChild><a href={label.url} target="_blank" rel="noopener noreferrer"><Printer size={13} aria-hidden /> Open and print</a></Button>}</>
        : way === 'make' ? <Button variant="primary" heldReason={busy ? WAIT : held ?? (price.reading ? 'Nexus asks the carrier for the price…' : price.error)} onClick={() => void make()}><Printer size={13} aria-hidden /> <SteadyWords now={busy ? 'Making it…' : buy} all={[buy, 'Making it…']} /></Button>
          : <Button variant="primary" heldReason={busy ? WAIT : own.url.trim() || own.trackingNumber.trim() ? null : 'Give the address of the label or its tracking number.'} onClick={() => void attach()}>Put it in the return</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It did not work">{problem}{refused && ' You can still take it off here.'}</Problem>}
        {label ? (
          <dl className={s.facts}><dt>Carrier</dt><dd>{label.carrier ?? 'Not known'}</dd><dt>Tracking</dt><dd>{label.tracking ?? 'Not known'}</dd><dt>Costs us</dt><dd>{label.paidBy === 'BUYER' ? 'the buyer pays' : eur(label.costEur)}</dd>{label.test && <><dt>Kind</dt><dd>Test label: no parcel can go with it</dd></>}</dl>
        ) : (
          <>
            <SegmentedControl ariaLabel="Which label" value={way} onChange={(v) => { setProblem(null); setWay(v as 'make' | 'own') }} options={[{ value: 'make', label: 'Make one' }, { value: 'own', label: 'We have one' }]} />
            {way === 'make' ? (held ? <Banner tone="info" title="No label from here">{held}</Banner> : <p className={s.note}>The label leads from {buyerOf(row)} to your return address (Rules). {price.data?.test ? 'It is a test label: no carrier takes it.' : cents !== null ? `It costs ${eur(cents)}${price.data?.carrier ? ` at ${price.data.carrier.toUpperCase()}` : ''} now, and it is paid with your press.` : price.reading ? 'Nexus asks the carrier for the price.' : ''} Send it in the chat: Nexus sends no mail by itself here.</p>) : (
              <>
                <Field label="Address of the label (PDF)"><Input value={own.url} placeholder="https://" onChange={(e) => setOwn({ ...own, url: e.target.value })} /></Field>
                <div className={s.two}>
                  <Field label="Carrier"><Listbox value={own.carrier} onChange={(v) => setOwn({ ...own, carrier: String(v) })} options={CARRIERS} ariaLabel="Carrier" searchable={false} width="100%" /></Field>
                  <Field label="Tracking number"><Input value={own.trackingNumber} onChange={(e) => setOwn({ ...own, trackingNumber: e.target.value })} /></Field>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </AskWindow>
  )
}

export function PostedAsk({ row, onClose }: AskProps) {
  const told = useTold()
  const { busy, run } = usePress()
  const [tracking, setTracking] = useState('')
  const [carrier, setCarrier] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => run(async () => {
    const answer = await press(deskOf(row.id, '/posted'), { ...(tracking.trim() ? { tracking: tracking.trim() } : {}), ...(carrier ? { carrier } : {}) })
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`${buyerOf(row)} posted it. ${row.money.code === 'swap_kept' ? 'The new size goes to Outbound when the rule says so.' : row.money.code === 'swap_asks' ? 'The new size waits for your answer: does it still go out?' : 'It is on the way.'}`)
    onClose()
  })
  return (
    <AskWindow title="The buyer posted it" about={<AboutLine row={row} />} size="sm" busy={busy} onClose={onClose} main={<Button variant="primary" heldReason={busy ? WAIT : null} onClick={() => void save()}><Truck size={14} aria-hidden /> Note it</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not noted">{problem}</Problem>}
        <Field label="Tracking number" hint="If you have one: then Nexus follows the parcel"><Input value={tracking} data-autofocus onChange={(e) => setTracking(e.target.value)} /></Field>
        <Field label="Carrier"><Listbox value={carrier || undefined} onChange={(v) => setCarrier(String(v))} options={CARRIERS} placeholder="Not known" ariaLabel="Carrier" searchable={false} width="100%" /></Field>
      </div>
    </AskWindow>
  )
}

export function ClaimAsk({ row, onClose, about }: AskProps & { about?: string }) {
  const router = useRouter()
  const { busy, run } = usePress()
  const kinds = (Object.keys(CLAIM_KINDS) as ClaimKind[]).filter((kind) => kind === 'CARRIER' || (kind === 'SAFET' && row.channel === 'AMAZON') || (kind === 'EBAY_REPORT' && row.channel === 'EBAY'))
  const [kind, setKind] = useState<ClaimKind>(kinds.find((one) => one === about) ?? kinds.find((one) => one !== 'CARRIER') ?? 'CARRIER')
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const make = () => run(async () => {
    const answer = await press<{ id: string }>(deskOf(row.id, '/claim'), { kind, why: why.trim() })
    if (!answer.data) { setProblem(answer.error); return }
    changedReturn(row.id)
    onClose()
    router.push(returnsHref('claims', { id: answer.data.id }))
  })
  return (
    <AskWindow title="Make a claim" about={<AboutLine row={row} />} size="md" busy={busy} onClose={onClose} foot={<FootWords>Nexus makes the text and the proof ready. You send it.</FootWords>} main={<Button variant="primary" heldReason={busy ? WAIT : why.trim() ? null : 'Write what happened.'} onClick={() => void make()}>Make it ready</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="No claim was made">{problem}</Problem>}
        <PiecesBox row={row} />
        {kinds.length > 1 && <Field label="From whom"><SegmentedControl ariaLabel="From whom" value={kind} onChange={(v) => setKind(v as ClaimKind)} options={kinds.map((one) => ({ value: one, label: CLAIM_KINDS[one].name }))} /></Field>}
        <Field label="What happened" hint={CLAIM_KINDS[kind].rule}><Input value={why} data-autofocus maxLength={200} placeholder="The boots came back worn" onChange={(e) => setWhy(e.target.value)} /></Field>
      </div>
    </AskWindow>
  )
}

const WHY_CLOSE = ['The buyer keeps it', 'It never came back', 'It is written in another return', 'It was a mistake']
export function CloseAsk({ row, onClose }: AskProps) {
  const told = useTold()
  const { busy, run } = usePress()
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const close = () => run(async () => {
    const answer = await press(deskOf(row.id, '/close'), { why: why.trim() })
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(row.id, row.order?.id)
    told.done(`${row.number} is closed without money.`, async () => (await press(deskOf(row.id, '/reopen'))).error)
    onClose()
  })
  return (
    <AskWindow title="Close it without money?" about={<AboutLine row={row} />} size="md" busy={busy} onClose={onClose} foot={<FootWords>Nothing goes to the buyer or the channel</FootWords>} main={<Button variant="danger" heldReason={busy ? WAIT : why.trim() ? null : 'Say why first.'} onClick={() => void close()}>Close the return</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not closed">{problem}</Problem>}
        <div className={s.btns} role="group" aria-label="Reasons to start from">{WHY_CLOSE.map((words) => <FilterChip key={words} pressed={why === words} onClick={() => setWhy(words)}>{words}</FilterChip>)}</div>
        <Field label="Why"><Textarea value={why} rows={2} maxLength={300} data-autofocus onChange={(e) => setWhy(e.target.value)} /></Field>
      </div>
    </AskWindow>
  )
}
