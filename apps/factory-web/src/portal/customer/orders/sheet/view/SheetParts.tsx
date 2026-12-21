'use client'

import { useState, type ReactNode } from 'react'
import { Banknote, Camera, CircleCheck, Eye, FileText, List, Sheet, ShoppingBag, Trash2, Undo2 } from 'lucide-react' // owr-s2-42 item 9: the design's `bank` = Banknote
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { sentSubjectOf, type WaitChip } from '../model'
import '../sheet.css'

/**
 * owb-po7.2 + po7.3 — the orders sheet's own parts (design § 5h, § 5zj A; prototype portal.js `draftsBar`, `sentBanner`, sheet.js
 * `newsChips`, oplus.js `coverBtn`): the drafts bar (open a draft, its bin asks first, "Send…", "Delete the drafts" asks first), the
 * line after Send with "Take it back" while the factory has not confirmed, the "Withdrawn" chip, the "Waits · news" chips (each a door)
 * and the picture as a button (a camera on hover; always on a phone). Words: `portal-ordering` › `ordersSheet` (IT "voi").
 */
export const SHEET_NS = 'portal-ordering'

export interface DraftsBarModel {
  readonly drafts: readonly { readonly id: string; readonly title: string | null; readonly href: string }[]
  /** Why a delete waits (words), or null. */
  readonly deleteHeld: string | null
}

/** owb-po-lm2 (prototype `draftsBar`): open a draft, or delete one (it asks first); Send and "Delete the drafts" are the sheet's bulk bar. */
export interface DraftsBarActions {
  readonly onDelete?: (ids: readonly string[]) => void
}

export function DraftsBar({ model, actions }: { model: DraftsBarModel; actions?: DraftsBarActions }) {
  const t = useT(SHEET_NS)
  const [asking, setAsking] = useState<string | null>(null)
  if (model.drafts.length === 0) return null
  const name = (title: string | null) => title ?? t('ordersSheet.noSubject')
  const askingOne = asking ? model.drafts.find((draft) => draft.id === asking) : undefined
  // owr-s2-3 (walk 35; prototype portal.js draftsBar `.draftsbar.ask`): the question replaces the bar itself — the bin's words, Cancel,
  // Delete — in the same box (the warning's colours), never a banner somewhere else.
  if (askingOne) {
    return (
      <div className="fw-pos-drafts is-ask" role="group" aria-label={t('ordersSheet.deleteOne', { title: name(askingOne.title) })}>
        <Trash2 size={16} aria-hidden />
        <strong className="fw-pos-drafts-q">{t('ordersSheet.deleteOne', { title: name(askingOne.title) })}</strong>
        <Button size="sm" onClick={() => setAsking(null)}>
          {t('ordersSheet.cancel')}
        </Button>
        <Button
          size="sm"
          variant="danger"
          heldReason={model.deleteHeld}
          onClick={() => {
            const ids = [askingOne.id]
            setAsking(null)
            actions?.onDelete?.(ids)
          }}
        >
          <Trash2 size={14} aria-hidden /> {t('ordersSheet.delete')}
        </Button>
      </div>
    )
  }
  return (
    <div className="fw-pos-drafts" role="group" aria-label={t('ordersSheet.drafts', { count: model.drafts.length })}>
      <FileText size={16} aria-hidden />
      <strong>{t('ordersSheet.drafts', { count: model.drafts.length })}</strong>
      {model.drafts.slice(0, 4).map((draft) => (
        <span key={draft.id} className="fw-pos-draft">
          <a href={draft.href} className="fw-pos-link" title={t('ordersSheet.openDraft')}>
            {name(draft.title)}
          </a>
          <Button size="sm" variant="quiet" aria-label={t('ordersSheet.deleteThis', { title: name(draft.title) })} heldReason={model.deleteHeld} onClick={() => setAsking(draft.id)}>
            <Trash2 size={14} aria-hidden />
          </Button>
        </span>
      ))}
      {model.drafts.length > 4 ? <span className="fw-pos-quiet">{t('ordersSheet.more', { count: model.drafts.length - 4 })}</span> : null}
      <span className="fw-pos-grow" />
      <span className="fw-pos-quiet">{t('ordersSheet.notSent')}</span>
    </div>
  )
}

