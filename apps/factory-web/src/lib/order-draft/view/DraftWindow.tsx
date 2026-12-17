'use client'

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Check, ChevronRight, CircleCheck, FileText, Image as ImageIcon, Info, Mail, Maximize2, Paperclip, Plus, Send, Trash2, Undo2, X } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Button, Input, Select, Tag } from '@nexus/ui/primitives'
import { DateField, Textarea } from '../../i18n/ds-parts'
import { useHeldModel } from '../../order-lines/redraw'
import { OrderLinesColumnsDoor, OrderLinesTable, type OrderLinesActions, type OrderLinesModel } from '../../order-lines/view/OrderLinesTable'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { DraftLinesGrid, type DraftGridHost } from '../../lines-grid/draft/DraftLinesGrid'
import type { ReadPictures } from '../../record-picture/cache'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import { SUBJECT_MAX, type HeaderDraft, type HeaderField, type ShipToOption, type StillOpenEntry } from '../model'
import type { DraftFile, DraftFilePart } from '../schema'
import { DraftDoorProvider, useDraftWords } from '../words'
import { ACCEPT, FilesBox, type FilesBoxModel } from './files'
import { StillOpen } from './StillOpen'
import '../order-draft.css'

/**
 * owb-po3.1 + po3.4 — THE NEW ORDER WINDOW (design § 5zi D; prototype portal.js `composeWin`, `cmpOpenHTML`, `composeSent`): ONE window
 * like a mail, on the base's WindowShell (the foot fixed; a sheet on a phone). Only a subject is needed; free text is a full order. In
 * order: the picture and the Subject (+ Wanted for, Your reference, Deliver to — owr-s2-7: "For your customer" in its place when the book is open)
 * · Lines (the ONE table) · Files (A mockup · A size file · Another file, or drop one) · Message to the factory. Beside it "Your order
 * at one look": lines, pieces, the sum (money only) · Still open (a list, never a stop; a row takes you to its field) · What happens
 * next. Head: "Draft saved hh:mm" and "Drafts n" (open one, or delete it with a question). Foot: the bin · Cancel (= save and close:
 * every field saves as you leave it; the shell's word, S2's WindowShell has no "Save and close" yet) · **Send to the factory**. Esc =
 * save and close; ⌘ / Ctrl + Enter sends (a field you are in is left first, so its words go with it). After Send the window stays:
 * "Your order is with the factory" (no number: the request's number is not the order's) + What happens next + **Open the order**.
 * Gone: the "more" button and the number field for pieces. Draws what it is given (the host's container holds the draft).
 */

export type DraftWindowPhase = 'loading' | 'draft' | 'sent' | 'closed' | 'missing' | 'failed'

