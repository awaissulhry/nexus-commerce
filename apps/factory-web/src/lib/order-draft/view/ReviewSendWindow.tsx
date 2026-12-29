'use client'

import { AlertTriangle, CircleCheck, Hourglass, Info, Lock, Send } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Input, Spinner } from '@nexus/ui/primitives'
import { Textarea } from '../../i18n/ds-parts'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { reviewPointsOf, reviewSendHeldOf, type ReviewDraft } from '../review-send'
import { DraftDoorProvider, useDraftWords } from '../words'
import '../order-draft.css'
import { formatMoney } from '../../i18n/format'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import type { ReadPictures } from '../../record-picture/cache'
import type { PictureSource } from '../../record-picture/model'

/**
 * owb-po3.4 — the window "Review and send" (design § 5h; prototype sheet.js `sendModal`) for ONE or MANY drafts: each draft's lines and
 * pieces, its price (agreed, agreed for a part, or "the factory answers"; money only), its open points as WARNINGS (nothing here stops
 * you), a note to the factory (one draft), ONE button. A colleague who may not order reads who may (the button waits and says why).
 * After a send of many: how many went and each refused one with why (the server's words). The orders sheet (po7) and the order band
 * (web B) open it; on the base's WindowShell.
 */

export interface ReviewSendModel {
  readonly open: boolean
  readonly drafts: readonly ReviewDraft[]
  readonly currency: string
  /** The note to the factory (offered for one draft: it joins the draft's message). */
  readonly note: string
  readonly noteDoor: boolean
  /** Why Send waits (words: a colleague who may not order, a preview, offline), or null. */
  readonly held: string | null
  readonly busy: boolean
  /** After a send of many: how many went and the refused ones with why; null before. */
  readonly results: { readonly sent: number; readonly refused: readonly { readonly id: string; readonly title: string; readonly words: string }[] } | null
  /** owr-s2-3 (walk 33; prototype sendcard `orderPage(o, 54)`): each card's picture — the door's picture read; absent: no picture. */
  readonly pictures?: { readonly read: ReadPictures | null; readonly source: PictureSource } | null
  /** owr-portal-fa (L6; prototype sheet.js:140 msub "To Seed Factory A · Sales. You can still change…"): whom the orders go to (the
   * portal's company); absent or null: the line without it, as before. */
  readonly to?: string | null
  /** owr-portal-fa (H2 / L6; sheet.js:143 `cant`): a colleague who keeps drafts but may not order — the warning names who sends them
   * ("Ask Bianca Brand."; null: "Ask your admin."); the act holds with `held`. Absent or null: who may order (the quiet line). */
  readonly noSend?: { readonly names: string | null } | null
  /** owr-portal-fa (L6; sheet.js:138 `data-sendsub`): the subject typed for a draft that has none, by its id (saved at Send). */
  readonly subjects?: Readonly<Record<string, string>>
}

export interface ReviewSendActions {
  readonly onClose: () => void
  readonly onNote?: (text: string) => void
  /** owr-portal-fa (L6): a subject typed on the card of a draft that has none. */
  readonly onSubject?: (id: string, text: string) => void
  readonly onSend?: () => void
}

export function ReviewSendWindow({ model, actions }: { model: ReviewSendModel; actions: ReviewSendActions }) {
  return (
    <DraftDoorProvider door="portal">
      <ReviewSendFrame model={model} actions={actions} />
    </DraftDoorProvider>
  )
}