export interface SentLineModel {
  readonly titles: readonly (string | null)[]
  /** Some of them may still be taken back (the factory has not confirmed). */
  readonly takeBack: boolean
  /** PR-22 (video helper 12-21): how many of them can be taken back (absent: all) — fewer than sent: "Take back 1 of 2", never a "Take them
   * back" that sends orders the API will refuse for a known reason. */
  readonly takeBackCount?: number
  readonly busy: boolean
  /** A refusal of Take it back in words (the server's), or null. */
  readonly refused: string | null
  /** owr-s2-6 (P16): ONE order sent — its page ("Open the order"); null or absent: several sent (the design's line has none then). */
  readonly open?: string | null
  /** owr-s2-7 step 2 (prototype portal.js:128-133 sentBanner): Orders › Prices for a price holder ("It is on your Prices page too…" + Open
   * Prices); null or absent: no money words, no door. */
  readonly prices?: string | null
  /** owr-portal-fa (L2; prototype portal.js:130-132 `portalNo(o)`): each one's own number ("Your order 7"), in the titles' order; absent or a
   * null: "Your order" (one) — several are named in brackets only when each has its number. */
  readonly numbers?: readonly (string | null)[]
  /** owr-portal-fa (L2; portal.js:132): ONE order that remakes a past one — that order's number ("…, as a remake of Your order 13"). */
  readonly remakeOf?: string | null
  /** owr-portal-fa (L2; portal.js:132 `listed`): ONE order's lines that took the agreed price (the Prices words name them); absent or 0: the
   * words that ask for a price. */
  readonly listed?: number | null
}

/**
 * After Send: ONE green line that says what went, with Take it back until the factory confirms (settle 3: no number before Confirm).
 * owr-s2-6 (P16, prototype portal.js `sentBanner`): "Open the order · Take it back · OK" for one order; "The factory has it."
 * owr-portal-fa (L2; portal.js:127-133): "Sent: Your order 7 · <subject>." (a subject over 60 is cut with "…", its whole text the hint) ·
 * "Sent: 2 orders (Your order 7, Your order 8)." · "…, as a remake of Your order 13" · "…: 2 lines with the agreed price".
 */
export function SentLine({ model, onTakeBack, onOk }: { model: SentLineModel; onTakeBack?: () => void; onOk?: () => void }) {
  const t = useT(SHEET_NS)
  const one = model.titles.length === 1
  const numbers = model.numbers ?? []
  const subject = model.titles[0] ?? t('ordersSheet.noSubject')
  const shown = sentSubjectOf(subject)
  const named = numbers.length === model.titles.length && numbers.every((number) => number !== null)
  const title = one ? (
    <span title={shown.cut ? subject : undefined}>{t(shown.cut ? 'ordersSheet.sentOneCut' : 'ordersSheet.sentOne', { number: numbers[0] ?? t('ordersSheet.yourOrder'), title: shown.words })}</span>
  ) : named ? (
    t('ordersSheet.sentManyNamed', { count: model.titles.length, names: numbers.join(', ') })
  ) : (
    t('ordersSheet.sentMany', { count: model.titles.length })
  )
  const pricesWords = one ? (model.listed ? t('ordersSheet.sentPricesListed', { count: model.listed }) : t('ordersSheet.sentPrices')) : t('ordersSheet.sentPricesMany')
  return (
    <Banner
      tone={model.refused ? 'warning' : 'success'}
      icon={<CircleCheck size={16} aria-hidden />}
      title={title}
      action={
        <span className="fw-pos-acts">
          {one && model.open ? (
            <Button asChild size="sm">
              <a href={model.open}>
                <ShoppingBag size={14} aria-hidden /> {t('ordersSheet.open')}
              </a>
            </Button>
          ) : null}
          {model.prices ? (
            <Button asChild size="sm">
              <a href={model.prices}>
                <Banknote size={14} aria-hidden /> {t('ordersSheet.openPrices')}
              </a>
            </Button>
          ) : null}
          {model.takeBack ? (
            <Button size="sm" heldReason={model.busy ? t('ordersSheet.busy') : null} onClick={() => onTakeBack?.()}>
              <Undo2 size={14} aria-hidden /> {one ? t('ordersSheet.takeBack') : model.takeBackCount !== undefined && model.takeBackCount < model.titles.length ? t('ordersSheet.takeBackSome', { count: model.takeBackCount, total: model.titles.length }) : t('ordersSheet.takeBackAll')}
            </Button>
          ) : null}
          <Button size="sm" variant="quiet" onClick={() => onOk?.()}>
            {t('ordersSheet.ok')}
          </Button>
        </span>
      }
    >
      {model.refused ? (
        <p>{model.refused}</p>
      ) : (
        <p>
          {one ? (model.remakeOf ? t('ordersSheet.sentBodyRemake', { number: model.remakeOf }) : t('ordersSheet.sentBody')) : t('ordersSheet.sentBodyMany')}
          {model.prices ? ` ${pricesWords}` : null}
        </p>
      )}
    </Banner>
  )
}

