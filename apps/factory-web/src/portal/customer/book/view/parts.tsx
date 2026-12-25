'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, Check, Hourglass, Lock, Mail, Minus, Smartphone, TriangleAlert, type LucideIcon } from 'lucide-react'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { useT } from '../../../../lib/i18n/provider'
import type { Translate } from '../../../../lib/i18n/messages'
import type { BookCustomer, Contact, Money } from '../api'
import { BOOK_NS, KIND_TONE, customerLetters, hasText, mailLink, paidPercent, payStateOf, PAY_TONE, telLink, waLink, type PayState } from '../model'
import type { SaveState } from '../use-book'
import { WhatsAppMark } from './WhatsAppMark'

/**
 * owr-s3-2 — the small parts both grids, the windows and (owr-s3-3) the customer page draw: the customer's letters picture in the tone
 * of its kind (design ccFace + avatar), the three talk buttons (design talkBtns: WhatsApp green, e-mail, phone; a link that opens the
 * brand's OWN app in a new tab, the text ready; nothing is sent; "not given yet" when there is no phone or e-mail), the paid flag and
 * its bar (design ccState, payBar) and the lock note ("This is your own book."). Draw their props; no fetch.
 */

/** The letters picture of a customer: 30 in the grid, 28 in Payments, 34 in the band, 40 in a window (design avatar sizes). */
export function CustomerPicture({ customer, px }: { customer: Pick<BookCustomer, 'name' | 'kind'>; px: 28 | 30 | 34 | 40 }) {
  return (
    <span className={`fw-book-pic is-${px}`}>
      {/* owr-s3-8c (look C-11): the band's 34 keeps the small letters (design avatar 34); only the window's 40 draws them large */}
      <PeoplePicture source={{ name: customer.name, letters: customerLetters(customer.name), colour: KIND_TONE[customer.kind] }} size={px >= 40 ? 'lg' : 'md'} nameBeside />
    </span>
  )
}

/** One talk button: a link to the brand's own app (new tab) — or, without a phone / e-mail, a quiet mark that says why. */
function Talk({ href, kind, label, offLabel, on }: { href: string; kind: 'wa' | 'mail' | 'tel'; label: string; offLabel: string; on: boolean }) {
  // owr-s3-8 (look C-1): the design's phone mark is a mobile phone (prototype `#i-phone` = lucide Smartphone), not a handset.
  const icon = kind === 'wa' ? <WhatsAppMark size={15} /> : kind === 'mail' ? <Mail size={15} aria-hidden /> : <Smartphone size={15} aria-hidden />
  if (!on)
    return (
      <span className={`fw-book-tk is-${kind} is-off`} title={offLabel} aria-hidden="true">
        {icon}
      </span>
    )
  return (
    <a className={`fw-book-tk is-${kind}`} href={href} target={kind === 'tel' ? undefined : '_blank'} rel="noopener noreferrer" title={label} aria-label={label}>
      {icon}
    </a>
  )
}

type TalkPerson = Pick<Contact, 'name' | 'phone' | 'email'> | null

/** The talk links' words, worded by the caller's translator (the band is drawn by the shell, outside the book's words). */
export interface TalkLabels {
  readonly wa: string
  readonly mail: string
  readonly tel: string
  readonly waOff: string
  readonly mailOff: string
  readonly telOff: string
}

export function talkLabelsOf(t: Translate, customer: Pick<BookCustomer, 'name'>, person: TalkPerson, remind?: boolean): TalkLabels {
  const who = (person?.name ?? '').trim() || customer.name
  const wa = remind ? t('talk.remindWa', { name: customer.name }) : t('talk.wa', { name: who })
  const mail = remind ? t('talk.remindMail', { name: customer.name }) : t('talk.mail', { name: who })
  const tel = t('talk.tel', { name: who })
  return { wa, mail, tel, waOff: t('talk.off', { what: wa }), mailOff: t('talk.off', { what: mail }), telOff: t('talk.off', { what: tel }) }
}