function ReviewSendFrame({ model, actions }: { model: ReviewSendModel; actions: ReviewSendActions }) {
  const { t } = useDraftWords()
  // PR-22 (video helper 12-21): while the drafts are still being read (none yet) the window says so — never "Review and send 0 orders".
  const reading = reviewReadingOf(model)
  const one = reading || model.drafts.length === 1
  // owr-portal-fa (the lead's fix; prototype sheet.js:144): a reader who may not order never gets a live Send — `reviewSendHeldOf`.
  const act = model.results ? null : { words: one ? t('window.send') : t('review.sendMany', { n: model.drafts.length }), onAct: () => actions.onSend?.(), held: reading ? t('review.reading') : reviewSendHeldOf(model, t('review.cantTitle')), busy: model.busy }
  // owr-portal-fa (L6; prototype sheet.js:146 mfoot `<span class="small muted grow">ⓘ Ctrl + Enter sends</span>`): the foot's left.
  const hint = act ? (
    <span className="fw-od-quiet">
      <Info size={14} aria-hidden /> {t('review.ctrlEnter')}
    </span>
  ) : undefined
  return (
    <WindowShell open={model.open} onClose={actions.onClose} icon={Send} tone="blue" title={one ? t('review.title') : t('review.titleMany', { n: model.drafts.length })} subtitle={model.to ? t('review.subTo', { company: model.to }) : t('review.sub')} act={act} more={hint} size="lg" width={760 /* owr-s2-24: P/sheet.js:140 sendModal `.modal.wide.sendmodal` */} closeHeld={model.busy ? t('window.busy') : null}>
      <ReviewSendBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** PR-22: the drafts are still being read — no draft yet and no answer (a door opens the window first, then reads each draft). */
export const reviewReadingOf = (model: Pick<ReviewSendModel, 'drafts' | 'results'>): boolean => model.results === null && model.drafts.length === 0

/** The window's body (exported for the tests: a server render draws no dialog). */
export function ReviewSendBody({ model, actions }: { model: ReviewSendModel; actions: ReviewSendActions }) {
  const words = useDraftWords()
  const { t } = words
  const money = (amount: string) => {
    const number = Number(amount)
    return Number.isFinite(number) ? formatMoney(number, model.currency, words.locale) : amount
  }
  if (reviewReadingOf(model)) {
    return (
      <div className="fw-odw">
        <p className="fw-od-quiet" role="status">
          <Spinner size={14} /> {t('review.reading')}
        </p>
      </div>
    )
  }
  /** A point in words: one line and one piece are said as one. */
  const sayPoint = (point: ReturnType<typeof reviewPointsOf>[number]): string => {
    const { params } = point
    if (point.key === 'review.lines' && params) return t(point.key, { lines: t('window.lineCount', { count: Number(params.lines) }), pieces: t('window.pieceCount', { count: Number(params.pieces), n: String(params.pieces) }) })
    return t(point.key, point.key === 'review.wanted' && params ? { ...params, day: words.day(String(params.day)) } : params)
  }
  if (model.results) {
    return (
      <div className="fw-odw">
        {model.results.sent > 0 ? <Banner tone="success" icon={<CircleCheck size={16} aria-hidden />} title={t('review.sentMany', { count: model.results.sent })} /> : null}
        {model.results.refused.length > 0 ? (
          <Banner tone="warning" icon={<AlertTriangle size={16} aria-hidden />} title={t('review.refusedMany', { count: model.results.refused.length })}>
            <ul className="fw-od-notes">
              {model.results.refused.map((row) => (
                <li key={row.id}>
                  <strong>{row.title}</strong>: {row.words}
                </li>
              ))}
            </ul>
          </Banner>
        ) : null}
      </div>
    )
  }
  return (
    <div className="fw-odw">
      {model.drafts.map((draft) => (
        <Card key={draft.id} padded>
          <section className="fw-od-section" aria-label={draft.title}>
            <div className="fw-od-parthead">
              {model.pictures ? <RecordPicture source={model.pictures.source} recordId={draft.id} number={draft.title} size="phone" read={model.pictures.read} /> : null}
              {/* owr-portal-fa (L6; prototype sheet.js:138): the draft's own number, the subject (or a box for one), what its lines hold. */}
              <span className="fw-od-sendhead">
                <small className="fw-od-quiet">
                  <strong>{draft.number ?? t('window.yourOrder')}</strong>
                </small>
                {draft.hasSubject === false ? (
                  <Input
                    value={model.subjects?.[draft.id] ?? ''}
                    maxLength={120}
                    placeholder={t('review.subjectPh')}
                    aria-label={t('review.subjectAria', { number: draft.number ?? t('window.yourOrder') })}
                    disabled={model.busy}
                    onChange={(event) => actions.onSubject?.(draft.id, event.target.value)}
                  />
                ) : (
                  <h3 className="fw-od-h2">{draft.title}</h3>
                )}
                {draft.items ? <small className="fw-od-quiet">{draft.items}</small> : null}
              </span>
              {draft.price ? (
                <span className="fw-od-total">
                  {draft.price.kind === 'FACTORY' ? t('review.priceFactory') : t(draft.price.kind === 'AGREED' ? 'review.priceAgreed' : 'review.pricePart', { amount: money(draft.price.amount) })}
                </span>
              ) : null}
            </div>
            <ul className="fw-od-still">
              {reviewPointsOf(draft).map((point) => (
                <li key={point.key} className={point.ok ? 'fw-od-quiet' : 'fw-od-held'}>
                  {point.ok ? <CircleCheck size={14} aria-hidden /> : <Hourglass size={14} aria-hidden />} {sayPoint(point)}
                </li>
              ))}
            </ul>
          </section>
        </Card>
      ))}
      {model.noteDoor ? (
        <Field label={t('review.note')}>
          <Textarea value={model.note} rows={2} maxLength={1000} placeholder={t('review.notePh')} onChange={(event) => actions.onNote?.(event.target.value)} />
        </Field>
      ) : null}
      {model.noSend ? (
        // owr-portal-fa (H2 / L6; prototype sheet.js:143 `note warn`): who prepares and who sends — named.
        <Banner tone="warning" icon={<Lock size={16} aria-hidden />} title={t('review.cantTitle')}>
          <p>{model.noSend.names ? t('review.cantAsk', { names: model.noSend.names }) : t('review.cantAskNone')}</p>
        </Banner>
      ) : model.held ? (
        <Banner tone="warning" icon={<Lock size={16} aria-hidden />} title={model.held} />
      ) : (
        <p className="fw-od-quiet">
          <Info size={14} aria-hidden /> {t('review.nothingStops')}
        </p>
      )}
    </div>
  )
}
