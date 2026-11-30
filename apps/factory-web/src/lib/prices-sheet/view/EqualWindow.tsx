'use client'

import Link from 'next/link'
import { Banknote, Check, Lock, MessageSquare } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { euroWords } from '../decimal-sum'
import { equalOf, orderNameOf, pieceNoOf, type PricesDoor } from '../model'
import type { PriceLine, PriceOrder } from '../schema'
import { OrderPicture } from './PriceCells'

/**
 * owr-s4-4 step 4.1 — "The two prices are not equal" (prototype sheet.js `sheetModal('eq')` :269-275; the design's window head: the price
 * icon tile, emerald): the picture (84), "Race suit 2 · Your order 14", pieces and leather; three tiles — the customer's price (emerald),
 * "Not equal ≠ € 40 · yours is lower" (red), the factory's price with its lock (violet); the door's line; the portal "Ask the factory" +
 * "Take the factory price (€ 520)", the office "Write to the customer" + "Close". A centred window (a bottom sheet on a phone: the DS).
 * owr-s4-15a: the head's icon is the design's `bank` — a banknote (prototype js/ui.js:282 `M_ICON` /price/ → 'bank', index.html:65
 * `i-bank` = rect + circle), never a bank building; the picture is the LINE's (js/sheet.js:271 `itemPic(it, 84)`), drawn by the ONE
 * picture part of the rows (OrderPicture → lib/record-picture) — it stayed empty before (the read's order `picture` is always null).
 */
export interface EqualWindowProps {
  readonly door: PricesDoor
  readonly order: PriceOrder
  readonly line: PriceLine
  readonly t: Translate
  readonly locale: Locale
  /** Where "Ask the factory" / "Write to the customer" goes: the order (its conversation is beside it). */
  readonly orderHref: string
  /** The portal takes the factory price (only with the answer right and an editable own price); absent: no button. */
  readonly onTake?: () => void
  readonly busy?: boolean
  readonly onClose: () => void
}

export function EqualWindow({ door, order, line, t, locale, orderHref, onTake, busy = false, onClose }: EqualWindowProps) {
  const state = equalOf(line)
  const portal = door === 'portal'
  const side = state.kind === 'notEqual' ? `win.${state.lower ? 'lower' : 'higher'}.${door}` : null
  const title = t('cell.piece', { product: line.product, seq: pieceNoOf(order, line) })
  return (
    <Modal
      open
      // owr-s4-17: the design's width — prototype js/sheet.js:271-274 `modalShell(…)` with no `wide` = the default 560 px (css/base.css:219
      // `var(--mw,560px)`; look shot S4/P3-a-pc-light-proto.png: 440 → 1000 at 1440) = the DS md, never sm 440
      size="md"
      icon={Banknote}
      tone="emerald"
      onClose={onClose}
      title={t('win.title')}
      footer={
        <>
          <Button asChild>
            <Link href={orderHref}>
              <MessageSquare size={14} aria-hidden />
              {t(`win.ask.${door}`)}
            </Link>
          </Button>
          {portal ? (
            onTake ? (
              <Button variant="primary" heldReason={busy ? t('busy') : null} onClick={onTake}>
                <Check size={14} aria-hidden />
                {t('win.take', { price: euroWords(line.factory.price, locale) })}
              </Button>
            ) : null
          ) : (
            <Button onClick={onClose}>{t('win.close')}</Button>
          )}
        </>
      }
    >
      <div className="fw-prs-win">
        <div className="fw-prs-win-head">
          <OrderPicture order={{ id: order.id, lines: [line] }} label={title} size="board" />
          <div className="fw-prs-win-words">
            <div className="fw-prs-win-title">
              {title} · {orderNameOf(order, door, t, locale)}
            </div>
            <div className="fw-prs-muted">
              {line.pieces > 1 ? `${t('win.pieces', { count: line.pieces })} · ` : ''}
              {line.material ?? t('win.noMaterial')}
            </div>
          </div>
        </div>
        <div className="fw-prs-cmp">
          <div className="fw-prs-cmp-tile is-yours">
            <div className="fw-prs-cmp-k">{t(`win.own.${door}`)}</div>
            <div className="fw-prs-cmp-v">{euroWords(line.own.price, locale)}</div>
          </div>
          <div className="fw-prs-cmp-tile is-neq">
            <div className="fw-prs-cmp-k">{t('win.notEqual')}</div>
            <div className="fw-prs-cmp-v">{state.kind === 'notEqual' ? t('eq.notEqual', { diff: euroWords(state.diff, locale) }) : '—'}</div>
            {side && <div className="fw-prs-cmp-s">{t(side)}</div>}
          </div>
          <div className="fw-prs-cmp-tile is-ours">
            <div className="fw-prs-cmp-k">
              <Lock size={12} aria-hidden />
              {t(`win.factory.${door}`)}
            </div>
            <div className="fw-prs-cmp-v">{euroWords(line.factory.price, locale)}</div>
          </div>
        </div>
        <p className="fw-prs-muted fw-prs-win-line">{t(`win.line.${door}`)}</p>
      </div>
    </Modal>
  )
}
