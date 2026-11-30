'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, Check, Hourglass, Lock, Mail, Minus, Phone, TriangleAlert, type LucideIcon } from 'lucide-react'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { useT } from '../../../../lib/i18n/provider'
import type { BookKind, BookOrder, Money, PayState } from '../api'
import { BOOK_NS, KIND_TONE, customerLetters, hasText, mailLink, orderHref, paidPercent, payStateOf, pictureOf, PAY_TONE, telLink, waLink, type MainContact } from '../model'
import type { SaveState } from '../use-book'
import { WhatsAppMark } from './WhatsAppMark'

/**
 * owr-s3-2 — the small parts both grids, the windows and (owr-s3-3) the customer page draw: the customer's letters picture in the tone
 * of its kind (design ccFace + avatar), the three talk buttons (design talkBtns: WhatsApp green, e-mail, phone; a link that opens the
 * brand's OWN app in a new tab, the text ready; nothing is sent; "not given yet" when there is no phone or e-mail), the paid flag and
 * its bar (design ccState, payBar) and the lock note ("This is your own book."). Draw their props; no fetch.
 */

/** The letters picture of a customer: 30 in the grid, 28 in Payments, 34 in the band, 40 in a window (design avatar sizes). */
export function CustomerPicture({ customer, px }: { customer: { readonly name: string; readonly kind: BookKind }; px: 28 | 30 | 34 | 40 }) {
  return (
    <span className={`fw-bk-pic is-${px}`}>
      <PeoplePicture source={{ name: customer.name, letters: customerLetters(customer.name), colour: KIND_TONE[customer.kind] }} size={px >= 34 ? 'lg' : 'md'} nameBeside />
    </span>
  )
}

/** One talk button: a link to the brand's own app (new tab) — or, without a phone / e-mail, a quiet mark that says why. */
function Talk({ href, kind, label, offLabel, on }: { href: string; kind: 'wa' | 'mail' | 'tel'; label: string; offLabel: string; on: boolean }) {
  const icon = kind === 'wa' ? <WhatsAppMark size={15} /> : kind === 'mail' ? <Mail size={15} aria-hidden /> : <Phone size={15} aria-hidden />
  if (!on)
    return (
      <span className={`fw-bk-tk is-${kind} is-off`} title={offLabel} aria-hidden="true">
        {icon}
      </span>
    )
  return (
    <a className={`fw-bk-tk is-${kind}`} href={href} target={kind === 'tel' ? undefined : '_blank'} rel="noopener noreferrer" title={label} aria-label={label}>
      {icon}
    </a>
  )
}

/**
 * The three talk buttons for a person of a customer (design talkBtns): `text` is the message, ready in WhatsApp and e-mail; `subject`
 * the e-mail's subject. `only` draws WhatsApp and e-mail alone (the Payments reminder).
 */
export function TalkButtons({ customer, person, text, subject, only, remind }: { customer: { readonly name: string }; person: MainContact | null; text: string; subject: string; only?: 'remind'; remind?: boolean }) {
  const t = useT(BOOK_NS)
  const who = (person?.name ?? '').trim() || customer.name
  const phone = person?.phone ?? null
  const email = person?.email ?? null
  const wa = remind ? t('talk.remindWa', { name: customer.name }) : t('talk.wa', { name: who })
  const mail = remind ? t('talk.remindMail', { name: customer.name }) : t('talk.mail', { name: who })
  const tel = t('talk.tel', { name: who })
  return (
    <span className="fw-bk-tks">
      <Talk kind="wa" href={waLink(phone, text)} on={hasText(phone)} label={wa} offLabel={t('talk.off', { what: wa })} />
      <Talk kind="mail" href={mailLink(email, subject, text)} on={hasText(email)} label={mail} offLabel={t('talk.off', { what: mail })} />
      {only === 'remind' ? null : <Talk kind="tel" href={telLink(phone)} on={hasText(phone)} label={tel} offLabel={t('talk.off', { what: tel })} />}
    </span>
  )
}

const STATE_ICON: Readonly<Record<PayState, LucideIcon>> = Object.freeze({ NO_SALE: Minus, NOT_PAID: AlertTriangle, PART_PAID: Hourglass, PAID: Check })

/** The paid flag (design ccState: "No sale yet" · "Not paid" · "Part paid" · "Paid in full"), its tone and icon; `tail` after a dot. */
export function PayFlag({ money, tail }: { money: Money | undefined; tail?: string | null }) {
  const t = useT(BOOK_NS)
  const state = payStateOf(money)
  const Icon = STATE_ICON[state]
  return (
    <span className={`fw-bk-flag fw-bk-tone-${PAY_TONE[state]}`}>
      <Icon size={12} aria-hidden />
      {t(`state.${state}`)}
      {tail ? ` · ${tail}` : ''}
    </span>
  )
}

/** What came in of what was sold, as a thin bar in the flag's tone (design payBar). */
export function PayBar({ money }: { money: Money | undefined }) {
  const t = useT(BOOK_NS)
  const percent = paidPercent(money)
  return (
    <span className={`fw-bk-bar fw-bk-tone-${PAY_TONE[payStateOf(money)]}`} title={t('pay.percent', { percent })} role="img" aria-label={t('pay.percent', { percent })}>
      <i style={{ width: `${percent}%` }} />
    </span>
  )
}

/** The lock note on top of Your customers (design custPage `note info`). */
export function OwnNote() {
  const t = useT(BOOK_NS)
  return (
    <div className="fw-bk-note">
      <Lock size={18} aria-hidden />
      <p>
        <b>{t('own.lead')}</b> {t('own.body')}
      </p>
    </div>
  )
}

/** A quiet line with the lock (a grid's bar and foot, a page's foot). */
export function LockLine({ children }: { children: ReactNode }) {
  return (
    <span className="fw-bk-lockline">
      <Lock size={12} aria-hidden />
      {children}
    </span>
  )
}

/** The autosave's words at a grid's top right: "✓ Autosave on" · "Saving…" · "Saved" · a refusal (said to a screen reader too). */
export function SaveWords({ save }: { save: SaveState }) {
  const t = useT(BOOK_NS)
  const icon = save.kind === 'saving' ? <Hourglass size={12} aria-hidden /> : save.kind === 'refused' ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  const words = save.kind === 'refused' ? save.words : save.kind === 'saving' ? t('grid.saving') : save.kind === 'saved' ? t('grid.saved') : t('grid.autosave')
  return (
    <span className={`fw-bk-save is-${save.kind}`} role="status" aria-live="polite">
      {icon}
      {words}
    </span>
  )
}

/** A file the API made (the export), saved by the browser under its name. */
export function saveFile(bytes: Uint8Array, name: string, type: string): void {
  if (typeof window === 'undefined') return
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The first order of a customer as a chip: its picture and "#13" (a Draft or Sent order: "#"), a door to the order. */
export function OrderChip({ order, prefix, pictures }: { order: BookOrder | null; prefix: string; pictures: ReadPictures | null }) {
  if (!order) return <span className="fw-bk-ochip is-quiet">#</span>
  const number = order.yourNumber ? `#${order.yourNumber.seq}` : '#'
  const picture = pictureOf(order)
  return (
    <Link className="fw-bk-ochip" href={orderHref(prefix, order)} title={order.subject ?? undefined}>
      <RecordPicture source={picture.source} recordId={picture.id} number={number} size="log" read={pictures} />
      <span>{number}</span>
    </Link>
  )
}