export interface DraftWindowModel {
  readonly open: boolean
  readonly phase: DraftWindowPhase
  /** The subject, else "New order". */
  readonly title: string
  /** owb-po-lm2: whom the order goes to (the portal's company: "To: Seed Factory A · Sales"); absent: not said. */
  readonly to?: string | null
  /** "Draft saved 10:42", "Saved 10:42 by Marta", "Not saved yet". */
  readonly saved: string
  /** owb-po-lm2d (prototype head "✓ Draft saved 08:00"): the draft is saved (its words get the tick); absent or false: saving, failed or nothing yet. */
  readonly savedDone?: boolean
  /** "Drafts n": the customer's other drafts (null: none to show). */
  readonly drafts: readonly { readonly id: string; readonly title: string; readonly line: string }[] | null
  /**
   * owr-s2-7 step 1 (R5 P3; prototype portal.js:98): "For your customer" — the brand's own book: when it is open here, it takes Ship to's
   * place (none chosen = the party's default address); absent or null: Ship to + New address… as before (no book, a preview, a shut book).
   */
  readonly forCustomer?: { readonly value: string; readonly choices: readonly { readonly id: string; readonly name: string }[]; readonly held: string | null; readonly said: { readonly tone: 'success' | 'danger'; readonly key: string; readonly params?: Record<string, string> } | null } | null
  /** The picture of the order: chosen (a file) or the design of the first line; null: no draft yet (nothing to choose on). */
  readonly picture: { readonly chosen: boolean; readonly held: string | null } | null
  /** owr-s2-12 (walks 105 + 106): the draft as the picture batch reads it — the window's tile, its summary and the Sent card draw the
   * order's picture (the chosen file, else the design of the first line); absent or null: the image mark. */
  readonly pictureRecord?: { readonly recordId: string; readonly read: ReadPictures | null } | null
  /** owr-s2-12 P4 (prototype composeWin `cmp-remake`): the order this draft remakes ("Your order 13") and whether its lines are here yet;
   * absent or null: not a remake. owr-portal-fa (L3; portal.js:99 `orderPage(rm, 34)` + "Remake of Your order 13 · <subject>"): its id (its
   * picture, through `pictureRecord`'s read) and its subject (null: not read, or none). */
  readonly remake?: { readonly order: string; readonly linked: boolean; readonly id?: string | null; readonly subject?: string | null } | null
  readonly header: HeaderDraft
  readonly headerErrors: Partial<Record<HeaderField, string>>
  readonly shipTo: readonly ShipToOption[]
  readonly today: string
  readonly lines: OrderLinesModel
  /** The order's files (its own: mockups, size files, other files) and the ones going up. */
  readonly files: FilesBoxModel & { readonly sheets: readonly DraftFile[]; readonly logos: readonly string[] }
  readonly side: { readonly lines: number; readonly pieces: string; /** owr-s2-12: the pieces as a number ("1 piece" / "4 pieces"). */ readonly pieceCount?: number; readonly sum: string | null; readonly stillOpen: readonly StillOpenEntry[]; readonly openCount: number }
  /** Why Send waits (words), or null. */
  readonly sendHeld: string | null
  readonly busy: boolean
  /** Why the bin waits (words), or null; the question is open. */
  readonly deleteHeld: string | null
  readonly deleteAsk: boolean
  /** Why nothing can be written now (words), or null. */
  readonly writeHeld: string | null
  /** ONE banner, by weight (offline, changed elsewhere, a refusal, a done line). */
  readonly banner: { readonly tone: 'warning' | 'danger' | 'success' | 'info'; readonly title: string; readonly action?: { readonly words: string; readonly run: 'reload' | 'undo' | 'dismiss' } } | null
  /** After Send: what went (its subject, lines, pieces, files, wanted), and where "Open the order" leads. owr-s2-12 (walk 105): no line =
   * "Sent as a message". owr-s2-22 (prototype composeSent `portalNo(o)`): `yourNumber` — the sent order's own number in the reader's
   * words ("Your order 7"), drawn in the head and in "Your order 7 is with the factory."; absent or null: "Your order" as before. */
  readonly sent: { readonly subject: string; readonly lines: number; readonly pieces: string; readonly pieceCount?: number; readonly files?: number; readonly wanted: string | null; readonly openHref: string | null; readonly yourNumber?: string | null } | null
  /** A draft no longer a draft, or gone: its words and where it leads. */
  readonly end: { readonly title: string; readonly body: string; readonly openHref: string | null } | null
}

export interface DraftWindowActions {
  /** Save and close: Cancel, Esc, the backdrop, the X (every field saves as it is left; nothing is deleted). */
  readonly onClose: () => void
  readonly onSend?: () => void
  readonly onHeader?: (field: HeaderField, value: string) => void
  readonly onHeaderLeave?: (field: HeaderField) => void
  readonly onAddAddress?: () => void
  /** owr-s2-7 step 1: "For your customer" picked (the host links the draft to the brand's customer; it makes the draft first). */
  readonly onForCustomer?: (customerId: string) => void
  readonly onPicture?: () => void
  readonly onOpenDraft?: (id: string) => void
  readonly onDeleteDraft?: (id: string) => void
  readonly onAsk?: () => void
  readonly onAskCancel?: () => void
  readonly onDelete?: () => void
  readonly onFiles?: (part: DraftFilePart, files: File[]) => void
  readonly onRemoveFile?: (file: DraftFile) => void
  readonly onLogo?: (file: DraftFile, on: boolean) => void
  /** owr-s2-11 (walk 108): "Use <name> as the picture of the order" on a file of the mail (saved at once). */
  readonly onUsePicture?: (file: DraftFile) => void
  readonly lines?: OrderLinesActions
  /** Session 2 PR 2: the lines on THE grid (lib/lines-grid) — its write door and the draft; absent: the old table (a design fixture). */
  readonly grid?: DraftGridHost
  readonly onStillOpen?: (entry: StillOpenEntry) => void
  readonly onBanner?: (run: 'reload' | 'undo' | 'dismiss') => void
  readonly onOpenOrder?: () => void
  readonly onNewOrder?: () => void
}

export interface DraftWindowSlots {
  /** The host's panels under the lines (a past order, a sheet). owr-s2-12 P4: the "Add from" doors beside "Add a line" went. */
  readonly panels?: ReactNode
}

/** Leave the field you are in first (its words save as you leave it), then run: ⌘ Enter sends what you just typed too. */
const leaveFieldThen = (run: () => void) => () => {
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) document.activeElement.blur()
  run()
}