/** "Withdrawn n": withdrawn orders are kept but hidden; the chip shows them again (pressed). */
export function WithdrawnChip({ count, shown, onToggle }: { count: number; shown: boolean; onToggle?: () => void }) {
  const t = useT(SHEET_NS)
  if (count === 0) return null
  return (
    <Button size="sm" variant={shown ? 'secondary' : 'quiet'} aria-pressed={shown} title={t('ordersSheet.withdrawnHint')} onClick={() => onToggle?.()}>
      <Eye size={14} aria-hidden /> {t('ordersSheet.withdrawn', { count })}
    </Button>
  )
}

/** The "Waits · news" chips of a row: each a door (the chat, the design, the order). */
export function WaitsChips({ chips, onChip }: { chips: readonly WaitChip[]; onChip?: (chip: WaitChip) => void }) {
  const t = useT(SHEET_NS)
  if (chips.length === 0) return <span className="fw-pos-quiet">—</span>
  return (
    <span className="fw-pos-chips">
      {chips.map((chip) => (
        <button key={chip.kind} type="button" className="fw-pos-chip" data-tone={chip.tone} onClick={() => onChip?.(chip)}>
          <Tag tone={chip.tone}>{t(`ordersSheet.${chip.key}`, { count: chip.count ?? 1 })}</Tag>
        </button>
      ))}
    </span>
  )
}

/** The picture of a row as a button: a camera shows on hover (always on a phone); the window "The picture of the order" opens. */
export function PictureButton({ picture, label, onPress }: { picture: ReactNode; label: string; onPress: () => void }) {
  return (
    <button type="button" className="fw-pos-pic" aria-label={label} title={label} onClick={onPress}>
      {picture}
      <span className="fw-pos-cam" aria-hidden>
        <Camera size={12} />
      </span>
    </button>
  )
}

/** owb-po7b: Sheet (the default) or List — the same rows, two faces; the choice stays in the address (`?view=list`). */
export function ViewSwitch({ view, onPick }: { view: 'sheet' | 'list'; onPick?: (view: 'sheet' | 'list') => void }) {
  const t = useT(SHEET_NS)
  return (
    <span className="fw-pos-acts fw-pos-view" role="group" aria-label={t('ordersSheet.view.aria')}>
      {(['sheet', 'list'] as const).map((each) => (
        <Button key={each} size="sm" variant={view === each ? 'secondary' : 'quiet'} aria-pressed={view === each} onClick={() => onPick?.(each)}>
          {each === 'sheet' ? <Sheet size={14} aria-hidden /> : <List size={14} aria-hidden />} {t(`ordersSheet.view.${each}`)}
        </Button>
      ))}
    </span>
  )
}
