'use client'

import { ArrowRight, Check, List, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Locale } from '../../../../../../lib/i18n/locales'
import type { Translate } from '../../../../../../lib/i18n/messages'
import { orderTitleWith } from '../../../../../../lib/order-cells/order-title' // owr-s2-42 item 4: the ONE "<number> · <subject>" rule
import { money, unitPrice } from '../../../../quotes/model'
import type { Order } from '../../../api'
import { extraChoicesOf, heldWordsOf, issuePhrases, outcomeHeld, type CellFloors } from '../../../daily-model'
import { frozenOffer, frozenProblemsOf } from '../../../depth/model'
import type { Freeze } from '../../../depth/api'
import { ExtraPieces } from '../../../../../home/approvals/requests/view/ExtraPieces'
import { askDefaultOf, bodyLinesOf, feeProblem, openAskWordsOf, reasonOf, reviewRowsOf, type LinesDraft, type ReviewRow } from '../../lines-draft'
import type { LinesTabActions, ReviewState } from '../../lines-tab-model'
import { useFlowWords } from '../../flow-words' // owr-s2-42 item 4: "New order" (the band's word)
import { lineNameOf } from './StyleTable'
import './review-save.css' // owr-s2-42 item 4: the window's own rules (it opens from the orders sheet too)
import { DoItAnywayWindow } from '../../../../../../lib/window-shell/view/DoItAnywayWindow' // owr-ov-b2 (BLOCKS B45)

/**
 * F-OL-03 (Order LINES lane) — "Review and save": ONE centred window before anything is saved; Back · Save changes.
 *
 * owr-s2-42 (item 4, look round 8 W-14e; prototype rec.js:392-405 leReviewModal) — the design's window, ONE window for its two hosts: the
 * order's Lines tab (LinesTab, use-lines-draft) and the orders sheet's typed cell (list/office-sheet/windows/ReviewChangeWindow.tsx), each
 * handing the same draft, review state and acts. Head "Review and save" · "<number> · <subject, else New order> · n changes"; the table
 * Line · what / Before / → / After / "applies now" (one row per field: `reviewRowsOf`); for a price reader Total before / Total after /
 * Difference (the money wall: Sales reads no amount, and the design draws no money block for them); "Why (if you want)" focused on open;
 * the ONE tick "Ask the customer to accept the new order" (price readers: on when the total goes up; Sales: when the amount changes; a
 * company lock asks it by its rule) and "Words for the customer (if you want)"; foot Cancel · Discard · Save changes. Kept beside the
 * design, only when they happen (the commands need them; named in owr-s2-42's notes): someone saved meanwhile, the preview's problems, a
 * change locked for good or locked by a rule (+ its fee), pieces already cut ("Keep for this customer" pre-picked). Fetches nothing.
 */