export function DraftWindow({ model, actions, slots }: { model: DraftWindowModel; actions: DraftWindowActions; slots?: DraftWindowSlots }) {
  return (
    <DraftDoorProvider door="portal">
      <DraftWindowFrame model={model} actions={actions} slots={slots} />
    </DraftDoorProvider>
  )
}

/**
 * owb-po-f4b (S1's golden stop cp-portal-draft) — the window as it is DRAWN: the held model (`useHeldModel`: nothing moves under a
 * pointer or a held Tab / Enter / Space, so a click or a Tab right after typing lands where it was aimed) — except what the person types
 * in the head (the Subject, Wanted for, Your reference, Deliver to, the Message, and their problems), which is the host's newest: drawn
 * from the held model, a typed field was put back for a render (and frozen while a key was down) and lost the keys typed meanwhile
 * ("Made-up: team jackets…" landed as "aeu:18ih…"; the caret jumped to the end of a word edited in the middle).
 */
export function drawnWindowModel(held: DraftWindowModel, given: DraftWindowModel): DraftWindowModel {
  return held === given ? given : { ...held, header: given.header, headerErrors: given.headerErrors }
}

function DraftWindowFrame({ model: given, actions, slots }: { model: DraftWindowModel; actions: DraftWindowActions; slots?: DraftWindowSlots }) {
  const { t } = useDraftWords()
  const model = drawnWindowModel(useHeldModel(given, given.open), given)
  const sent = model.phase === 'sent'
  const editing = model.phase === 'draft'
  // owb-po-lm2d (prototype `composeWin`, mode 'min'): "Make it small" folds the window into a bar at the bottom right (title + saved line);
  // its title or ⤢ opens it again, × saves and closes. Every field saved as it was left, so nothing waits while it is small.
  const [small, setSmall] = useState(false)
  useEffect(() => {
    if (!given.open || given.phase !== 'draft') setSmall(false)
  }, [given.open, given.phase])
  const openHref = sent ? model.sent?.openHref : model.end?.openHref
  // owr-s2-12 (walk 35; prototype composeWin `cmp-foot ask` — moved on purpose: the question was a banner at the window's top): the bin's
  // question REPLACES the foot — its words in bold, Cancel, the red Delete. Esc, the X and Cancel take the question back (nothing goes).
  const asking = editing && model.deleteAsk
  const act = asking
    ? { words: t('window.deleteGo'), icon: <Trash2 size={14} aria-hidden />, danger: true, onAct: () => actions.onDelete?.(), held: model.deleteHeld }
    : editing
      ? { words: t('window.send'), icon: <Send size={14} aria-hidden />, onAct: leaveFieldThen(() => actions.onSend?.()), held: model.sendHeld, busy: model.busy }
      : openHref
        ? { words: t('window.openOrder'), icon: <ChevronRight size={14} aria-hidden />, onAct: () => actions.onOpenOrder?.() }
        : null
  const more = asking ? (
    <span className="fw-odw-askfoot" role="alert">
      <strong>{t('window.deleteAsk')}</strong>
    </span>
  ) : sent ? (
    // owr-s2-12 (walk 105; prototype composeSent foot): Close · + Write another order · › Open the order, all at the right.
    <Button size="sm" className="fw-odw-another" onClick={() => actions.onNewOrder?.()}>
      <Plus size={14} aria-hidden /> {t('window.another')}
    </Button>
  ) : editing ? (
    // owb-po-lm2 (prototype foot): "Only a subject is needed." at the left; owb-po-lm2e: the bin at the right, just before "Save and close".
    <>
      <span className="fw-od-quiet fw-odw-only">
        <Info size={14} aria-hidden /> {t('window.only')}
      </span>
      <span className="fw-odw-bin">
        <Button size="sm" aria-label={t('window.delete')} heldReason={model.deleteHeld} onClick={() => actions.onAsk?.()}>
          <Trash2 size={14} aria-hidden />
        </Button>
      </span>
    </>
  ) : null
  // owb-po-lm2 (prototype head, S2's WindowShell #2132): the icon tile beside the window's name — a mail while it is written, a tick once
  // it is sent; the window near the whole screen; the way out says "Save and close" (every field saves as it is left).
  const savedLine = <SavedLine words={model.saved} done={model.savedDone === true} />
  // owb-po-lm2e (prototype `composeWin` head): "Drafts n" sits in the head beside "✓ Draft saved"; it opens the list at the body's top.
  const [draftsShown, setDraftsShown] = useState(false)
  const drafts = model.drafts && model.drafts.length > 0 ? model.drafts : null
  const headLine = (
    <span className="fw-odw-headline">
      {savedLine}
      {drafts ? (
        <Button size="sm" variant="quiet" className="fw-odw-draftsbtn" aria-expanded={draftsShown} aria-controls={draftsShown ? 'odw-drafts' : undefined} title={t('window.draftsTip')} onClick={() => setDraftsShown(!draftsShown)}>
          <FileText size={14} aria-hidden /> {t('window.drafts', { n: drafts.length })}
        </Button>
      ) : null}
    </span>
  )
  return (
    <>
      {/* owr-s2-12 (walk 105; prototype composeSent — moved on purpose: the 1320 × 780 window stayed): once sent, the window shrinks to
          "Sent · Your order" (620 px: order-draft.css), its foot Close · Write another order · Open the order. owr-s2-22: "Sent · Your
          order 7" — the sent order's own number (prototype portal.js:114 `portalNo(o)`). */}
      <WindowShell
        open={model.open && !small}
        onClose={asking ? () => actions.onAskCancel?.() : actions.onClose}
        title={sent ? t('window.sentTitle') : model.title}
        subtitle={editing ? headLine : sent ? (model.sent?.yourNumber ?? t('window.yourOrder')) : undefined}
        icon={sent ? Check : Mail}
        tone="emerald"
        {...(asking ? { leave: t('dialog.cancel') } : editing ? { leave: t('window.saveClose'), onMinimise: () => setSmall(true) } : sent ? { leave: t('window.close') } : {})}
        act={act}
        more={more}
        size={sent ? 'lg' : 'full'}
        closeHeld={model.busy ? t('window.busy') : null}
      >
        <DraftWindowBody model={model} actions={actions} slots={slots} draftsShown={draftsShown} />
      </WindowShell>
      {model.open && small ? (
        <div className="fw-odw-bar" role="dialog" aria-label={t('window.smallLabel')}>
          <button type="button" className="fw-odw-bartitle" aria-label={t('window.openSmall')} onClick={() => setSmall(false)}>
            <span className="fw-odw-bartile" aria-hidden>
              <Mail size={16} />
            </span>
            <span className="fw-odw-bartext">
              <strong>{model.title}</strong>
              {savedLine}
            </span>
          </button>
          <Button size="sm" variant="quiet" aria-label={t('window.openSmall')} title={t('window.openSmall')} onClick={() => setSmall(false)}>
            <Maximize2 size={14} aria-hidden />
          </Button>
          <Button size="sm" variant="quiet" aria-label={t('window.closeSmall')} title={t('window.closeSmall')} heldReason={model.busy ? t('window.busy') : null} onClick={actions.onClose}>
            <X size={14} aria-hidden />
          </Button>
        </div>
      ) : null}
    </>
  )
}