/**
 * The three talk links, their words given (owr-s3-8c, look C-11: in the band, which the shell draws, a book word read there showed its
 * key). `only` draws WhatsApp and e-mail alone (the Payments reminder).
 */
export function TalkLinks({ person, text, subject, only, labels }: { person: TalkPerson; text: string; subject: string; only?: 'remind'; labels: TalkLabels }) {
  const phone = person?.phone ?? null
  const email = person?.email ?? null
  return (
    <span className="fw-book-tks">
      <Talk kind="wa" href={waLink(phone, text)} on={hasText(phone)} label={labels.wa} offLabel={labels.waOff} />
      <Talk kind="mail" href={mailLink(email, subject, text)} on={hasText(email)} label={labels.mail} offLabel={labels.mailOff} />
      {only === 'remind' ? null : <Talk kind="tel" href={telLink(phone)} on={hasText(phone)} label={labels.tel} offLabel={labels.telOff} />}
    </span>
  )
}

/**
 * The three talk buttons for a person of a customer (design talkBtns): `text` is the message, ready in WhatsApp and e-mail; `subject`
 * the e-mail's subject. `only` draws WhatsApp and e-mail alone (the Payments reminder). N22 (session 6): none while the phone and the
 * e-mail are hidden from this reader.
 */
export function TalkButtons({ customer, person, text, subject, only, remind }: { customer: Pick<BookCustomer, 'name' | 'detailsHidden'>; person: TalkPerson; text: string; subject: string; only?: 'remind'; remind?: boolean }) {
  const t = useT(BOOK_NS)
  if (customer.detailsHidden) return null
  return <TalkLinks person={person} text={text} subject={subject} only={only} labels={talkLabelsOf(t, customer, person, remind)} />
}

const STATE_ICON: Readonly<Record<PayState, LucideIcon>> = Object.freeze({ NONE: Minus, NOT_PAID: AlertTriangle, PART: Hourglass, FULL: Check })

/**
 * The paid flag (design ccState: "No sale yet" · "Not paid" · "Part paid" · "Paid in full"), its tone and icon; `tail` after a dot.
 * owr-s3-8 (look C-11, C-13): the money strip draws it without the icon (design rec.js moneyStrip: `flag t-…">${w}`), `plain`.
 */
export function PayFlag({ money, tail, plain }: { money: Money | undefined; tail?: string | null; plain?: boolean }) {
  const t = useT(BOOK_NS)
  const state = payStateOf(money)
  return <PayFlagView state={state} words={t(`state.${state}`)} tail={tail} plain={plain} />
}

/** The paid flag with its words given (owr-s3-8c, look C-11: the band, drawn by the shell, cannot read the book's words itself). */
export function PayFlagView({ state, words, tail, plain }: { state: PayState; words: string; tail?: string | null; plain?: boolean }) {
  const Icon = STATE_ICON[state]
  return (
    <span className={`fw-book-flag fw-book-tone-${PAY_TONE[state]}`}>
      {plain ? null : <Icon size={12} aria-hidden />}
      {words}
      {tail ? ` · ${tail}` : ''}
    </span>
  )
}

/** What came in of what was sold, as a thin bar in the flag's tone (design payBar). */
export function PayBar({ money }: { money: Money | undefined }) {
  const t = useT(BOOK_NS)
  const percent = paidPercent(money)
  return (
    <span className={`fw-book-bar fw-book-tone-${PAY_TONE[payStateOf(money)]}`} title={t('pay.percent', { percent })} role="img" aria-label={t('pay.percent', { percent })}>
      <i style={{ width: `${percent}%` }} />
    </span>
  )
}

/** The lock note on top of Your customers (design custPage `note info`). */
export function OwnNote() {
  const t = useT(BOOK_NS)
  return (
    <div className="fw-book-note">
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
    <span className="fw-book-lockline">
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
    <span className={`fw-book-save is-${save.kind}`} role="status" aria-live="polite">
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
