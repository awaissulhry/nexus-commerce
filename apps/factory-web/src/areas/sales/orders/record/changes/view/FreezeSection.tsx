'use client'

import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { useSearchParams } from 'next/navigation'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { tabHref } from '../../../../../_shared/record-frame/address'
import type { Order } from '../../../api'
import type { FreezeField } from '../../../depth/api'
import { NAMESPACE as DEPTH } from '../../../depth/model'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit' // F-OC-101 (L6): the Production kit, in place
import { changeAnywayOf, designOnPieces, designRowsOf, FREEZE_WORD_TONE, freezePartsOf, freezeVerdictOf, isFinalVerdict, linesDoorOf, type FreezeVerdict, type FreezeWord } from '../freeze'
import './changes.css'

/**
 * F-OC-202 (order CHANGES tab, 10-design §4; 13-backend R13a, B-OC-017; L3) — section 2, Can it still change? (#freeze): second, under
 * Waiting (O2 = A). ONE sentence — the order's state first, then our approval that blocks, then the freeze rules — the door to the
 * Lines tab (the one place to change: orders.manage on an order that can still change; held with its reason while our approval
 * waits), where the floor is, and each part in three words: Can change · Needs the customer's yes · Can't change any more (Options
 * not shown; the delivery address "checked when the customer asks", L3). What freezes next and "Rule of {customer}" come with S2
 * (B-OC-017) and are not said until then. Every reader reads it; fetches nothing.
 */
export function FreezeSection(props: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  return (
    <WithMessages namespaces={[DEPTH]}>
      <Freeze {...props} />
    </WithMessages>
  )
}

