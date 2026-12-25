'use client'

import { useState } from 'react'
import { AlertTriangle, Check, CheckCheck, Hourglass } from 'lucide-react'
import { Button, FilterChip, Input, RadioCard } from '@nexus/ui/primitives'
import { Field } from '@nexus/ui/components'
import { DateField, Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { PAY_METHODS, type BookCustomer, type PayMethod, type Payment, type PaymentInput } from '../api'
import { AMOUNT_MAX, BOOK_NS, aboveOpen, dayIn, minorToTyped, parseAmount, payDayProblem, roomWithout } from '../model'
import { CustomerPicture } from './parts'
import { SERVER_DAY_ZONE } from '../../../../lib/i18n/clock'

/**
 * owr-s3-2 — the PAYMENT WINDOW (design payModal, R28 a; walks 31): ONE clear question — did the customer pay all, or a part? Full
 * payment · € n (what is open) or Part payment; how it was paid (Bank transfer · Cash · Card · PayPal · Other); the date (today or before,
 * never before 2000); a note. An amount above what is open is not stopped (a customer can pay too much) but the window says so before
 * Save. The same window changes a payment (`payment`): no choices, "Save the change". A centred window, 520 wide (a sheet on a phone).
 * Money in minor units; the typed amount may be a sum (`=200+50`), worked out exactly.
 *
 * owr-s3-8 (look C-6, C-7, C-16; design `.choice`, `.amt`, `.mgrid2`, `.mfield .pchip`): each choice has its icon tile at the left and
 * its round mark at the right; the amount is typed big and bold from the left, 190 wide; the date takes 170, the note the rest; the
 * "How was it paid?" chips stand 34 high.
 */
export interface PaymentWindowProps {
  readonly customer: BookCustomer
  /** The payment to change; absent: a new one. */
  readonly payment?: Payment | null
  readonly money: (minor: number) => string
  readonly onCancel: () => void
  /** Saves; answers the refusal's words, or null when it was taken. */
  readonly onSave: (input: PaymentInput) => Promise<string | null>
}

export function PaymentWindow({ customer, payment, money, onCancel, onSave }: PaymentWindowProps) {
  const t = useT(BOOK_NS)
  const sums = customer.money ?? { sold: 0, received: 0, open: 0, over: 0 }
  const open = sums.open
  const edit = !!payment
  // what is open without the payment being changed (its room)
  const room = roomWithout(customer.money, payment?.amount ?? 0)
  const today = dayIn(new Date(), SERVER_DAY_ZONE)
  const [mode, setMode] = useState<'full' | 'part'>(edit ? 'part' : open > 0 ? 'full' : 'part')
  const [method, setMethod] = useState<PayMethod>(payment?.method ?? 'BANK_TRANSFER')
  const [typed, setTyped] = useState(payment ? minorToTyped(payment.amount) : '')
  const [day, setDay] = useState(payment?.paidOn ?? today)
  const [note, setNote] = useState(payment?.note ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const amount = parseAmount(typed)
  const above = mode === 'part' ? aboveOpen(amount, room) : 0

  const save = async () => {
    setProblem(null)
    let input: PaymentInput['amount']
    if (mode === 'full') {
      if (open <= 0) return setProblem(t('win.nothingOpen'))
      input = { full: true, open }
    } else {
      if (amount === undefined) return setProblem(t('pay.badAmount'))
      if (amount === null || amount <= 0) return setProblem(t('win.typeAmount'))
      if (amount > AMOUNT_MAX) return setProblem(t('pay.tooBig', { amount: money(AMOUNT_MAX) }))
      input = { minor: amount }
    }
    const dayWrong = payDayProblem(day, today)
    if (dayWrong) return setProblem(dayWrong === 'future' ? t('win.dayFuture') : t('win.dayEarly'))
    setBusy(true)
    try {
      const refused = await onSave({ amount: input, paidOn: day, method, note: note.trim().slice(0, 200) })
      if (refused) setProblem(refused)
    } finally {
      setBusy(false)
    }
  }

  const title = edit ? t('win.change') : t('win.received')
  const saveWords = edit ? t('win.saveChange') : mode === 'full' ? t('win.saveFull', { amount: money(open) }) : t('win.savePart')
  return (
    <Modal
      open
      onClose={onCancel}
      size="md"
      className="fw-book-win"
      width={520} // owr-s3-13 (owr-b-18 18.1; prototype `.modal.paymodal` v2.css:852): the design's 520 from the frame, not book.css
      title={
        <span className="fw-book-mtitle">
          <CustomerPicture customer={customer} px={40} />
          <span className="fw-book-mtitle-t">
            <span>{title}</span>
            <small>{customer.name}</small>
          </span>
        </span>
      }
      footer={
        <>
          <Button onClick={onCancel}>{t('win.cancel')}</Button>
          <Button variant="primary" onClick={() => void save()} heldReason={busy ? t('grid.saving') : null}>
            <Check size={14} aria-hidden />
            {saveWords}
          </Button>
        </>
      }
    >
      <div className="fw-book-winbody">
        <div className="fw-book-money is-three">
          <div>
            <div className="fw-book-money-k">{t('win.sold')}</div>
            <div className="fw-book-money-v">{money(sums.sold)}</div>
          </div>
          <div>
            <div className="fw-book-money-k">{t('win.receivedK')}</div>
            <div className="fw-book-money-v">{money(sums.received)}</div>
          </div>
          <div className="is-owe">
            <div className="fw-book-money-k">{sums.over > 0 ? t('win.over') : t('win.remaining')}</div>
            <div className="fw-book-money-v">{money(sums.over > 0 ? sums.over : Math.max(0, open))}</div>
          </div>
        </div>
        {edit ? null : (
          <div className="fw-book-choices" role="radiogroup" aria-label={title}>
            {open > 0 ? (
              <RadioCard
                name="fw-bk-paymode"
                checked={mode === 'full'}
                selected={mode === 'full'}
                onChange={() => setMode('full')}
                title={
                  <span className="fw-book-choice">
                    <span className="fw-book-chi" aria-hidden>
                      <CheckCheck size={17} />
                    </span>
                    {t('win.full', { amount: money(open) })}
                  </span>
                }
                description={t('win.fullSub')}
              />
            ) : null}
            <RadioCard
              name="fw-bk-paymode"
              checked={mode === 'part'}
              selected={mode === 'part'}
              onChange={() => setMode('part')}
              title={
                <span className="fw-book-choice">
                  <span className="fw-book-chi" aria-hidden>
                    <Hourglass size={17} />
                  </span>
                  {t('win.part')}
                </span>
              }
              description={t('win.partSub')}
            />
          </div>
        )}
        {mode === 'part' ? (
          <Field label={t('win.amount')}>
            <span className="fw-book-amtwrap">
              <Input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                prefix="€"
                affix="outside"
                inputMode="decimal"
                maxLength={24}
                placeholder="0"
                aria-label={t('win.amountLabel')}
                className="fw-book-amt-in fw-money-input"
                fieldClassName="fw-book-amt"
              />
            </span>
          </Field>
        ) : null}
        {above > 0 ? (
          <p className="fw-book-warn" role="status">
            <AlertTriangle size={14} aria-hidden />
            <span>{t('win.warn', { more: money(above), open: money(Math.max(0, room)) })}</span>
          </p>
        ) : null}
        <div className="fw-book-field">
          <span className="fw-book-field-k" id="fw-bk-how">
            {t('win.how')}
          </span>
          <span className="fw-book-chips" role="group" aria-labelledby="fw-bk-how">
            {PAY_METHODS.map((each) => (
              <FilterChip key={each} pressed={method === each} onClick={() => setMethod(each)}>
                {t(`method.${each}`)}
              </FilterChip>
            ))}
          </span>
        </div>
        <div className="fw-book-grid2 is-date">
          <Field label={t('win.date')}>
            <DateField value={day} onChange={setDay} max={today} min="2000-01-01" ariaLabel={t('win.dateLabel')} />
          </Field>
          <Field label={t('win.note')}>
            <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder={t('win.notePh')} />
          </Field>
        </div>
        {problem ? (
          <p className="fw-book-refused" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}
