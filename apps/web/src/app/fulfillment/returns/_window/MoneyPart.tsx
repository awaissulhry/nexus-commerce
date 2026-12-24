'use client'

/** Money and papers: every payment and try, the papers, and the guarantee. */
import { useState } from 'react'
import { FileDown, Printer } from 'lucide-react'
import type { ReturnWindow } from '@nexus/shared/returns'
import { Card, Field, useNarrow } from '@/design-system/components'
import { Code128 } from '@/design-system/components/LabelPreview'
import { Button, Input, Tag } from '@/design-system/primitives'
import { creditNoteXml, giveNumber, saveGuarantee, withdrawalForm } from '../_lib/api'
import { printPapers } from '../_lib/returnPaper'
import { useTold } from '../_lib/useTold'
import { moment } from '../_lib/words'
import type { ReturnActs } from '../_asks/useReturnActs'
import { usePress, WAIT } from '../_asks/ask'
import { SumList } from './Overview'
import { changedReturn } from './useReturn'
import s from './returnWindow.module.css'

export function MoneyPart({ data, acts }: { data: ReturnWindow; acts: ReturnActs }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const { row, papers, money } = data
  const size = narrow ? 'md' as const : 'sm' as const
  const now = new Date()
  const file = (work: () => Promise<string | null>) => run(async () => { const wrong = await work(); if (wrong) told.fail(wrong) })
  const number = (refundId: string) => run(async () => { const answer = await giveNumber(refundId); if (answer.error) told.fail(answer.error); else { changedReturn(row.id); told.done(answer.data?.creditNoteNumber ? `Credit note ${answer.data.creditNoteNumber}.` : 'The credit note has its number.') } })
  const paid = money.history.filter((one) => one.tone === 'success')
  const withNote = money.history.find((one) => one.creditNote)
  return (
    <div className={s.grid}>
      <div className={s.col}>
        <Card header="Papers" headingLevel={3} padded={false}>
          <div className={s.paper}><span><span className={s.name}>Return paper with bar code</span><span className={s.sub}>For the parcel. The scan station reads it</span><span className={s.barcode}><Code128 value={papers.barcode} label={`Bar code ${papers.barcode}`} /></span></span><Button size={size} touch={narrow} onClick={() => printPapers([row])}><Printer size={13} aria-hidden />Print</Button></div>
          <div className={s.paper}><span><span className={s.name}>Withdrawal form</span><span className={s.sub}>In Italian and English</span></span><Button size={size} touch={narrow} heldReason={busy ? WAIT : papers.withdrawalForm ? null : 'There is no order for it yet.'} onClick={() => void file(() => withdrawalForm(row.id, row.number))}><FileDown size={13} aria-hidden />Save the PDF</Button></div>
          <div className={s.paper}><span><span className={s.name}>Credit note{withNote ? ` ${withNote.creditNote}` : ''}</span><span className={s.sub}>{withNote ? 'Only the pieces that came back are in it' : papers.creditNoteNeeded ?? 'Nexus gives it a number when the money is paid'}</span></span>
            {withNote ? <Button size={size} touch={narrow} heldReason={busy ? WAIT : null} onClick={() => void file(() => creditNoteXml(withNote.id))}><FileDown size={13} aria-hidden />Save the XML</Button>
              : <Button size={size} touch={narrow} heldReason={busy ? WAIT : papers.creditNoteNeeded ?? (paid.find((one) => one.canNumber) ? null : 'First pay the money back.')} onClick={() => { const one = paid.find((x) => x.canNumber); if (one) void number(one.id) }}>Give a number</Button>}
          </div>
        </Card>
        <Card header="Payments and tries" headingLevel={3}>
          {money.history.length === 0 ? <p className={s.note}>Nothing was paid back yet.</p> : <ul className={s.notes}>{money.history.map((one) => <li key={one.id}><span className={s.noteWords}><b>{moment(one.at, now)}</b> · {one.words}{one.sub && <span className={s.sub}>{one.sub}</span>}</span><Tag tone={one.tone}>{one.tone === 'success' ? 'Paid' : one.tone === 'danger' ? 'Failed' : one.tone === 'warning' ? 'Not sure' : 'Noted'}</Tag></li>)}</ul>}
          {row.money.code === 'unknown' && <div className={s.btns}><Button size={size} touch={narrow} onClick={() => acts.ask('compare', row)}>Compare with {row.channelName}</Button></div>}
        </Card>
        <Guarantee data={data} />
      </div>
      <div className={s.col}><Card header="The money" headingLevel={3}><SumList data={data} />{money.note && <p className={`${s.note} ${s.foot}`}>{money.note}</p>}</Card></div>
    </div>
  )
}

const RESULTS = [{ id: 'REPAIR', label: 'Repair' }, { id: 'REPLACE', label: 'New piece' }, { id: 'REFUND', label: 'Money back' }, { id: 'REJECTED', label: 'Say no' }] as const
/** For goods that broke in use: what was decided, and the number of the maker. It records; money goes by “Pay back”. */
function Guarantee({ data }: { data: ReturnWindow }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const { guarantee, row } = data
  const [maker, setMaker] = useState(guarantee.makerNumber ?? '')
  const save = (body: Record<string, unknown>, words: string, back?: Record<string, unknown>) => run(async () => {
    const answer = await saveGuarantee(row.id, body)
    if (answer.error) { told.fail(answer.error); return }
    changedReturn(row.id)
    told.done(words, back ? async () => (await saveGuarantee(row.id, back)).error : undefined)
  })
  return (
    <Card header="Guarantee" description="For goods that broke in use" headingLevel={3}>
      <p className={s.note}>{guarantee.result ? `Decided: ${RESULTS.find((one) => one.id === guarantee.result)?.label.toLowerCase() ?? guarantee.result.toLowerCase()}.` : guarantee.type === 'STANDARD' ? 'Not a guarantee case. Press a button if it is one.' : 'A guarantee case. Nothing is decided yet.'}</p>
      <div className={s.btns} role="group" aria-label="What was decided">
        {RESULTS.map((one) => <Button key={one.id} size={narrow ? 'md' : 'sm'} touch={narrow} active={guarantee.result === one.id} aria-pressed={guarantee.result === one.id} heldReason={busy ? WAIT : null} onClick={() => void save({ warrantyResolution: one.id, warrantyStatus: one.id }, `Guarantee: ${one.label.toLowerCase()}.${one.id === 'REFUND' ? ' Now press “Pay back”.' : ''}`, { warrantyResolution: guarantee.result, warrantyStatus: guarantee.status })}>{one.label}</Button>)}
      </div>
      <div className={s.noteRow}><Field label="Number of the maker"><Input size={narrow ? 'md' : 'sm'} value={maker} maxLength={80} onChange={(e) => setMaker(e.target.value)} /></Field><Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={busy ? WAIT : maker.trim() === (guarantee.makerNumber ?? '') ? 'Nothing changed.' : null} onClick={() => void save({ manufacturerRef: maker.trim() || null }, 'The number is saved.', { manufacturerRef: guarantee.makerNumber })}>Save</Button></div>
    </Card>
  )
}