export function ReviewSave({ order, subject = null, draft, review, seesPrices, freeze, floors, saving, actions }: { order: Order; /** owr-s2-42: the order's subject (the band's); null: "New order". */ subject?: string | null; draft: LinesDraft; review: ReviewState; seesPrices: boolean; freeze: Freeze | null; floors: CellFloors; saving: boolean; actions?: LinesTabActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const locale = useLocale()
  const preview = review.phase === 'ready' ? review.preview : null
  const rows = reviewRowsOf(draft, order, { seesPrices, floors })
  const diff = preview?.diff ?? null
  // The freeze rules' refusals are the priced path (the same window); the rest are said by place.
  const frozen = preview && !preview.ok ? frozenProblemsOf(preview.problems) : []
  const offer = frozen.length > 0 ? frozenOffer(frozen, freeze) : null
  // owr-ov-b2 (BLOCKS B45; the override kit): locked for good only, and this person may change it anyway — Save asks why (the kit's
  // window after the press), never the priced route.
  const passable = preview?.frozenPassable === true
  const priced = offer === 'priced' && !passable
  const body = bodyLinesOf(draft, order)
  const label = (index: number) => {
    const line = body[index]
    if (!line) return null
    return 'id' in line ? lineNameOf(order, draft, line.id) : (draft.added.find((entry) => entry.styleId === line.styleId && entry.colourwayId === line.colourwayId)?.colour ?? null)
  }
  const problems = preview && !preview.ok ? issuePhrases(preview.problems.filter((issue) => frozenProblemsOf([issue]).length === 0), label) : []
  const ask = priced ? true : (review.ask ?? askDefaultOf(preview, seesPrices))
  const extraHeld = preview ? outcomeHeld(preview.workOrders, review.extraOutcome) : null
  const held = saving
    ? t('held.busy')
    : review.phase === 'reading'
      ? t('review.held.reading')
      : review.phase === 'failed'
        ? t('review.held.failed')
        : problems.length > 0
          ? t('review.held.problems')
          : offer === 'blocked' && !passable
            ? t('review.held.blocked')
            : priced && seesPrices && feeProblem(review.fee)
              ? t('review.held.fee')
              : extraHeld
                ? heldWordsOf(extraHeld, t, locale)
                : null
  // F-OL-08: the words typed go as they are; none typed, the container asks in the CUSTOMER's language (never the office's).
  // owr-s2-42: "Why (if you want)" is ONE box (the design's), its words the reason (no quick pick).
  const go = () => actions?.onSave?.({ reason: reasonOf(review.words), question: review.tell.words.trim() })
  const close = () => actions?.onReviewClose?.()
  const vat = order.priceBasis === 'GROSS' || (order.vatAmount ?? 0) > 0
  const before = vat ? diff?.grossAmountBefore : diff?.netAmountBefore
  const after = vat ? diff?.grossAmountAfter : diff?.netAmountAfter
  // "<number> · <subject> · n changes" (n: the table's rows; none yet while the sheet's host reads the order: the title alone).
  const named = orderTitleWith(order.number, subject, f('owr.band.newOrder'))
  const subtitle = rows.length > 0 ? `${named} · ${t('review.changes', { count: rows.length })}` : named
  return (
    <>
    <Modal
      open
      onClose={close}
      title={t('review.heading')}
      subtitle={subtitle}
      size="lg"
      width={760} // owr-s2-24: P/rec.js:394 leReviewModal `.modal.wide.sendmodal` (760: `.sendmodal` after `.wide`)
      icon={List} // owr-s2-24: the design's head tile, `micon t-orange` + `list`
      tone="orange"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={close}>
            {t('review.cancel')}
          </Button>
          {/* owr-s2-44 (item 4b, look round 9 W-14e; prototype rec.js:404 `btn({ …, label:'Discard', icon:'x', kind:'ghost' })`, base.css:135
              `.btn.ghost`: no fill, no line, the link colour): the DS `link` button — the design's blue, never the quiet grey. */}
          <Button size="sm" variant="link" onClick={() => actions?.onDiscard?.()}>
            <X size={14} aria-hidden /> {t('review.discard')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={go} aria-keyshortcuts="Meta+Enter Control+Enter">
            <Check size={14} aria-hidden /> {saving ? t('save.saving') : t('review.save')}
          </Button>
        </>
      }
    >
      <div
        className="fw-lt-review"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !held) {
            event.preventDefault()
            go()
          }
        }}
      >
        {review.changedMeanwhile && <Banner tone="info" title={t('review.changed')} />}
        {review.problem && <Banner tone="danger" title={t(review.problem.key, review.problem.params)} />}
        <div className="fw-lt-review-wrap">
          <table className="fw-lt-review-tbl">
            <thead>
              <tr>
                <th scope="col">{t('review.colWhat')}</th>
                <th scope="col">{t('review.colBefore')}</th>
                <th aria-hidden="true" />
                <th scope="col">{t('review.colAfter')}</th>
                <th aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td className="fw-lt-review-what">
                    <b>{rowLineOf(row, order, draft, t)}</b> <span className="fw-lt-review-muted">· {t(`review.field.${row.field}`)}</span>
                  </td>
                  <td className="fw-lt-review-muted" data-l={t('review.colBefore')}>
                    {rowValueOf(row, 'before', order, locale, t) || '—'}
                  </td>
                  <td className="fw-lt-review-arrow" aria-hidden="true">
                    <ArrowRight size={14} />
                  </td>
                  <td className="fw-lt-review-after" data-l={t('review.colAfter')}>
                    {rowValueOf(row, 'after', order, locale, t) || '—'}
                  </td>
                  <td className="fw-lt-review-end">
                    <Tag tone="success">{t('review.appliesNow')}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {seesPrices &&
          (before !== undefined && after !== undefined ? (
            <div className="fw-lt-review-money">
              <div>
                <div className="fw-lt-review-k">{t('review.totalBefore')}</div>
                <div className="fw-lt-review-v">{money(before, order.currency, locale)}</div>
              </div>
              <div>
                <div className="fw-lt-review-k">{t('review.totalAfter')}</div>
                <div className="fw-lt-review-v">{money(after, order.currency, locale)}</div>
              </div>
              <div className={after > before ? 'is-up' : undefined}>
                <div className="fw-lt-review-k">{t('review.difference')}</div>
                {/* the design: "—" when equal, "+ € 560" / "− € 40" (a no-break space keeps the sign on the amount, OL fix 3) */}
                <div className="fw-lt-review-v">{after === before ? '—' : `${after > before ? '+' : '−'}\u00a0${money(Math.abs(after - before), order.currency, locale)}`}</div>
              </div>
            </div>
          ) : review.phase === 'reading' ? (
            <span className="fw-lt-review-muted" role="status">
              <Spinner size={12} /> {t('review.held.reading')}
            </span>
          ) : null)}
        {review.phase === 'failed' && (
          <p className="fw-lt-review-muted" role="alert">
            {t('review.held.failed')}{' '}
            <Button size="sm" variant="quiet" onClick={() => actions?.onReviewRetry?.()}>
              {t('common.retry')}
            </Button>
          </p>
        )}
        {problems.length > 0 && (
          <Banner tone="danger" title={t('review.problems', { count: problems.length })}>
            <ul className="fw-so-list">
              {problems.map((entry, index) => (
                <li key={`${entry.key}-${index}`}>{t(entry.key, entry.params)}</li>
              ))}
            </ul>
          </Banner>
        )}
        {offer === 'blocked' && !passable && <Banner tone="danger" title={t('review.blocked')} />}
        {passable && <Banner tone="warning" title={t('review.anyway')} />}
        {priced && <Banner tone="warning" title={t('review.priced')} />}
        {preview?.workOrders && preview.workOrders.extra.length > 0 && <ExtraPieces name={`fw-lt-extra-${order.id}`} {...extraChoicesOf(preview.workOrders, order)} chosen={review.extraOutcome} onChoose={actions?.onReviewOutcome} />}
        {priced && seesPrices && (
          <Field label={t('review.fee')} hint={t('review.feeHint', { currency: order.currency })} error={feeProblem(review.fee) ? t('review.held.fee') : undefined}>
            <Input value={review.fee} inputMode="decimal" placeholder="0,00" autoComplete="off" onChange={(event) => actions?.onReviewFee?.(event.target.value)} />
          </Field>
        )}
        {/* the design's first box, focused on open (P/app.js:70: a new window focuses its first `[data-in]`) */}
        <Field label={t('review.whyIf')}>
          <Input value={review.words} maxLength={1000} autoComplete="off" placeholder={t('review.whyHolder')} data-autofocus onChange={(event) => actions?.onReviewWords?.(event.target.value)} />
        </Field>
        {order.party &&
          (priced ? (
            <p className="fw-lt-review-muted">{t('review.askRule')}</p>
          ) : (
            // owr-s2-44 (item 4b, look round 9 W-14e; prototype v2.css:907 `.tick`: a grey card — the raised surface, the border line — the
            // same ticked or not): no `selected` (the DS blue wash and blue line); review-save.css gives it the design's raised surface.
            <CheckboxCard className="fw-lt-review-tick" checked={ask} onChange={(event) => actions?.onReviewAsk?.(event.target.checked)} title={t('review.askAll')} description={t('review.askSmall')} />
          ))}
        {/* owr-s2-42 (the S2 lead's review; prototype rec.js leSave: the words go with the ask only, `say(id, words || …)`): with the ask off
            the box takes no words — nothing would carry them (honest UI); the words typed stay for when the tick is on again. */}
        {order.party && (
          <Field label={t('review.wordsFor')}>
            <Input value={review.tell.words} maxLength={2000} autoComplete="off" placeholder={t('review.wordsHolder')} disabled={!ask} onChange={(event) => actions?.onReviewTell?.({ words: event.target.value })} />
          </Field>
        )}
      </div>
    </Modal>
    {/* owr-ov-b2 (BLOCKS B45; the override kit): the Save refused only by a freeze rule's lock for good — why, kept in the history. */}
    <DoItAnywayWindow
      open={Boolean(review.anyway)}
      onClose={() => actions?.onAnywayClose?.()}
      warnings={(review.anyway?.warnings ?? []).map((warning) => ({ ...warning, words: openAskWordsOf(warning, locale) }))}
      act={{ words: t('review.save'), run: (override) => actions?.onSaveAnyway?.(override), busy: saving }}
    />
    </>
  )
}

