'use client'

import { CalendarDays, Check, CircleAlert, Hourglass, Kanban, Shirt } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Tag } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell' // owb-of-lm10: THE window frame
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow' // owr-s2-ov2a: the override kit's ONE window
import { formatDate } from '../../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { draftTitleOf, productRowsOf, rowLabelOf } from '../../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { useSizeCopy } from '../../../../../lib/order-draft/view/RowWindows'
import { SizeGridEditor } from '@nexus/ui/grid/size-grid/index'
import type { StyleDetail } from '../../../inquiries/api'
import { useFlowWords } from '../../record/flow-words'
import { requestTitleOf } from '../request-title' // owr-s2-39a step 1: the ONE title (no first line's style as the subject)
import { cellsOf, confirmAsOf, confirmHeldOf, missingOf, openDetailsOf, productHeldOf, promiseProblemOf, sizesTextOf, textOrderOf } from '../confirm-model'
import { sheetLineHrefOf } from '../../list/office-sheet/sheet-link' // owr-s1-f4c: F4b's "Open the sheet" address (the cursor on the line); owr-s1-fx18: a draft → the sheet's Drafts
import type { ConfirmActions, ConfirmState } from '../use-confirm-order'
import { YellowLine } from '../../../../../lib/record-sections/YellowLine' // owb-of7 step 4
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture' // owr-s2-4 step 5 (O13)
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
// owr-s2-4 step 5 (M-2): the draft parts' own look comes with the window — opened from Incoming or the sheet (no draft page loaded) its
// two days stood one under the other and its open details had a bullet dot.
import '../../../../../lib/order-draft/order-draft.css'
import './office-draft.css'

export interface ConfirmWindowModel {
  readonly record: DraftRecord
  readonly confirm: ConfirmState
  readonly details: Readonly<Record<string, StyleDetail>>
  /** The styles the product picker offers (the customer's own and the open ones); null while read. */
  readonly styles: readonly { readonly id: string; readonly code: string; readonly name: string }[] | null
  /** Why nothing can be written (a reader): the window's act holds with it. */
  readonly writeHeld: string | null
  /** Today in the company's zone (YYYY-MM-DD): a promised day before it is refused. */
  readonly today: string
  /** owr-s2-4 step 5 (O13): the order's picture — the page's ONE batch read of the request's picture (absent: a design case, the shirt). */
  readonly picture?: { readonly read: ReadPictures | null } | null
  /** owr-s2-30 (look round 5, S2-16 / M-2; prototype office.js:148 `custOf(o).name · N pieces`): the customer's short name (its trade name,
   * else its legal name: the office read's `party.name`); absent or null while not read: the pieces alone. */
  readonly customer?: string | null
  /** owr-s1-f4c: the company's address prefix ("/w/<code>") for a text order's "Open the sheet"; absent: the act is held. */
  readonly prefix?: string
}

/**
 * owb-of5 step 4 (design plan § 5g, § 5zl A; prototype office.js officeModal confirm, core.js confirm) — THE Confirm window, one for the
 * band, the orders sheet and Incoming: the promised day (beside the day the customer wants; a past or empty day refused in words), the
 * open details as yellow lines (only what is NOT a stop today), one section per row with what the order still needs (a product, a
 * colour, pieces: today's fields). A line without a product → "Pick the product first" and the main button held (A-5, L1). Draws its
 * model; fetches nothing (the container's hook reads and sends).
 */
