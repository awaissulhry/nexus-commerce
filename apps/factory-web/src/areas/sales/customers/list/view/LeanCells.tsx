'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { AlertTriangle, ChevronRight, MessageSquare, Pause } from 'lucide-react'
import { departmentToneClass } from '../../../../../lib/department/model'
import { formatDate } from '../../../../../lib/i18n/format'
import type { Locale } from '../../../../../lib/i18n/locales'
import type { Translate } from '../../../../../lib/i18n/messages'
import type { Unread } from '../../../../../lib/last-message-cell/model'
import type { PartyRow } from '../../../../parties/_shared/api'
import { partyName, recordHref, SIDES } from '../../../../parties/_shared/model'
import { StatusPill } from '../../../../parties/_shared/view/parts'
import { CustomerLetter } from '../../record/view/CustomerBandParts'
import type { CustomerWork } from '../api'
import { workDoor } from '../doors'
import { leanCardLineOf, type LeanChip } from '../lean'
import { officeDataOf } from '../model'
import '../../../../../lib/department/department.css'
import '../../../../../lib/orders-sheet/view/office-cards.css'
import '../list.css'

/**
 * owr-s2-10c step 2 (O8, look round 2 Batch F C-O8; prototype rec.js custList :254-260, ui.js `avatar`, v2.css `.flag` / `.qcard`) — the
 * cells of the customers list's design face: the Customer cell (the round letter · the name · the code), the chips in the design's words
 * and tones (the count first: "1 late", "2 in production"; each a door to exactly what it counts), Next promise (the date, a red "Late"
 * when an order of the customer is late) and the phone card (the letter, the name, "n orders in work · next promise <date>", the chips).
 * DS tokens only (the department tone classes = the ten DS group tones); fetches nothing.
 */

/** The words of a chip (`c` = customers-list, `p` = parties). */
export function leanChipText(chip: LeanChip, c: Translate, p: Translate): string {
  return chip.ns === 'parties' ? p(chip.key, { count: chip.count }) : c(chip.key, { count: chip.count })
}

/**
 * The chips of a cell, all of them, wrapping (prototype `row wrap`, gap 5 px); none: `empty`. owr-s2-21 (prototype rec.js:263, `custHeld`):
 * `held` puts the red "On hold" flag with its pause mark FIRST — a plain flag as the design's (no door: the hold lives on the Terms tab).
 */
export function LeanChips({ chips, prefix, partyId, c, p, empty, held = false }: { chips: readonly LeanChip[]; prefix: string; partyId: string; c: Translate; p: Translate; empty: ReactNode; held?: boolean }) {
  if (chips.length === 0 && !held) return <>{empty}</>
  return (
    <span className="fw-cl-lean-chips">
      {held ? (
        <span className={`fw-oc-flag fw-cl-lean-chip ${departmentToneClass('red')}`} title={c('lean.onHoldHint')} data-chip="onHold">
          <Pause size={12} aria-hidden />
          {c('lean.onHold')}
        </span>
      ) : null}
      {chips.map((chip) => {
        const Icon = chip.icon
        const text = leanChipText(chip, c, p)
        return (
          <Link key={chip.id} className={`fw-oc-flag fw-cl-lean-chip ${departmentToneClass(chip.tone)}`} href={workDoor(prefix, partyId, chip.door)} title={text} data-chip={chip.id}>
            {Icon ? <Icon size={12} aria-hidden /> : null}
            {text}
          </Link>
        )
      })}
    </span>
  )
}

/** The Customer cell as the design: the round letter, the name (the record's link), the code; a state other than Active and the office chip stay. */
export function LeanCustomerName({ row, prefix, c }: { row: PartyRow; prefix: string; c: Translate }) {
  const name = partyName(row)
  const office = officeDataOf(row)
  const what = office.map((code) => c(`office.${code}`)).join(' · ')
  return (
    <span className="fw-cl-lean-customer">
      <CustomerLetter name={name} />
      <Link className="fw-cl-name" href={recordHref(prefix, SIDES.customers, row.id)} tabIndex={-1} title={row.tradeName && row.tradeName !== row.legalName ? `${name} · ${row.legalName}` : name}>
        {name}
      </Link>
      <span className="fw-pty-code fw-cl-lean-code">{row.code}</span>
      {row.status !== 'ACTIVE' && <StatusPill status={row.status} />}
      {office.length > 0 && (
        <Link className="fw-cl-office" href={`${recordHref(prefix, SIDES.customers, row.id, 'terms')}#party-identity`} title={c('office.hint', { what })} aria-label={c('office.hint', { what })}>
          <AlertTriangle size={11} aria-hidden />
          {c('office.chip')}
        </Link>
      )}
    </span>
  )
}

/** Next promise as the design: the date, and the red "Late" chip when an order of the customer is late; no date: "—". */
export function LeanPromiseCell({ work, today, locale, c }: { work: Pick<CustomerWork, 'phases' | 'nextPromise' | 'late'>; today: string; locale: Locale; c: Translate }) {
  const { promise } = leanCardLineOf(work, today)
  const late = work.late > 0 ? <span className={`fw-oc-flag ${departmentToneClass('red')}`}>{c('lean.late')}</span> : null
  if (!promise) return late ?? <span className="fw-cl-quiet">—</span>
  return (
    <span className="fw-cl-lean-promise">
      <span className="fw-cl-promise-date">{formatDate(`${promise}T12:00:00Z`, { locale })}</span>
      {late}
    </span>
  )
}

/**
 * owr-s2-29 (look round 3, C-O8; prototype rec.js custList `nm ? <span class="flag t-blue">${ic('msg')}${nm} new</span> : '—'`): New messages
 * as the design — the reader's new messages of this customer as ONE blue chip with the message mark ("2 new"; a door to the conversation at
 * the first new one), else a quiet "—" (also where the reader may not read the thread).
 */
export function LeanMessagesCell({ unread, href, record, c }: { unread: Unread | undefined; href: string; record: string; c: Translate }) {
  const count = unread && unread.readable !== false ? unread.newCount : 0
  if (count <= 0) return <span className="fw-cl-quiet">—</span>
  const words = c('lean.newMessages', { count })
  return (
    <Link className={`fw-oc-flag fw-cl-lean-chip ${departmentToneClass('blue')}`} href={href} title={c('lean.newMessagesHint', { count, record })} data-chip="messages">
      <MessageSquare size={12} aria-hidden />
      {words}
    </Link>
  )
}

/** The phone card's head (prototype qcard): the letter, the name in bold, "n orders in work · next promise <date>", the arrow. */
export function LeanCardHead({ row, work, today, locale, c }: { row: PartyRow; work: CustomerWork | undefined; today: string; locale: Locale; c: Translate }) {
  const name = partyName(row)
  const line = work ? leanCardLineOf(work, today) : null
  return (
    <span className="fw-cl-lean-card">
      <CustomerLetter name={name} />
      <span className="fw-cl-lean-card-words">
        <b className="fw-cl-lean-card-name">{name}</b>
        {line ? (
          <small className="fw-cl-lean-card-line">
            {c('lean.cardInWork', { count: line.inWork })}
            {line.promise ? ` · ${c('lean.cardPromise', { date: formatDate(`${line.promise}T12:00:00Z`, { locale }) })}` : ''}
          </small>
        ) : null}
      </span>
      <ChevronRight size={16} aria-hidden className="fw-cl-lean-card-go" />
    </span>
  )
}
