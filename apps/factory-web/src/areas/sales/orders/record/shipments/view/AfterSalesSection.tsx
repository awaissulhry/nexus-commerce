'use client'

import { useState } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react' // owr-s2-36 step 3: the design's `undo` sprite is the round arrow
import Link from 'next/link'
import { Pill, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import { complaintHref, returnHref } from '../../links/model'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit' // F-OS-104: the Production kit, in place
import { afterSalesOf, claimRowsOf, type CaseRow } from '../after-sales'
import { ddmmOf } from '../../../../../../lib/record-thread/files-view/day' // owr-s2-39a: the design's "24/11 10:00" (fmtT)
import { Button } from '@nexus/ui/primitives' // F-OS-303
import { afterSalesDoorsOf } from '../doors' // F-OS-303
import { kitId } from './hrefs'
import { sentenceOf, useShipSay } from './say'

/**
 * F-OS-104 (order SHIPMENTS tab, 10-design §6) — section 3 "Complaints & returns" (#after-sales; replaces the order links' card on this
 * tab), drawn: titled by what the reader may see; the answer ("2 open · 1 waiting for your yes · 1 closed"); ONE list, newest first —
 * Case (kind + number, a real link to its page) · About (its shipment's row, or the whole order) · What · Status · Next — the closed
 * cases behind "Show N closed", "Showing the latest 50" when the list is cut. Nothing reported: one line. Neither right: no section.
 * F-OS-303 → owr-s2-33 (W-14f; prototype ship.js:168): ONE "Log a complaint or a return…" on the head (the design's alert icon) once
 * something left — the design's ONE window, which the container mounts (record/claim). owr-s2-36 step 3 (look round 6 W-14f; P/ship.js:168
 * `sec({ title:'Complaints & returns', icon:'undo', acts, info })`): the head is that button + ⓘ only — no ⋯ (Send a claim link… stays
 * on each shipment row's own menu; the lists are in the menu bar). Draws its model (shipments/after-sales.ts, doors.ts).
 */
export function AfterSalesSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('order-shipments')
  const o = useT('orders')
  const say = useShipSay()
  const [showClosed, setShowClosed] = useState(false)
  const after = afterSalesOf(model.links, order.chain.shipments)
  if (after.state === 'hidden') return null
  const info = <p>{t('after.info')}</p>
  if (after.state === 'loading')
    return (
      <Section id={kitId('after-sales')} title={o('links.title')} answer={o('links.loading')} info={info} icon={<RotateCcw />} tone="slate" /* owb-ss-lm1e: ship.js sec('Complaints & returns', undo) */>
        <PartReading rows={2} height={30} />
      </Section>
    )
  if (after.state === 'error')
    return (
      <Section id={kitId('after-sales')} title={o('links.title')} info={info} icon={<RotateCcw />} tone="slate">
        <PartFailed part={t('after.part')} problem={after.problem} onRetry={actions?.links?.onRetry} />
      </Section>
    )
  // owr-s2-33 (W-14f): "Log a complaint or a return…" (the ONE window; hidden without a right or while nothing has left, as the design's
  // `W.left > 0`).
  const doors = afterSalesDoorsOf(order, model.can)
  // (Drawn by the right and the state alone — the container's act opens the window; the design gallery has none.)
  const onAfter = actions?.shipmentsTab?.onAfterSales
  const buttons = doors.buttons.map((door) => (
    <Button key={door.kind} size="sm" heldReason={door.held ? say(door.held) : null} onClick={() => onAfter?.(door.kind)}>
      <AlertTriangle size={14} aria-hidden /> {say(door.label)}
    </Button>
  ))
  const title = say(after.title)
  const shown = [...after.open, ...(showClosed ? after.closed : [])]
  // owr-s2-39a (look round 7 W-14f, the S2 lead's decision; prototype ship.js:168-169): on the design face the design's claim rows — no
  // table, no fold; the answer only when nothing is reported ("Nothing reported for this order."). A list cut at 50 still says so.
  if (model.flow) {
    const rows = claimRowsOf(after)
    return (
      <Section id={kitId('after-sales')} title={title} answer={rows.length === 0 ? t('after.answer.empty') : null} buttons={buttons} info={info} icon={<RotateCcw />} tone={after.open.length > 0 ? 'red' : 'slate'} count={rows.length || undefined}>
        {rows.length > 0 ? (
          <div className="fw-os-claims">
            {rows.map((row) => (
              <ClaimRowView key={`${row.kind}-${row.id}`} row={row} prefix={model.prefix} />
            ))}
          </div>
        ) : null}
        {after.truncated ? <p className="fw-os-mu">{t('after.truncated')}</p> : null}
      </Section>
    )
  }
  return (
    <Section id={kitId('after-sales')} title={title} answer={sentenceOf(after.answer.map(say))} buttons={buttons} info={info} icon={<RotateCcw />} tone={after.open.length > 0 ? 'red' : 'slate'} count={after.open.length + after.closed.length}>
      {shown.length > 0 ? (
        <div className="fw-os-al" role="table" aria-label={title}>
          <div className="fw-os-ar is-hd" role="row">
            <span role="columnheader">{t('after.col.case')}</span>
            <span role="columnheader">{t('after.col.about')}</span>
            <span role="columnheader">{t('after.col.what')}</span>
            <span role="columnheader">{t('after.col.status')}</span>
            <span role="columnheader">{t('after.col.next')}</span>
          </div>
          {shown.map((row) => (
            <CaseRowView key={`${row.kind}-${row.id}`} row={row} prefix={model.prefix} />
          ))}
        </div>
      ) : null}
      {after.closed.length > 0 || after.truncated ? (
        <div className="fw-os-al-foot">
          {after.closed.length > 0 ? (
            <button type="button" className="fw-pt-link" aria-expanded={showClosed} onClick={() => setShowClosed((value) => !value)}>
              {showClosed ? t('after.hideClosed') : t('after.showClosed', { count: after.closed.length })}
            </button>
          ) : null}
          {after.truncated ? <span className="fw-os-mu">{t('after.truncated')}</span> : null}
        </div>
      ) : null}
    </Section>
  )
}