export function ConfirmOrderWindowView({ model, actions }: { model: ConfirmWindowModel; actions?: ConfirmActions }) {
  const { t, locale } = useDraftWords()
  const f = useFlowWords()
  const copy = useSizeCopy()
  const { record, confirm } = model
  // owr-s1-f4c (F4 row 37; prototype office.js:142-145): an order that came as text with a line still without a product opens P's own
  // window instead — the product is picked in the sheet ("The agreed price comes by itself"), then the Confirm opens as below.
  const textOrder = textOrderOf(record.request)
  if (textOrder) return <PickProductFirst model={model} text={textOrder.text} firstLineId={textOrder.firstLineId} actions={actions} />
  const rows = productRowsOf(record.request)
  const quote = confirmAsOf(rows) === 'QUOTE'
  const product = productHeldOf(rows, confirm.entries)
  const promise = promiseProblemOf(confirm.promise, model.today, confirm.noDate) // owr-s2-ov2a (A14): "No date yet" sends none
  const held = confirmHeldOf(rows, confirm.entries)
  const open = openDetailsOf(record.request.stillOpen, rows, t)
  const title = draftTitleOf(record.request, t)
  const styles = model.styles ?? []
  const travel = rows.flatMap((row) => row.choices.map((choice) => `${choice.topic}: ${choice.picked ?? t('state.OPEN')}`))
  const missing = <Tag tone="danger">{t('state.MISSING')}</Tag>
  const wanted = record.request.requestedDate
  // The act's held words, the first that holds: who may not write, a send running, a line without a product, the promised day, a row's need.
  const actHeld =
    model.writeHeld ??
    (confirm.busy ? t('save.saving') : null) ??
    (product ? f('cf.pickProduct', { seq: product.seq }) : null) ??
    (promise ? f(promise) : null) ??
    (held ? (held.seq === 0 ? t('cf.noRows') : t('cf.heldRow', { seq: held.seq, list: held.needs.map((key) => t(key)).join(', ') })) : null)
  // owb-of-lm10 (LOOK MATCH; prototype office.js officeModal confirm + ui.js modalShell): THE window frame with the design's head (the
  // check in a blue tile, "Confirm the order"), the act "✓ Confirm the order" last, Cancel before it; ⌘ Enter, Escape and the phone sheet
  // (its foot stacked) are the frame's own.
  // owr-s2-ov2a (BLOCKS A12): a custom-size row — "Confirm as order" right beside the quote act (the server asks why: MTM_AS_ORDER).
  // (BLOCKS A8, A12; the override kit): a refusal of warnings only opens the ONE "Do it anyway…" window over it; its act is this
  // Confirm's own and sends the same body again with the reason.
  const anyway = confirm.anyway
  return (
    <>
      <WindowShell
        open
        size="md" /* owr-s2-4 step 5 (M-2): the design's window is 560 wide (prototype office.js officeModal confirm) */
        icon={Check}
        tone="blue"
        onClose={() => actions?.onClose?.()}
        title={quote ? t('cf.windowQuote', { title }) : f('lm.confirm.title')}
        closeHeld={confirm.busy ? t('save.saving') : null}
        act={{ words: quote ? t('cf.goQuote') : f('lm.confirm.act'), icon: <Check aria-hidden />, held: actHeld, onAct: () => actions?.onSend?.() }}
        beside={
          quote ? (
            <Button variant="secondary" heldReason={actHeld} onClick={() => actions?.onSendAsOrder?.()}>
              {f('cf.asOrder')}
            </Button>
          ) : undefined
        }
      >
        <div className="fw-od-dialog">
          <div className="fw-od-cfcard">
            {/* owr-s2-4 step 5 (O13; prototype office.js confirm card): the order's picture through the ONE batch read (the request's
                picture, as the Draft / Sent page draws it); a design case without the read keeps the shirt. */}
            <span className="fw-od-cfcard-pic" aria-hidden="true">
              {model.picture ? <RecordPicture source="portalOrder" recordId={record.request.id} number={record.request.number ?? title} size="board" read={model.picture.read} /> : <Shirt size={26} />}
            </span>
            <span className="fw-od-cfcard-said">
              {/* owr-s2-39a step 1 (look round 7 S2-16 "No-subject"; P/office.js:148): "SEED-RQ-0001 · New order", never the first line's style. */}
              <strong>{requestTitleOf(record.request, { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') })}</strong>
              <span className="fw-od-quiet">{[model.customer || null, f('lm.confirm.pieces', { count: record.request.summary.pieces })].filter(Boolean).join(' · ')}</span>
            </span>
          </div>
          {confirm.failed ? (
            <Banner tone="danger" title={confirm.failed.startsWith('cf.') ? f(confirm.failed) : confirm.failed}>
              {confirm.why?.length ? (
                <ul className="fw-od-notes">
                  {confirm.why.map((why) => {
                    const words = 'words' in why ? why.words : f(why.key, why.params)
                    return <li key={words}>{words}</li>
                  })}
                </ul>
              ) : null}
            </Banner>
          ) : null}
          {/* A-5 (the one stop that stays): a line without a product — pick it here, or in the sheet; the main button waits. */}
          {product ? (
            <Banner tone="danger" title={f('cf.pickProductTitle')}>
              {f('cf.pickProductWhy', { seq: product.seq })}
            </Banner>
          ) : null}
          {quote ? <Banner tone="info" title={t('cf.quote', { seq: rows.find((row) => row.sizing === 'MADE_TO_MEASURE')!.seq })} /> : null}
          {/* The open details: yellow lines — what is still open and does NOT stop the confirm (the history keeps it). */}
          {open.length > 0 ? (
            // owb-of7 step 4: the open details are THE yellow line (lib/record-sections YellowLine). owb-of-lm10 (prototype): words only —
            // the window's ONE act confirms with them open (no second "Go on").
            <YellowLine>
              <strong>{f('cf.openTitle', { count: open.length })}</strong>
              <ul className="fw-od-notes">
                {open.map((entry) => (
                  <li key={entry.id}>
                    {/* owr-s2-27 (look round 3 S2-16; prototype v2.css .openlist li: the whole line semibold). */}
                    <Hourglass size={14} aria-hidden />{' '}
                    <strong>
                      {entry.label}
                      {entry.what ? `: ${entry.what}` : ''}
                    </strong>
                  </li>
                ))}
              </ul>
              <p className="fw-od-quiet">{f('cf.openWhy')}</p>
            </YellowLine>
          ) : null}
          {/* The promised day, beside the day the customer wants: the customer sees it; a past or empty day is refused in words. */}
          {/* owr-s2-4 step 5 (M-2): the two days side by side (one under the other on a phone), as the design. */}
          <div className="fw-od-fields fw-od-two">
            {/* owr-s2-ov2a (BLOCKS A14): "No date yet" under the day — the order goes without a promised day (promised later on the order). */}
            <div>
              <Field label={f('cf.promised')} error={promise ? f(promise) : undefined} hint={confirm.noDate ? f('cf.noDateHint') : undefined}>
                <Input type="date" value={confirm.noDate ? '' : confirm.promise} min={model.today} disabled={confirm.noDate} onChange={(event) => actions?.onPromise?.(event.target.value)} aria-invalid={promise ? true : undefined} />
              </Field>
              <Checkbox checked={confirm.noDate} onChange={(event) => actions?.onNoDate?.(event.target.checked)} label={f('cf.noDate')} />
            </div>
            <Field label={f('cf.wanted')}>
              <span className="fw-od-cfwanted">{wanted ? formatDate(`${wanted.slice(0, 10)}T12:00:00Z`, { locale }) : f('cf.wantedNone')}</span>
            </Field>
          </div>
          {/* owb-of-lm10 (prototype): the promise said once, in a blue note under the two days. */}
          {/* owr-s2-4 step 5 (M-2): the blue note says its sentence ONCE (the design's words), no bold title repeating it. */}
          {/* owr-s2-27 (look round 3 S2-16; prototype office.js:152 `.note.info`): its first sentence bold, the rest plain ("Production ›"), a
              plain box (no accent rule: fw-od-promise). owr-s2-30 (look round 5): ONE paragraph — the bold sentence inline, then the rest, in
              the page's dark text; no rule at all (order-draft.css). */}
          <Banner className="fw-od-promise" tone="info" icon={<CalendarDays size={18} aria-hidden />}>
            <b>{f('owr.confirm.promiseNoteHead')}</b> {f('owr.confirm.promiseNote')}
          </Banner>
          {rows.map((row) => {
            const entry = confirm.entries[row.id]
            if (!entry) return null
            const needs = missingOf(row, entry)
            // owr-s2-4 step 5 (M-2): a row with nothing to decide draws no block ("Decided" + "As in the draft" are not the design's); who
            // sees prices keeps its unit price field (the price is set at the confirm), nothing more.
            if (!entry.needs && entry.styleId && needs.length === 0 && !record.seesPrices) return null
            const colours = entry.styleId ? (model.details[entry.styleId]?.colourways ?? []).filter((colourway) => colourway.status === 'ACTIVE') : []
            const colour = colours.find((colourway) => colourway.id === entry.colourwayId) ?? null
            const offered = colour?.offeredSizes ?? []
            return (
              <section key={row.id} className="fw-od-section fw-od-confirmrow" aria-label={rowLabelOf(row, t)}>
                <div className="fw-od-parthead">
                  <strong>{rowLabelOf(row, t)}</strong>
                  {row.sizing ? <Tag tone="info">{t(`siz.${row.sizing}`)}</Tag> : null}
                  {!entry.styleId ? (
                    <Tag tone="danger">
                      <CircleAlert size={12} aria-hidden /> {f('cf.noProduct')}
                    </Tag>
                  ) : null}
                </div>
                {entry.needs ? (
                  <div className="fw-od-fields">
                    <Field label={<>{t('row.style')} {!entry.styleId ? missing : null}</>}>
                      <Select value={entry.styleId ?? ''} onChange={(event) => actions?.onStyle?.(row.id, event.target.value)}>
                        <option value="">{t('cf.pickStyle')}</option>
                        {styles.map((style) => (
                          <option key={style.id} value={style.id}>
                            {style.code} · {style.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={<>{t('col.colour')} {!entry.colourwayId ? missing : null}</>}>
                      <Select value={entry.colourwayId ?? ''} disabled={!entry.styleId} onChange={(event) => actions?.onEntry?.(row.id, { colourwayId: event.target.value || null })}>
                        <option value="">{t('cf.pickColour')}</option>
                        {colours.map((colourway) => (
                          <option key={colourway.id} value={colourway.id}>
                            {colourway.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={<>{t('pc.sizesCaption')} {needs.includes('need.pieces') ? missing : null}</>} hint={row.pieces.mode === 'PEOPLE' ? t('cf.fromPeople', { count: row.pieces.people }) : !entry.styleId ? t('cf.sizesAfterStyle') : row.pieces.mode === 'TOTAL' ? t('cf.sizesLater', { count: row.pieces.total }) /* owr-s2-ov2b */ : undefined}>
                      {/* od-w2.5: the style's size grid once a colour with its sizes is picked; typed only when the style has no size chart. */}
                      {offered.length > 0 && colour ? (
                        <SizeGridEditor
                          layout="auto"
                          colours={[{ key: row.id, label: colour.name, offered: [...offered] }]}
                          sizes={offered.map((size) => ({ key: size, label: size }))}
                          value={{ [row.id]: cellsOf(entry.sizesText) }}
                          onChange={(next) => actions?.onEntry?.(row.id, { sizesText: sizesTextOf(next[row.id] ?? {}) })}
                          issues={[]}
                          caption={`${t('pc.sizesCaption')} · ${rowLabelOf(row, t)}`}
                          locale={INTL_LOCALE[locale]}
                          copy={copy}
                        />
                      ) : (
                        <Input value={entry.sizesText} placeholder="48:2 50:3" disabled={entry.styleId !== null && entry.colourwayId === null} onChange={(event) => actions?.onEntry?.(row.id, { sizesText: event.target.value })} />
                      )}
                    </Field>
                    {record.seesPrices ? (
                      <Field label={t('cf.unit')}>
                        <Input value={entry.unitPrice} inputMode="decimal" onChange={(event) => actions?.onEntry?.(row.id, { unitPrice: event.target.value })} />
                      </Field>
                    ) : null}
                  </div>
                ) : (
                  <div className="fw-od-fields">
                    {record.seesPrices ? (
                      <Field label={`${t('cf.unit')} · ${t('cf.listPrice')}`}>
                        <Input value={entry.unitPrice} inputMode="decimal" onChange={(event) => actions?.onEntry?.(row.id, { unitPrice: event.target.value })} />
                      </Field>
                    ) : null}
                  </div>
                )}
              </section>
            )
          })}
          {travel.length > 0 ? <p className="fw-od-quiet">{t(quote ? 'cf.travelQuote' : 'cf.travel', { words: travel.join(' · ') })}</p> : null}
        </div>
      </WindowShell>
      <DoItAnywayWindow
        open={anyway !== null}
        onClose={() => actions?.onAnywayClose?.()}
        warnings={anyway?.warnings ?? []}
        act={{ words: anyway?.body.as === 'QUOTE' ? t('cf.goQuote') : f('lm.confirm.act'), run: (override) => actions?.onAnyway?.(override), busy: confirm.busy }}
      />
    </>
  )
}

/**
 * owr-s1-f4c (prototype office.js:142-145 `confirm` on a text order; ui.js modalShell: the info head): "Pick the product first" — the card
 * (the order's picture, its number · subject, "customer · sent as text"), the warning, the customer's text, Cancel · [Open the sheet] (the act:
 * F4b's address, the cursor on the first line without a product; the window closes and the page goes there). Nothing is confirmed here.
 */
function PickProductFirst({ model, text, firstLineId, actions }: { model: ConfirmWindowModel; text: string | null; firstLineId: string; actions?: ConfirmActions | undefined }) {
  const f = useFlowWords()
  const { record } = model
  const number = record.request.number
  const href = model.prefix !== undefined ? sheetLineHrefOf(model.prefix, { number, status: record.request.status }, firstLineId) : null
  return (
    <WindowShell
      open
      size="md"
      onClose={() => actions?.onClose?.()}
      title={f('cf.textTitle')}
      act={{ words: f('owr.sentLines.openSheet'), icon: <Kanban aria-hidden />, held: href ? null : f('cf.textNoSheet'), onAct: () => (href ? actions?.onOpenSheet?.(href) : undefined) }}
    >
      <PickProductFirstBody model={model} text={text} />
    </WindowShell>
  )
}

/** owr-s1-f4c: the window's body (the card, the warning, the customer's text) — drawn inside the frame above. */
export function PickProductFirstBody({ model, text }: { model: ConfirmWindowModel; text: string | null }) {
  const f = useFlowWords()
  const { record } = model
  return (
    <div className="fw-od-dialog">
      <div className="fw-od-cfcard">
        <span className="fw-od-cfcard-pic" aria-hidden="true">
          {model.picture ? <RecordPicture source="portalOrder" recordId={record.request.id} number={record.request.number ?? record.request.id} size="board" read={model.picture.read} /> : <Shirt size={26} />}
        </span>
        <span className="fw-od-cfcard-said">
          <strong>{requestTitleOf(record.request, { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') })}</strong>
          <span className="fw-od-quiet">{[model.customer || null, f('cf.sentAsText')].filter(Boolean).join(' · ')}</span>
        </span>
      </div>
      <Banner tone="warning" title={f('cf.textWarn')}>
        {f('cf.textWhy')}
      </Banner>
      {text ? <p className="fw-od-cftext">{text}</p> : null}
    </div>
  )
}