/** owr-s2-42 item 4: a row's line in words — "Line 10 · SEED-JKT-01 Seed leather jacket · Black", a new row its style and colour. */
function rowLineOf(row: ReviewRow, order: Order, draft: LinesDraft, t: Translate): string {
  const name = lineNameOf(order, draft, row.line)
  if (row.seq === null) {
    const added = draft.added.find((line) => line.key === row.line)
    return `${added?.style.code ?? ''} ${name}`.trim()
  }
  const line = order.lines.find((entry) => entry.id === row.line)
  return t('review.line', { seq: row.seq, name: `${line?.style?.code ?? ''} ${name}`.trim() })
}

/** owr-s2-42 item 4: Before / After in words — sizes as they are ("50: 2 · 52: 4"), a price in the order's currency, pieces counted. */
function rowValueOf(row: ReviewRow, side: 'before' | 'after', order: Order, locale: Locale, t: Translate): string {
  const value = row[side]
  if (row.field === 'price') return unitPrice(value, order.currency, locale)
  if (row.field === 'added') return side === 'after' && value !== null ? t('review.piecesN', { count: Number(value) }) : ''
  if (row.field === 'removed') return side === 'before' ? (value === null ? '' : t('review.piecesN', { count: Number(value) })) : t(row.closesShort ? 'review.closesShort' : 'review.removed')
  return value ?? ''
}