/** owb-po-lm2d (prototype `cmp-saved`): "✓ Draft saved 08:00" — the tick only once the draft is saved. */
function SavedLine({ words, done }: { words: string; done: boolean }) {
  return (
    <span className="fw-odw-saved">
      {done ? <Check size={12} aria-hidden /> : null}
      {words}
    </span>
  )
}

/** The window's body (exported for the tests and the design index: a server render draws no dialog). */
export function DraftWindowBody({ model, actions, slots, draftsShown = false }: { model: DraftWindowModel; actions: DraftWindowActions; slots?: DraftWindowSlots; /** owb-po-lm2e: the head's "Drafts n" opened the list. */ draftsShown?: boolean }) {
  const { t } = useDraftWords()
  // owr-s2-17 (look S2-5; P/portal.js composeWin + v2.css:832 `.cmp.drop`): a file dropped anywhere on the window joins the order's files
  // (no drop box): the window shows a dashed edge while a file is over it.
  const [dragging, setDragging] = useState(false)
  const takesDrop = model.files.open && !model.files.addHeld && model.writeHeld === null && actions.onFiles !== undefined
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!takesDrop || !Array.from(event.dataTransfer.types).includes('Files')) return
    event.preventDefault()
    if (!dragging) setDragging(true)
  }
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    setDragging(false)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!takesDrop) return
    event.preventDefault()
    setDragging(false)
    const list = Array.from(event.dataTransfer.files)
    if (list.length > 0) actions.onFiles?.('REFERENCE', list)
  }
  if (model.phase === 'loading') return <p className="fw-od-quiet">{t('window.loading')}</p>
  if (model.phase === 'sent' && model.sent) return <SentBody sent={model.sent} picture={model.pictureRecord ?? null} />
  if (model.phase !== 'draft') {
    return (
      <div className="fw-odw-end">
        <p className="fw-od-h2">{model.end?.title ?? t('window.failed')}</p>
        {model.end ? <p className="fw-od-quiet">{model.end.body}</p> : null}
      </div>
    )
  }
  const held = model.writeHeld !== null
  const error = (field: HeaderField) => (model.headerErrors[field] ? t(model.headerErrors[field]!) : undefined)
  const fileCount = model.files.files.length + model.files.sheets.length
  return (
    <div className={dragging ? 'fw-odw is-drop' : 'fw-odw'} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {/* owr-s2-12 (walk 35): the bin's question lives in the foot (DraftWindowFrame), never a banner here. */}
      {model.banner ? (
        <Banner
          tone={model.banner.tone}
          title={model.banner.title}
          action={
            model.banner.action ? (
              <Button size="sm" onClick={() => actions.onBanner?.(model.banner!.action!.run)}>
                {model.banner.action.words}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {draftsShown && model.drafts && model.drafts.length > 0 ? <DraftsList drafts={model.drafts} actions={actions} held={model.writeHeld} /> : null}
      <div className="fw-odw-main">
        <div className="fw-odw-body">
          <Card padded>
          <section className="fw-odw-top" aria-label={t('mail.subject')}>
            {/* owb-po-lm2e (prototype `composeWin`): a dashed box — the picture's tile (92 px) and "Picture" under it. */}
            <Button className="fw-odw-pic" variant="quiet" aria-label={t('window.picture')} heldReason={model.picture ? model.picture.held : t('window.pictureLater')} onClick={() => actions.onPicture?.()}>
              {/* owr-s2-12 (walk 106): the order's picture in its tile (the design of the first line until a file is chosen). */}
              <span className="fw-odw-pictile" aria-hidden>
                <OrderPic picture={model.pictureRecord ?? null} words={model.title} />
              </span>
              <span className="fw-odw-picword">
                <ImageIcon size={12} aria-hidden /> {model.picture?.chosen ? t('window.pictureChosen') : t('window.pictureWord')}
              </span>
            </Button>
            <div className="fw-odw-id">
              <Field label={t('mail.subject')} error={error('subject')}>
                {/* owr-gh-c-visual-p3 (V13-P23): the window opens on Subject, the one field needed (the DS Modal's `data-autofocus`; a
                    held field cannot take it, so the window's first button does). */}
                <Input
                  id="od-subject"
                  data-autofocus
                  value={model.header.subject}
                  maxLength={SUBJECT_MAX}
                  disabled={held}
                  placeholder={t('window.subjectPh')}
                  autoComplete="off"
                  onChange={(event) => actions.onHeader?.('subject', event.target.value)}
                  onBlur={() => actions.onHeaderLeave?.('subject')}
                />
              </Field>
              {model.to ? (
                <span className="fw-odw-to">
                  <Tag tone="neutral">
                    <span className="fw-odw-av" aria-hidden>
                      {model.to.trim().charAt(0).toUpperCase()}
                    </span>{' '}
                    {t('window.to', { company: model.to })}
                  </Tag>
                </span>
              ) : null}
              <div className="fw-odw-three" id="od-date" tabIndex={-1}>
                <Field label={t('window.wanted')} error={error('requestedDate')}>
                  <DateField
                    value={model.header.requestedDate}
                    min={model.today}
                    placeholder={t('window.wantedPh') /* owr-s2-28 (look S2-5): the design's empty date "dd/mm/yyyy", not "not set" */}
                    clearable
                    disabled={held}
                    onChange={(value) => {
                      actions.onHeader?.('requestedDate', value)
                      actions.onHeaderLeave?.('requestedDate')
                    }}
                  />
                </Field>
                <Field label={t('window.reference')} error={error('customerRef')}>
                  <Input value={model.header.customerRef} maxLength={100} disabled={held} placeholder={t('window.referencePh')} onChange={(event) => actions.onHeader?.('customerRef', event.target.value)} onBlur={() => actions.onHeaderLeave?.('customerRef')} />
                </Field>
                {model.forCustomer ? (
                  // owr-s2-7 step 1 (R5 P3; prototype portal.js:98): the brand's customer this order is for — it takes Ship to's place.
                  <Field label={t('window.forCustomer')}>
                    <span className="fw-odw-shipto">
                      <Select value={model.forCustomer.value} aria-label={t('window.forCustomerAria')} disabled={model.forCustomer.held !== null} title={model.forCustomer.held ?? undefined} onChange={(event) => actions.onForCustomer?.(event.target.value)}>
                        <option value="">—</option>
                        {model.forCustomer.choices.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.name}
                          </option>
                        ))}
                      </Select>
                      {model.forCustomer.said ? (
                        <small className="fw-od-quiet" role={model.forCustomer.said.tone === 'danger' ? 'alert' : 'status'}>
                          {t(model.forCustomer.said.key, model.forCustomer.said.params)}
                        </small>
                      ) : null}
                    </span>
                  </Field>
                ) : (
                <Field label={t('row.shipTo')} error={error('shipToAddressId')}>
                  <span className="fw-odw-shipto">
                    <Select
                      value={model.header.shipToAddressId}
                      disabled={held}
                      onChange={(event) => {
                        actions.onHeader?.('shipToAddressId', event.target.value)
                        actions.onHeaderLeave?.('shipToAddressId')
                      }}
                    >
                      <option value="">{t('head.shipToChoose')}</option>
                      {model.shipTo.map((option) => (
                        <option key={option.id} value={option.id}>
                          {[option.name, option.line].filter(Boolean).join(' — ')}
                          {option.isDefault ? ` (${t('head.default')})` : option.state === 'WAITING' ? ` (${t('head.waiting')})` : ''}
                        </option>
                      ))}
                    </Select>
                    {actions.onAddAddress ? (
                      <Button size="sm" variant="quiet" heldReason={model.writeHeld} onClick={() => actions.onAddAddress?.()}>
                        {t('window.newAddress')}
                      </Button>
                    ) : null}
                  </span>
                </Field>
                )}
              </div>
            </div>
          </section>
          </Card>
          {model.remake ? (
            // owr-s2-12 P4 (prototype composeWin `cmp-remake`): "↶ Remake of Your order 13" — linked; where its lines come from.
            // owr-portal-fa (L3; portal.js:99): the remade order's picture, then "↶ Remake of Your order 13 · <subject>".
            <div className="fw-odw-remake" role="note">
              {model.remake.id ? <RecordPicture source="customerOrder" recordId={model.remake.id} number={model.remake.order} size="cell" read={model.pictureRecord?.read ?? null} /> : null}
              <span className="fw-odw-remake-words">
                <strong>
                  <Undo2 size={14} aria-hidden /> {model.remake.subject ? t('remake.cardSubject', { order: model.remake.order, subject: model.remake.subject }) : t('remake.card', { order: model.remake.order })}
                </strong>
                <small>{t(model.remake.linked ? 'remake.linked' : 'remake.from')}</small>
              </span>
            </div>
          ) : null}
          <Card padded>
          <section className="fw-odw-sec" id="od-products" tabIndex={-1} aria-labelledby="odw-lines">
            {/* owb-po-lm2d (prototype `composeWin`): "Lines [n] Only if you want…" and the own columns' door ("Columns · 3…" / "Add a column…") at the head's right. */}
            <div className="fw-od-parthead fw-odw-lineshead">
              <h3 id="odw-lines" className="fw-od-h2">
                {t('window.lines')}
              </h3>
              {model.side.lines > 0 ? <Tag tone="neutral">{model.side.lines}</Tag> : null}
              <span className="fw-od-quiet">{t('window.linesHint')}</span>
              <span className="fw-odw-grow" />
              {actions.grid ? null : <OrderLinesColumnsDoor model={model.lines} actions={actions.lines} />}
            </div>
            {actions.grid ? <DraftLinesGrid model={model.lines} {...(actions.lines ? { actions: actions.lines } : {})} grid={actions.grid} /> : <OrderLinesTable model={model.lines} actions={actions.lines} columnsDoor="host" />}
            {slots?.panels}
          </section>
          </Card>
          <Card padded>
            <FilesSection model={model} actions={actions} />
          </Card>
          <Card padded>
          <section className="fw-odw-sec" aria-labelledby="odw-message">
            <Field label={t('window.message')} error={error('note')}>
              <Textarea value={model.header.note} rows={5} honourRows maxLength={4000} disabled={held} placeholder={t('window.messagePh')} onChange={(event) => actions.onHeader?.('note', event.target.value)} onBlur={() => actions.onHeaderLeave?.('note')} />
            </Field>
          </section>
          </Card>
        </div>
        {/* owr-s2-17 (look S2-5; P/portal.js `aside.cmp-side` + v2.css:1269-1273): ONE side panel — the order at one look, Still open,
            What happens next — a line between its parts, the heads small capital labels (it was three cards). owr-s2-28 (look round 3):
            no card — the panel is the window's own side column on its right edge, one line before it (order-draft.css). */}
        <aside className="fw-odw-side" aria-label={t('window.oneLook')}>
          <div className="fw-odw-panel">
            <section className="fw-odw-sum" aria-label={t('window.oneLook')}>
              <span className="fw-odw-sumpic" aria-hidden>
                <OrderPic picture={model.pictureRecord ?? null} words={model.title} />
              </span>
              <span className="fw-odw-sumtext">
              <strong className="fw-odw-sumtitle">{model.title}</strong>
              <p className="fw-od-quiet">
                {model.side.lines === 0
                  ? t('window.summaryNone')
                  : model.side.pieceCount !== undefined
                    ? `${t('window.lineCount', { count: model.side.lines })} · ${t('window.pieceCount', { count: model.side.pieceCount, n: model.side.pieces })}`
                    : t('window.summary', { lines: model.side.lines, pieces: model.side.pieces })}
                {/* owr-portal-fa (L11; prototype portal.js:106 `· ${plural(d.files.length, 'file')}`): the order's files, as the Files head counts them. */}
                {fileCount > 0 ? ` · ${t('window.fileCount', { count: fileCount })}` : null}
              </p>
              {model.side.sum ? <p className="fw-od-total">{t('window.sum', { sum: model.side.sum })}</p> : null}
              </span>
            </section>
            <StillOpen entries={model.side.stillOpen} openCount={model.side.openCount} noProducts={model.side.lines === 0} onGo={actions.onStillOpen} look="window" subjectNeeded={!model.header.subject.trim() && !model.header.note.trim()} bare />
            <section className="fw-od-section" aria-labelledby="odw-next">
              <h3 id="odw-next" className="fw-odw-cap">
                {t('window.nextTitle')}
              </h3>
              <ol className="fw-odw-steps">
                <li>{t('window.next1')}</li>
                <li>{t('window.next2')}</li>
                <li>{t('window.next3')}</li>
              </ol>
            </section>
          </div>
        </aside>
      </div>
    </div>
  )
}