function Freeze({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const d = useT(DEPTH)
  const locale = useLocale()
  const search = useSearchParams()?.toString() ?? ''
  const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase(locale) + text.slice(1) // walk 13: "From Cutting: needs…"
  const depth = model.depth
  const changes = depth?.changes ?? null
  const freezePart = depth?.freeze ?? null
  const title = t('changesTab.freeze.title')
  const verdict = freezeVerdictOf({ status: order.status, changes: changes?.value ?? null, freeze: freezePart })
  const field = (name: FreezeField) => d(`field.${name}`)
  const sentence = (v: FreezeVerdict): string => {
    switch (v.kind) {
      case 'blocked':
        return v.revision !== null ? t('changesTab.freeze.verdict.blocked', { revision: v.revision, date: formatDate(v.since, { locale }) }) : t('changesTab.freeze.verdict.blockedAny', { date: formatDate(v.since, { locale }) })
      case 'locked':
        return [v.needsYes.length > 0 ? t('changesTab.freeze.verdict.needsYes', { parts: v.needsYes.map(field).join(', ') }) : null, v.cantChange.length > 0 ? t('changesTab.freeze.verdict.cantChange', { parts: v.cantChange.map(field).join(', ') }) : null].filter(Boolean).join(' ')
      case 'reading':
        return t('changesTab.freeze.reading')
      case 'failed':
        return ''
      default:
        return t(`changesTab.freeze.verdict.${v.kind}`)
    }
  }
  const info = (
    <>
      <p>{t('changesTab.freeze.info')}</p>
    </>
  )
  // The door: the Lines tab (the one place to change), held in words while our approval of an old change waits.
  const door = linesDoorOf(verdict, model.can)
  const buttons = door
    ? [
        door.held ? (
          <Button key="lines" size="sm" heldReason={door.held.revision !== null ? t('changesTab.freeze.heldRevision', { revision: door.held.revision }) : t('changesTab.freeze.heldAny')}>
            {t('changesTab.freeze.lines')}
          </Button>
        ) : (
          <Button key="lines" size="sm" variant="primary" asChild>
            <TabLink href={tabHref(`${model.prefix}/sales/orders/${order.id}`, 'lines', search)}>{t('changesTab.freeze.lines')}</TabLink>
          </Button>
        ),
      ]
    : []
  // Blocked: the approval it waits for is a row of Waiting on us (its Confirm / Refuse… there) — "See it ↑".
  const waitingTask = changes?.value?.waitingForYes?.taskId ?? null
  const answer = (
    <>
      {sentence(verdict)}
      {verdict.kind === 'blocked' && waitingTask ? (
        <>
          {' '}
          <a className="fw-pt-link" href={`#about-Approval-${waitingTask}`}>
            {t('changesTab.freeze.seeIt')}
          </a>
        </>
      ) : null}
    </>
  )
  if (verdict.kind === 'reading' || verdict.kind === 'failed') {
    return (
      <Section id="freeze" {...sectionMarkOf(model.flow, 'freeze')} title={title} answer={verdict.kind === 'reading' ? answer : null} info={info} buttons={buttons}>
        {verdict.kind === 'reading' ? <PartReading rows={1} height={22} /> : <PartFailed part={title} problem={freezePart?.problem ?? 'problem.read.unavailable'} onRetry={() => actions?.depth?.onRetry?.('freeze')} />}
      </Section>
    )
  }
  // An order that no longer changes: a cancelled or closed one is the head's one line; goods that left keep what left and the
  // customer's own ask (fx6, walk 9; PICK 6).
  // owr-s2-words (no-stops § 2): a partly shipped order says the same of what left, and keeps the door to Lines (Close short the rest).
  if (isFinalVerdict(verdict) || verdict.kind === 'partlyShipped') {
    const shipped = verdict.kind === 'goodsLeft' || verdict.kind === 'partlyShipped'
    const left = shipped ? order.chain.shipments.filter((shipment) => shipment.shippedAt !== null) : []
    return (
      <Section id="freeze" {...sectionMarkOf(model.flow, 'freeze')} title={title} answer={answer} info={info} buttons={buttons}>
        {left.length > 0 ? <p className="fw-pt-quiet fw-oc-foot">{t('changesTab.freeze.shipped', { shipments: left.map((shipment) => `${shipment.number} · ${formatDate(shipment.shippedAt!, { locale })}`).join(', ') })}</p> : null}
        {shipped ? <p className="fw-pt-quiet">{t('changesTab.freeze.portal')}</p> : null}
      </Section>
    )
  }
  // owr-b-77 (F17 W4; the lead's pick A; P rec.js:534-546, :591): the design's face — ONE sentence ("Yes. You change it at once; a new
  // design needs the customer's approval.", with the freeze rules' true part after it), then ONE table "Each part · Now · Next": the
  // design's parts and three words, each word the server's verdict (freeze.ts designRowsOf). No floor line, no rule words, no fold.
  const freeze = freezePart?.value ?? null
  const parts = freeze ? freezePartsOf(freeze) : []
  const printed = designOnPieces(order.chain.workOrders)
  const rows = freeze ? designRowsOf({ parts, price: model.can.price === true, printed }) : []
  const open = verdict.kind === 'nothingOnFloor' || verdict.kind === 'allOpen' || verdict.kind === 'locked'
  const said = open ? (
    <>
      <strong>{t('changesTab.freeze.p.yes')}</strong> {t('changesTab.freeze.p.atOnce', { tail: t(printed ? 'changesTab.freeze.p.designFixed' : 'changesTab.freeze.p.designNeedsYes') })}
      {verdict.kind === 'locked' ? ` ${sentence(verdict)}` : null}
    </>
  ) : (
    answer
  )
  const chip = (word: FreezeWord) => <Tag tone={FREEZE_WORD_TONE[word]}>{t(`changesTab.freeze.word.${word}`)}</Tag>
  return (
    <Section id="freeze" {...sectionMarkOf(model.flow, 'freeze')} title={title} answer={said} info={info} buttons={buttons}>
      {/* A failed changes read never claims "not blocked": it says it could not read whether our approval waits. */}
      {changes?.problem ? <p className="fw-pt-quiet">{t('changesTab.freeze.changesUnread')}</p> : null}
      {rows.length > 0 && (
        <table className="fw-pt-table">
          <thead>
            <tr>
              <th scope="col">{t('changesTab.freeze.col.part')}</th>
              <th scope="col">{t('changesTab.freeze.col.now')}</th>
              <th scope="col">{t('changesTab.freeze.col.next')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="fw-pt-first">{t(`changesTab.freeze.p.part.${row.key}`)}</td>
                <td data-label={t('changesTab.freeze.col.now')}>
                  {chip(row.now)}
                  {row.also && <span className="fw-pt-sub">{t('changesTab.freeze.p.also', { field: field(row.also.field), word: lowerFirst(t(`changesTab.freeze.word.${row.also.word}`)) })}</span>}
                  {/* owr-s2-words (no-stops § 2; BLOCKS B45): who may pass it is told so — never a stop that is not one */}
                  {changeAnywayOf(row, model.can) && <span className="fw-pt-sub">{t('changesTab.freeze.p.anyway')}</span>}
                </td>
                <td data-label={t('changesTab.freeze.col.next')}>
                  {chip(row.next.word)}
                  {row.next.onPieces ? <span className="fw-pt-sub">{t('changesTab.freeze.p.onPieces')}</span> : row.next.stage ? <span className="fw-pt-sub">{t('changesTab.freeze.p.from', { stage: d(`stage.${row.next.stage}`) })}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  )
}