/**
 * owr-s2-39a (prototype ship.js:169 `.reqrow.payrow`): ONE claim row — the round arrow (a return) or the alert (a complaint) · "<b>Return</b> ·
 * <its words>" with "<who> · 24/11 10:00 · <its shipment>" small under it · the flag: Open (yellow), Solved (green), else its own state
 * (a return refused or cancelled). The whole row opens its record (Quality's complaint, the RMA) — a read only: no act here ("Mark as
 * solved" is the record's own page). Its number is the link's title.
 */
function ClaimRowView({ row, prefix }: { row: CaseRow; prefix: string }) {
  const t = useT('order-shipments')
  const say = useShipSay()
  const locale = useLocale()
  const href = row.kind === 'return' ? returnHref(prefix, row.id) : complaintHref(prefix, row.id)
  const small = [row.by, ddmmOf(row.at, locale, new Date(), true), row.about.kind === 'shipment' ? row.about.number : null].filter(Boolean).join(' · ')
  const Mark = row.kind === 'return' ? RotateCcw : AlertTriangle
  return (
    <Link className="fw-os-claim" href={href} title={row.number}>
      <Mark size={16} aria-hidden className="fw-os-claim-i" />
      <span className="fw-os-claim-w">
        <span>
          <b>{t(`after.kind.${row.kind}`)}</b>
          {row.text ? ` · ${row.text}` : ''}
        </span>
        <small>{small}</small>
      </span>
      {row.flag === 'other' ? <Pill tone={row.tone}>{say(row.status)}</Pill> : <Pill tone={row.flag === 'open' ? 'warning' : 'success'}>{t(`after.flag.${row.flag}`)}</Pill>}
    </Link>
  )
}

function CaseRowView({ row, prefix }: { row: CaseRow; prefix: string }) {
  const t = useT('order-shipments')
  const say = useShipSay()
  const locale = useLocale()
  const href = row.kind === 'return' ? returnHref(prefix, row.id) : complaintHref(prefix, row.id)
  const about = row.about
  return (
    <div className="fw-os-ar" role="row">
      <div className="fw-os-ar-k" role="cell">
        <Tag tone={row.kind === 'return' ? 'info' : 'warning'}>{t(`after.kind.${row.kind}`)}</Tag>
        <Link className="fw-pt-link" href={href}>
          {row.number}
        </Link>
      </div>
      <div className="fw-os-ar-a" role="cell">
        {about.kind === 'shipment' ? (
          about.onThisOrder ? (
            <a className="fw-pt-link" href={`#about-Shipment-${about.id}`}>
              {about.number} ›
            </a>
          ) : (
            about.number
          )
        ) : (
          t('after.about.order')
        )}
      </div>
      <div className="fw-os-ar-w" role="cell">
        {row.what.map(say).join(' · ')}
      </div>
      <div className="fw-os-ar-s" role="cell">
        <Pill tone={row.tone}>{say(row.status)}</Pill>
        {row.waiting ? <Tag tone="warning">{t('after.waiting')}</Tag> : null}
      </div>
      <div className="fw-os-ar-x" role="cell">
        {row.next.map((next) => (
          <span key={next.key}>{say(next)}</span>
        ))}
        {row.replacement ? (
          <Link className="fw-pt-link" href={`${prefix}/sales/orders/${encodeURIComponent(row.replacement.id)}`}>
            {t('after.next.replacement', { number: row.replacement.number })}
          </Link>
        ) : null}
        <span className="fw-os-mu">{formatDate(row.at, { locale })}</span>
      </div>
    </div>
  )
}
