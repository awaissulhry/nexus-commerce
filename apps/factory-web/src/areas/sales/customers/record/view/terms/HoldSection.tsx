'use client'

import Link from 'next/link'
import { Ban, Clock, Info, Pause, Play } from 'lucide-react'
import { Banner, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { LineMenuButton } from '../../../../orders/record/view/LineMenu'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit'
import { Fold } from '../../../../orders/record/money/view/parts'
import { placedLine, releasedLine, type HoldRow, type ReleasedRow, type WaitingRow } from '../../terms/holds'
import { said, termsKitId, text, type Said, type Say } from '../../terms/model'
import type { TermsTabActions, TermsTabModel } from '../../terms/tab'
import { actItem, menuOf, useTermsSay } from './say'
import { SectionAnswer } from './TermsAnswer' // ct-fx3 G-W09: a chip with no rows marks its section's answer line
import { markOf } from '../marks' // owr-s2-10b step 3 (O10): the design's section marks

/**
 * F-CT-303 (customer page › TERMS & REQUIREMENTS tab, lane ct-; 10-design §5.1; 18-lead-settles Z10, Z22, Z27, Z31) — section 1, Hold
 * (#party-hold), ALWAYS first. Not on hold: ONE quiet line ("Not on hold: new orders and shipments go ahead" + "Released before (n) ›")
 * and Put on hold… in the head. On hold: what stops and what goes on (a DS danger Banner), each hold in force (reason, company, why —
 * its cause as a door for missing data without an identity —, since when and by whom, Release…), the accepted quotes that wait for the
 * release with the door to Quotes, the released ones folded. The window is the depth provider's own (HoldDialogView, the one Money
 * opens), mounted by the tab as it is. Rows lay out by the LIST's room (terms.css), never the screen. Draws its model; reads nothing.
 */

/**
 * owr-s2-39b step 5 (the Owner's D12 rule) — what Hold's head ⋯ held, as lines of the record's ONE More actions menu: the released holds'
 * fold, the quotes that wait for the release, the section's link. The SAME items the head drew (never a copy). Pure.
 */
export function holdMoreItems(model: TermsTabModel, actions: TermsTabActions | undefined, say: Say): MenuItemDef[] {
  const hold = model.hold
  const title = say(said('sales-customers-depth:hold.title'))
  return menuOf([
    [hold.released.length > 0 ? { id: 'released', label: say(hold.releasedOpen ? said('ct.hold.hideReleased') : said('ct.hold.releasedFold', { params: { count: hold.released.length } })), onSelect: () => actions?.onFold?.('released', !hold.releasedOpen) } : null],
    [hold.waiting.total > 0 ? { id: 'quotes', label: say(said('ct.hold.orderWaitsDoor')), href: hold.waiting.door } : null],
    [{ id: 'link', label: say(said('ct.copyLink', { params: { section: title } })), onSelect: () => actions?.onCopyLink?.('party-hold') }],
  ])
}

export function HoldSection({ model, actions }: { model: TermsTabModel; actions?: TermsTabActions | undefined }) {
  const say = useTermsSay()
  const hold = model.hold
  const title = say(said('sales-customers-depth:hold.title'))
  const marked = new Set(model.marked)
  // owr-s2-32 step 6 (prototype rec.js:239 Terms › Hold `acts`: held ? "Lift the hold" (play) : "Put on hold…" (pause)): the ONE hold in force
  // is lifted from the head, as the design; with nothing in force, Put on hold… (Z22).
  const one = hold.one
  const lift = (row: HoldRow) => actions?.onReleaseHold?.(row.hold, say(said('sales-customers-depth:hold.noWhy')))
  const buttons =
    hold.placeInHead && hold.place.shown
      ? [
          <Button key="place" size="sm" heldReason={hold.place.held ? say(hold.place.held) : null} onClick={() => actions?.onPlaceHold?.()}>
            <Pause size={14} aria-hidden /> {say(said('sales-customers-depth:hold.place'))}
          </Button>,
        ]
      : one && one.release.shown
        ? [
            <Button key="lift" size="sm" heldReason={one.release.held ? say(one.release.held) : null} onClick={() => lift(one)}>
              <Play size={14} aria-hidden /> {say(said('sales-customers-depth:hold.release'))}
            </Button>,
          ]
        : []
  // owr-s2-39b step 5 (look round 7 C-O10d: "an extra ⋯ on Hold's head ('More for Hold')"; prototype rec.js:239 Hold `acts` = Put on hold… /
  // Lift the hold only; the Owner's D12 rule): the head keeps the design's ONE act and its ⓘ; what its ⋯ held (holdMoreItems) is in the
  // record's ONE More actions menu while the Terms tab shows (CustomerRecordView `termsMore`).
  const head = {
    id: termsKitId('party-hold'),
    ...markOf('party-hold', hold.inForce.length > 0 ? 'red' : undefined),
    title,
    buttons,
    info: (
      <>
        <p>{say(said('ct.hold.info.what'))}</p>
        <p>{say(said('ct.hold.info.release'))}</p>
        <p>{say(said('ct.hold.info.block'))}</p>
        <p>{say(said('ct.keys'))}</p>
      </>
    ),
  }
  if (hold.reading)
    return (
      <Section {...head} answer={say(said('ct.reading'))}>
        <PartReading rows={1} height={26} />
      </Section>
    )
  if (hold.problem)
    return (
      <Section {...head}>
        <PartFailed part={say(said('ct.hold.part'))} problem={hold.problem} onRetry={actions?.onRetryHolds} />
      </Section>
    )
  const released = hold.releasedOpen && hold.released.length > 0 ? <ReleasedList rows={hold.released} say={say} /> : null
  if (hold.inForce.length === 0)
    return (
      <Section
        {...head}
        answer={
          <>
            {hold.answer ? <LeadBold words={say(hold.answer)} /> : null /* owr-s2-32 step 6: "<b>No hold.</b> Orders start as usual." */}
            {hold.released.length > 0 ? (
              <>
                {' '}
                <Button size="sm" variant="link" aria-expanded={hold.releasedOpen} onClick={() => actions?.onFold?.('released', !hold.releasedOpen)}>
                  {say(hold.releasedOpen ? said('ct.hold.hideReleased') : said('ct.hold.releasedInline', { params: { count: hold.released.length } }))}
                </Button>
              </>
            ) : null}
          </>
        }
      >
        {released}
      </Section>
    )
  const waiting = hold.waiting
  const waitBlock = waiting.byReason ? hold.waitingForHold > 0 : waiting.total > 0
  // owr-s2-32 step 6 (look C-O10d; prototype rec.js:239): the ONE hold in force said as the design — "<b>On hold.</b> <its words>. The office
  // starts no new order … The customer reads nothing of it." and, small, who placed it · the day; its cause a door (P19). The danger band and
  // the row table are for two or more holds only (an older pair: the design never draws one).
  const answer = one ? (
    <SectionAnswer marked={marked.has('party-hold') || marked.has(one.anchor)}>
      <span id={one.anchor}>
        <b>{say(said('ct.hold.design.lead'))}</b>
        {` ${[one.words.trim() ? withStop(one.words.trim()) : '', say(said('ct.hold.design.rest'))].filter(Boolean).join(' ')}`}
        {one.cause ? (
          <>
            {' '}
            <a className="fw-pt-link" href="#party-identity">
              {say(said('ct.hold.cause'))}
            </a>
          </>
        ) : null}{' '}
        <span className="fw-ctr-sub">{say(one.by ? said('ct.hold.design.by', { params: { name: one.by }, days: { date: one.since } }) : said('ct.hold.design.byCheck', { days: { date: one.since } }))}</span>
      </span>
    </SectionAnswer>
  ) : hold.answer ? (
    <SectionAnswer marked={marked.has('party-hold')}>{say(hold.answer)}</SectionAnswer>
  ) : undefined
  return (
    <Section {...head} answer={answer}>
      {hold.stops && !one ? <Banner tone="danger" icon={<Ban size={18} aria-hidden />} title={say(hold.stops.title)}>{say(hold.stops.desc)}</Banner> : null}
      {one ? null : (
      <div className="fw-ctr-ls" role="list" aria-label={say(said('sales-customers-depth:hold.inForce'))}>
        <div className="fw-ctr-hd is-h" aria-hidden>
          <div className="fw-ctr-who">{say(said('sales-customers-depth:hold.col.reason'))}</div>
          <div className="fw-ctr-why">{say(said('sales-customers-depth:hold.col.words'))}</div>
          <div className="fw-ctr-when">{say(said('ct.hold.since'))}</div>
          <div className="fw-ctr-act" />
          <div className="fw-ctr-o" />
        </div>
        {hold.inForce.map((row) => (
          <HoldRowView key={row.id} row={row} marked={marked.has(row.anchor)} say={say} actions={actions} />
        ))}
      </div>
      )}
      {waitBlock ? (
        <div className="fw-pt-blk">
          <h3 className="fw-pt-h3">
            <Clock size={14} aria-hidden />
            <span>{say(waiting.byReason ? said('ct.hold.waitingTitle', { params: { count: hold.waitingForHold } }) : said('sales-customers-depth:hold.waiting', { params: { count: waiting.total } }))}</span>
          </h3>
          {waiting.rowsShown && waiting.hold.length > 0 ? <WaitingList rows={waiting.hold} marked={marked} say={say} label={said('ct.hold.waitingList')} tag={said('ct.hold.waitsTag')} /> : null}
          <p className="fw-pt-hint">
            <Info size={13} aria-hidden />
            <span>
              {say(said('ct.hold.waitingHint'))}{' '}
              <Link className="fw-pt-link" href={waiting.door}>
                {say(said('ct.hold.orderWaitsDoor'))}
              </Link>
            </span>
          </p>
        </div>
      ) : null}
      {hold.released.length > 0 ? (
        <div className="fw-ctr-foldw">
          <Fold open={hold.releasedOpen} onToggle={() => actions?.onFold?.('released', !hold.releasedOpen)} label={say(said('ct.hold.releasedFold', { params: { count: hold.released.length } }))} />
        </div>
      ) : null}
      {released}
    </Section>
  )
}

function HoldRowView({ row, marked, say, actions }: { row: HoldRow; marked: boolean; say: Say; actions?: TermsTabActions | undefined }) {
  const reason = said(`sales-customers-depth:reason.${row.reason}`)
  // owr-s2-29 (prototype rec.js:477 "You lift the hold with one button", Terms' `custHold` "Lift the hold" with the play icon): one press.
  const lift = () => actions?.onReleaseHold?.(row.hold, say(said('sales-customers-depth:hold.noWhy')))
  const items = menuOf([
    [actItem('release', said('sales-customers-depth:hold.release'), row.release, say, lift)],
    [row.cause ? { id: 'cause', label: say(said('ct.hold.causeMenu')), href: '#party-identity' } : null],
    [{ id: 'link', label: say(said('ct.hold.copyLink')), onSelect: () => actions?.onCopyLink?.(row.anchor) }],
  ])
  return (
    <div id={row.anchor} className={`fw-ctr-row is-h${marked ? ' is-mark' : ''}`} role="listitem">
      <div className="fw-ctr-who">
        <span className="fw-ctr-name">
          <Tag tone="danger">
            <Ban size={12} aria-hidden /> {say(reason)}
          </Tag>
        </span>
        <span className="fw-ctr-sub">{say(row.company === null ? said('sales-customers-depth:hold.everyCompany') : said('ct.hold.with', { params: { company: row.company } }))}</span>
      </div>
      <div className="fw-ctr-why">
        <span>{row.words}</span>
        {row.cause ? (
          <a className="fw-pt-link" href="#party-identity">
            {say(said('ct.hold.cause'))}
          </a>
        ) : null}
      </div>
      <div className="fw-ctr-when">
        <span>{say(said('ct.hold.sinceDate', { days: { date: row.since } }))}</span>
        <span className="fw-ctr-sub">{say(row.by ? said('ct.hold.by', { params: { name: row.by } }) : said('ct.hold.byCheck'))}</span>
      </div>
      <div className="fw-ctr-act">
        {row.release.shown ? (
          <Button size="sm" heldReason={row.release.held ? say(row.release.held) : null} onClick={lift}>
            <Play size={14} aria-hidden /> {say(said('sales-customers-depth:hold.release'))}
          </Button>
        ) : null}
      </div>
      <div className="fw-ctr-o">
        <LineMenuButton label={say(said('ct.hold.rowMore', { lower: { reason } }))} items={items} />
      </div>
    </div>
  )
}

/** The accepted quotes that wait (for the hold here, for a PO number under Ordering rules): the quote, their PO, the company, why. */
export function WaitingList({ rows, marked, say, label, tag }: { rows: readonly WaitingRow[]; marked: ReadonlySet<string>; say: Say; label: Said; tag: Said }) {
  return (
    <div className="fw-ctr-ls" role="list" aria-label={say(label)}>
      {rows.map((row) => (
        <div key={row.id} id={row.anchor} className={`fw-ctr-row is-w${marked.has(row.anchor) ? ' is-mark' : ''}`} role="listitem">
          <div>
            <Link className="fw-pt-link" href={row.href}>
              {`${say(row.quote)} ›`}
            </Link>
          </div>
          <div>{row.ref ? <span>{say(said('ct.hold.theirPo', { params: { ref: row.ref } }))}</span> : <span className="fw-ctr-none">{say(said('ct.hold.noPo'))}</span>}</div>
          <div>
            <span>{row.company}</span>
          </div>
          <div>
            <Tag tone="warning">
              <Clock size={12} aria-hidden /> {say(tag)}
            </Tag>
          </div>
        </div>
      ))}
    </div>
  )
}

function ReleasedList({ rows, say }: { rows: readonly ReleasedRow[]; say: Say }) {
  return (
    <div className="fw-ctr-ls" role="list" aria-label={say(said('sales-customers-depth:hold.history'))}>
      {rows.map((row) => (
        <div key={row.id} className="fw-ctr-row is-e" role="listitem">
          <div>
            <span className="fw-ctr-name">
              <Tag tone="neutral">{say(said(`sales-customers-depth:reason.${row.reason}`))}</Tag>
              <span>{say(row.company === null ? said('sales-customers-depth:hold.everyCompany') : text(row.company))}</span>
            </span>
            <span>{say(releasedLine(row))}</span>
            <span className="fw-ctr-sub">{say(placedLine(row))}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * owr-s2-32 step 6 (prototype rec.js:236/239 "<b>No hold.</b> …", "<b>On hold.</b> …"): a one-line answer whose FIRST sentence is bold — the
 * words split at the first full stop (both languages say their lead as one short sentence: "No hold." · "Nessun blocco.").
 */
export function LeadBold({ words }: { words: string }) {
  const at = words.indexOf('. ')
  if (at < 0) return <>{words}</>
  return (
    <>
      <b>{words.slice(0, at + 1)}</b>
      {` ${words.slice(at + 2)}`}
    </>
  )
}

/** The person's own words as one sentence: a full stop added unless they end one (owr-s2-32 step 6). */
export const withStop = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`)