/** "Drafts n": open one, or delete it with a question first (it was not sent: the factory never saw it). */
function DraftsList({ drafts, actions, held }: { drafts: NonNullable<DraftWindowModel['drafts']>; actions: DraftWindowActions; held: string | null }) {
  const { t } = useDraftWords()
  const [asking, setAsking] = useState<string | null>(null)
  // owb-po-lm2e: the list the head's "Drafts n" opens (the button lives in the head now).
  return (
    <div className="fw-odw-drafts" id="odw-drafts">
      <ul className="fw-odw-draftlist" aria-label={t('window.drafts', { n: drafts.length })}>
        {drafts.map((draft) => (
          <li key={draft.id}>
            {asking === draft.id ? (
              <span className="fw-od-buttons">
                <span>{t('window.deleteOther', { title: draft.title })}</span>
                <Button size="sm" onClick={() => setAsking(null)}>
                  {t('dialog.cancel')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  heldReason={held}
                  onClick={() => {
                    setAsking(null)
                    actions.onDeleteDraft?.(draft.id)
                  }}
                >
                  {t('window.deleteGo')}
                </Button>
              </span>
            ) : (
              <>
                <Button size="sm" variant="quiet" onClick={() => actions.onOpenDraft?.(draft.id)}>
                  <strong>{draft.title}</strong>
                </Button>
                <span className="fw-od-quiet">{draft.line}</span>
                <Button size="sm" variant="quiet" aria-label={t('window.deleteThis', { title: draft.title })} heldReason={held} onClick={() => setAsking(draft.id)}>
                  <Trash2 size={14} aria-hidden />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Files with their kind: A mockup (filed as a logo / artwork) · A size file (measurements, never a picture) · Another file; or drop one. */
function FilesSection({ model, actions }: { model: DraftWindowModel; actions: DraftWindowActions }) {
  const { t } = useDraftWords()
  const inputs = useRef<Partial<Record<DraftFilePart, HTMLInputElement | null>>>({})
  const kinds: readonly { part: DraftFilePart; key: string; icon: ReactNode }[] = [
    { part: 'LOGO', key: 'window.fileMockup', icon: <ImageIcon size={14} aria-hidden /> },
    { part: 'SHEET', key: 'window.fileSizes', icon: <FileText size={14} aria-hidden /> },
    { part: 'REFERENCE', key: 'window.fileOther', icon: <Paperclip size={14} aria-hidden /> },
  ]
  const count = model.files.files.length + model.files.sheets.length
  return (
    <section className="fw-odw-sec" aria-labelledby="odw-files">
      <div className="fw-od-parthead">
        <h3 id="odw-files" className="fw-od-h2">
          {t('window.files')}
        </h3>
        {count > 0 ? <Tag tone="neutral">{count}</Tag> : null}
        <span className="fw-od-quiet">{t('window.filesHint')}</span>
        <span className="fw-odw-grow" />
        {model.files.open
          ? kinds.map((kind) => (
              <span key={kind.part}>
                {/* owr-s2-17 (look S2-5; P/portal.js composeWin `sbtn`): the three kinds as outlined buttons */}
                <Button size="sm" variant="secondary" heldReason={model.files.addHeld} onClick={() => inputs.current[kind.part]?.click()}>
                  {kind.icon} {t(kind.key)}
                </Button>
                <input
                  ref={(node) => {
                    inputs.current[kind.part] = node
                  }}
                  type="file"
                  hidden
                  multiple
                  accept={ACCEPT[kind.part]}
                  aria-label={t(kind.key)}
                  onChange={(event) => {
                    const list = Array.from(event.target.files ?? [])
                    event.target.value = ''
                    if (list.length > 0) actions.onFiles?.(kind.part, list)
                  }}
                />
              </span>
            ))
          : null}
      </div>
      {model.files.sheets.length > 0 ? (
        <ul className="fw-od-filelist">
          {model.files.sheets.map((file) => (
            <li key={file.id} className="fw-od-quiet">
              <FileText size={14} aria-hidden /> {file.originalName ?? '—'} · {t('window.kindSizes')}
            </li>
          ))}
        </ul>
      ) : null}
      <FilesBox model={model.files} actions={{ onFiles: (files) => actions.onFiles?.('REFERENCE', files), onRemove: actions.onRemoveFile, onLogo: actions.onLogo, ...(actions.onUsePicture ? { onUsePicture: actions.onUsePicture } : {}) }} logo drop={false} />
    </section>
  )
}

/**
 * owr-s2-12 (walk 105; prototype `composeSent` — moved on purpose: the big window stayed with "0 lines · 0 pieces" under the line): "Your
 * order is with the factory." · the order's card (its picture, its subject, "Sent as a message" or its lines · pieces · files · wanted
 * for) · Now: / Next: / Until then (bold). No number (D7: "Your order" until Confirm).
 */
function SentBody({ sent, picture }: { sent: NonNullable<DraftWindowModel['sent']>; picture: DraftWindowModel['pictureRecord'] | null }) {
  const { t } = useDraftWords()
  const facts = [
    sent.lines === 0 ? t('window.sentText') : `${t('window.lineCount', { count: sent.lines })} · ${t('window.pieceCount', { count: sent.pieceCount ?? 0, n: sent.pieces })}`,
    sent.files ? t('window.fileCount', { count: sent.files }) : null,
    sent.wanted ? t('window.sentWanted', { day: sent.wanted }) : null,
  ].filter((part): part is string => part !== null)
  return (
    <div className="fw-odw-sent" role="status">
      <span className="fw-odw-ok" aria-hidden>
        <CircleCheck size={22} />
      </span>
      {/* owr-s2-22 (prototype portal.js:115): "Your order 7 is with the factory." — the sent order's own number; none: as before. */}
      <h3 className="fw-odw-senth">{sent.yourNumber ? t('window.sentLineNumbered', { number: sent.yourNumber }) : t('window.sentLine')}</h3>
      <div className="fw-odw-sentcard">
        <OrderPic picture={picture} words={sent.yourNumber ?? t('window.yourOrder')} />
        <span className="fw-odw-sentcard-words">
          <strong>{sent.subject}</strong>
          <small>{facts.join(' · ')}</small>
        </span>
      </div>
      <ol className="fw-odw-steps is-sent">
        <li>
          <b>{t('window.sent1Lead')}</b> {t('window.sent1')}
        </li>
        <li>
          <b>{t('window.sent2Lead')}</b> {t('window.sent2')}
        </li>
        <li>
          <b>{t('window.sent3Lead')}</b> {t('window.sent3')}
        </li>
      </ol>
    </div>
  )
}

/** owr-s2-12 (walks 105 + 106): the order's picture as every list draws it (the chosen file, else the design of the first line); none read
 * yet: the image mark. */
function OrderPic({ picture, words }: { picture: DraftWindowModel['pictureRecord'] | null; words: string }) {
  if (!picture) {
    return (
      <span className="fw-odw-orderpic is-none" aria-hidden>
        <ImageIcon size={20} />
      </span>
    )
  }
  return (
    <span className="fw-odw-orderpic">
      <RecordPicture source="customerRequest" recordId={picture.recordId} number={words} size="board" read={picture.read} />
    </span>
  )
}
