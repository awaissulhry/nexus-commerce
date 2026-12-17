'use client'

import { useState } from 'react' // owr-s3-asks
import { Banknote, Check, Undo2, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate, formatLegalMoney } from '../../../../../../lib/i18n/format'
import { useLocale } from '../../../../../../lib/i18n/provider'
import type { Locale } from '../../../../../../lib/i18n/locales' // owr-s4-f9
import { Modal, Textarea } from '../../../../../../lib/i18n/ds-parts' // owr-s3-asks
import type { PaymentNotice } from '../../band/api'
import { useFlowWords } from '../../flow-words'
import './flow-money.css'

/**
 * owb-of6 step 3 (design plan § 5m; R37: the customer's "I paid" is a NOTICE, it changes nothing owed) — the Money tab's new parts:
 *  - "<customer> says it paid": owr-s4-f9 (row 32) moved it into Payments (NoticesGroup) with Record it… / Not found.
 *  - "Paid too much" when the order's total went below what is paid (price grain only).
 *  - The Waiting entry on Changes: open notices, a door to Money.
 * Draws its model; fetches nothing (the container reads and answers).
 */

const dayOf = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value)

type FlowWords = ReturnType<typeof useFlowWords>

/**
 * owr-s4-f9 (OFFICE-ORDERS row 32; P rec.js:669 the row, :701 the Record a payment window's note): a notice in P's words — "<customer> says
 * it paid: €X · how · day · ref …"; the amount only with the price grain (the read sends it only then). The group's rows and the window's
 * note read it.
 */
export function noticeLineOf(notice: PaymentNotice, ctx: { readonly customer: string; readonly price: boolean; readonly locale: Locale; readonly f: FlowWords }): string {
  // owr-b-10: a payment notice — a legal amount keeps its cents.
  const amount = ctx.price && notice.amount !== undefined ? formatLegalMoney(notice.amount / 100, notice.currency, ctx.locale) : null
  const says = ctx.f('notices.says', { customer: ctx.customer || ctx.f('notices.customer') })
  return [amount ? `${says}: ${amount}` : says, notice.method, formatDate(dayOf(notice.paidOn), { locale: ctx.locale }), notice.note ? ctx.f('notices.ref', { ref: notice.note }) : null].filter((part): part is string => !!part).join(' · ')
}

/**
 * owr-s4-f9 (OFFICE-ORDERS row 32; P rec.js:668-674) — the customer's "I paid" notices INSIDE Payments, between the plan's steps and
 * Payments received: the open ones only (P lists the office's `open` notices). payments.record answers each: "Record it…" (the Record a
 * payment window filled from the notice; after the save the notice is answered RECORDED) · "Not found" (DISMISSED). Anyone else reads the
 * words and "Waits for a check", no button. A notice changes nothing owed (R37). `#payment-notices` stays: the Overview's waiting row opens
 * it. P's "Not found → a message to the customer in the chat" is not built (named).
 */
export function NoticesGroup({ notices, customer, may, price, busy, problem, recordOf, onNotFound }: {
  readonly notices: readonly PaymentNotice[]
  readonly customer: string
  /** payments.record */
  readonly may: boolean
  /** the price grain */
  readonly price: boolean
  readonly busy: string | null
  readonly problem: string | null
  /** "Record it…": its press and why it is held (null: free); null: the notice's step has no payment request on this page. */
  readonly recordOf?: (notice: PaymentNotice) => { readonly held: string | null; readonly onPress: () => void } | null
  readonly onNotFound?: (noticeId: string, words: string | null) => void
}) {
  const f = useFlowWords()
  const locale = useLocale()
  // owr-s3-asks (N14 item 5): "Not found…" — the words the customer reads with the answer (optional; never an amount).
  const [asked, setAsked] = useState<{ readonly id: string; readonly words: string } | null>(null)
  const open = notices.filter((notice) => notice.state === 'OPEN')
  if (open.length === 0) return null
  const title = f('notices.says', { customer: customer || f('notices.customer') })
  return (
    <div id="payment-notices" className="fw-om-pgrp" role="group" aria-label={title} tabIndex={-1}>
      <div className="fw-om-pgrp-h">
        {title}
        <span className="fw-om-pgrp-n">{open.length}</span>
      </div>
      {problem ? <Banner tone="danger" title={problem.startsWith('notices.') ? f(problem) : problem} /> : null}
      <ul className="fw-flow-notices">
        {open.map((notice) => {
          const record = may ? (recordOf?.(notice) ?? null) : null
          return (
            <li key={notice.id} className="fw-flow-notice">
              <Banknote size={16} aria-hidden />
              <span className="fw-flow-notice-words">
                {noticeLineOf(notice, { customer, price, locale, f })}
                <small className="fw-flow-notice-check">{f('notices.check')}</small>
              </span>
              {/* A button you may not use is not drawn: only payments.record answers; anyone else reads the words. */}
              {may ? (
                <span className="fw-flow-notice-acts">
                  <Button size="sm" variant="secondary" heldReason={busy ? f('notices.busy') : record ? record.held : f('notices.noRequest')} onClick={() => record?.onPress()}>
                    <Check size={14} aria-hidden /> {f('notices.record')}
                  </Button>
                  <Button size="sm" variant="quiet" heldReason={busy ? f('notices.busy') : null} onClick={() => setAsked({ id: notice.id, words: '' })}>
                    <X size={14} aria-hidden /> {f('notices.notFound')}
                  </Button>
                </span>
              ) : (
                <Tag tone="warning">{f('notices.waits')}</Tag>
              )}
            </li>
          )
        })}
      </ul>
      {asked ? (
        <Modal
          open
          size="md"
          onClose={() => setAsked(null)}
          title={f('notices.notFoundTitle')}
          footer={
            <>
              <span className="grow" />
              <Button size="sm" onClick={() => setAsked(null)}>
                {f('notices.cancel')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  onNotFound?.(asked.id, asked.words.trim() || null)
                  setAsked(null)
                }}
              >
                {f('notices.notFoundSend')}
              </Button>
            </>
          }
        >
          <Field label={f('notices.words')} hint={f('notices.wordsHint')}>
            <Textarea value={asked.words} rows={3} maxLength={500} autoFocus onChange={(event) => setAsked({ ...asked, words: event.target.value })} />
          </Field>
        </Modal>
      ) : null}
    </div>
  )
}

/** "€ 40,00 is paid too much" — the order's total went below what is paid (price grain only; the amount in minor units). */
export function PaidTooMuch({ over, currency }: { readonly over: number; readonly currency: string }) {
  const f = useFlowWords()
  const locale = useLocale()
  // owr-b-10: what is paid too much is a payment — a legal amount keeps its cents.
  const amount = formatLegalMoney(over / 100, currency, locale)
  return <Banner tone="warning" title={f('money.paidTooMuch', { amount })} />
}

/**
 * owr-s2-4 step 4 (O15; prototype rec.js payTakeOut + qUndoToast) — "Taking out the payment… · Undo": the line while the 6 s run. It says
 * "Taking out…" (never "Taken out") so nobody leaves thinking it is done; Undo stops it and nothing is sent.
 */
export function TakingOut({ onUndo }: { readonly onUndo?: () => void }) {
  const f = useFlowWords()
  return (
    <Banner
      tone="info"
      title={f('owr.money.takingOut')}
      action={
        <Button size="sm" variant="secondary" onClick={() => onUndo?.()}>
          <Undo2 size={14} aria-hidden /> {f('owr.money.undo')}
        </Button>
      }
    >
      {f('owr.money.takingOutHint')}
    </Banner>
  )
}
