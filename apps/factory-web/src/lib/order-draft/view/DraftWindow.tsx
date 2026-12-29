'use client'

import { useCallback, useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { Check, ChevronRight, CircleCheck, Image as ImageIcon, Mail, Maximize2, Plus, Send, Trash2, Undo2, X } from 'lucide-react'
import { Banner, useNarrow } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { DraftLinesGrid, type DraftGridDoor, type DraftGridHost } from '../../lines-grid/draft/DraftLinesGrid'
import type { DraftLinesActions, DraftLinesModel } from '../../lines-grid/draft/model'
import type { ReadPictures } from '../../record-picture/cache'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import { useHeldModel } from '../held-model'
import type { HeaderDraft, HeaderField, SendHold, ShipToOption, StillOpenEntry } from '../model'
import type { DraftFile, DraftFilePart } from '../schema'
import { DraftDoorProvider, useDraftWords } from '../words'
import { attach, OrderTop, type ForCustomer, type OrderLetterModel } from './OrderTop'
import { FootLine } from './FootLine'
import { StillOpen } from './StillOpen'
import '../order-draft.css'
import { scrollWay } from '../../less-motion/scroll-way'

/**
 * THE NEW ORDER WINDOW (Session 2 PR 2, design 1 and 6; it was owb-po3's mail with a side panel): ONE window on the base's WindowShell,
 * wide as the screen. On top the mail part (OrderTop: picture · Subject · To · Wanted for · Your reference · Deliver to · the message ·
 * attachments), under it THE lines grid, full width, then the host's panels (a past order, a sheet). Nothing beside it: the count of the
 * lines is in the grid's bar, "Still open n" in the foot — a list, never a stop (a row takes you to its field). Head: "New order", that
 * it saves as you type, "Drafts n", "Make it small". Foot: Still open · "Only a subject is needed." · Delete draft · Save and close ·
 * **Send to the factory**. A phone: the fields in one column, a card per line, and a foot with "Add lines" and "Send" only.
 * Esc = save and close; ⌘ / Ctrl + Enter sends (a field you are in is left first, so its words go with it). After Send the window stays:
 * "Your order is with the factory" + What happens next + **Open the order**. Draws what it is given (the host holds the draft).
 */

export type DraftWindowPhase = 'loading' | 'draft' | 'sent' | 'closed' | 'missing' | 'failed'

export interface DraftWindowModel {
  readonly open: boolean
  readonly phase: DraftWindowPhase
  /** The subject, else "New order". */
  readonly title: string
  /** owb-po-lm2: whom the order goes to (the portal's company: "To: Seed Factory A · Sales"); absent: not said. */
  readonly to?: string | null
  /** "Draft saved 10:42", or "Saves when you type" (the small bar; a phone's head says "Saved"). */
  readonly saved: string
  /** A field of the mail part was not saved: why, in words (the head says it); absent or null: it was. */
  readonly saveFailed?: string | null
  /** owb-po-lm2d (prototype head "✓ Draft saved 08:00"): the draft is saved (its words get the tick); absent or false: saving, failed or nothing yet. */
  readonly savedDone?: boolean
  /** "Drafts n": the customer's other drafts (null: none to show). */
  readonly drafts: readonly { readonly id: string; readonly title: string; readonly line: string }[] | null
  /** owr-s2-7 step 1: "For your customer" — the brand's own book, when it is open here; else Deliver to. */
  readonly forCustomer?: ForCustomer | null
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
  /** The order's name while nobody typed one: its first product (null: no line yet). */
  readonly subjectFrom?: string | null
  readonly headerErrors: Partial<Record<HeaderField, string>>
  /** Nothing to choose from here: on a phone the subject and the message stand open from the start. */
  readonly startsWithWords?: boolean
  /** Send asked for the subject: on a phone it is shown. */
  readonly asksSubject?: boolean
  readonly shipTo: readonly ShipToOption[]
  /** N22 (session 6): the addresses are hidden from this reader. */
  readonly shipToHidden?: boolean
  readonly today: string
  readonly lines: DraftLinesModel
  /** The order's files (its own: mockups, size files, other files) and the ones going up. */
  readonly files: OrderLetterModel & { readonly sheets: readonly DraftFile[] }
  /** The lines there are, whether there is a draft yet (one to delete), and what is still open. */
  readonly side: { readonly lines: number; readonly draft: boolean; readonly stillOpen: readonly StillOpenEntry[]; readonly openCount: number }
  /** Why Send waits (words), or null. */
  readonly sendHeld: string | null
  /** This person fills the draft and may not send it: their press asks a colleague. The button's words, and who sends it. Absent: it sends. */
  readonly asks?: { readonly act: string; readonly who: string } | null | undefined
  /** The value that holds Send, in its own words (the foot says it, with "Show me"); absent or null: none does. */
  readonly hold?: SendHold | null
  readonly busy: boolean
  /** Why the bin waits (words), or null. */
  readonly deleteHeld: string | null
  /** Why nothing can be written now (words), or null. */
  readonly writeHeld: string | null
  /** ONE banner, by weight (offline, changed elsewhere, a refusal, a done line). */
  readonly banner: { readonly tone: 'warning' | 'danger' | 'success' | 'info'; readonly title: string; readonly action?: { readonly words: string; readonly run: 'reload' | 'undo' | 'dismiss' } } | null
  /** After Send: what went (its subject, lines, pieces, files, wanted), and where "Open the order" leads. owr-s2-12 (walk 105): no line =
   * "Sent as a message". owr-s2-22 (prototype composeSent `portalNo(o)`): `yourNumber` — the sent order's own number in the reader's
   * words ("Your order 7"), drawn in the head and in "Your order 7 is with the factory."; absent or null: "Your order" as before. */
  readonly sent: { readonly subject: string; readonly lines: number; readonly pieces: string; readonly pieceCount?: number; readonly files?: number; /** The files that did not arrive, by name. */ readonly notArrived?: readonly string[]; readonly wanted: string | null; readonly openHref: string | null; readonly yourNumber?: string | null } | null
  /** A draft no longer a draft, or gone: its words and where it leads. */
  readonly end: { readonly title: string; readonly body: string; readonly openHref: string | null } | null
}

export interface DraftWindowActions {
  /** Save and close: Cancel, Esc, the backdrop, the X (every field saves as it is left; nothing is deleted). */
  readonly onClose: () => void
  readonly onSend?: () => void
  /** "Take today's prices": the prices on the lines were no longer today's. */
  readonly onTakePrices?: () => void
  readonly onHeader?: (field: HeaderField, value: string) => void
  readonly onHeaderLeave?: (field: HeaderField) => void
  readonly onAddAddress?: () => void
  /** owr-s2-7 step 1: "For your customer" picked (the host links the draft to the brand's customer; it makes the draft first). */
  readonly onForCustomer?: (customerId: string) => void
  readonly onPicture?: () => void
  readonly onOpenDraft?: (id: string) => void
  readonly onDeleteDraft?: (id: string) => void
  /** The draft goes at once; its message has the Undo. */
  readonly onDelete?: () => void
  readonly onFiles?: (part: DraftFilePart, files: File[]) => void
  readonly onRemoveFile?: (file: DraftFile) => void
  readonly onLogo?: (file: DraftFile, on: boolean) => void
  /** owr-s2-11 (walk 108): "Use <name> as the picture of the order" on a file of the mail (saved at once). */
  readonly onUsePicture?: (file: DraftFile) => void
  readonly lines?: DraftLinesActions
  /** The grid leaves the screen ("Make it small"): its typed cells get their answers first; false: the person stays. */
  readonly onLeaveLines?: () => Promise<boolean>
  /** Session 2 PR 2: the lines on THE grid (lib/lines-grid) — its write door and the draft. */
  readonly grid: DraftGridHost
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
 * ("Made-up: team jackets…" landed as "aeu:18ih…"; the caret jumped to the end of a word edited in the middle). Session 2 PR 2: and except
 * the lines: the grid keeps its own rows still, and with the held ones a row typed just now went blank until Enter or Tab was let go.
 */
export function drawnWindowModel(held: DraftWindowModel, given: DraftWindowModel): DraftWindowModel {
  return held === given ? given : { ...held, header: given.header, headerErrors: given.headerErrors, lines: given.lines }
}

function DraftWindowFrame({ model: given, actions, slots }: { model: DraftWindowModel; actions: DraftWindowActions; slots?: DraftWindowSlots }) {
  const { t } = useDraftWords()
  const model = drawnWindowModel(useHeldModel(given, given.open), given)
  const narrow = useNarrow()
  const sent = model.phase === 'sent'
  const editing = model.phase === 'draft'
  // owb-po-lm2d (prototype `composeWin`, mode 'min'): "Make it small" folds the window into a bar at the bottom right (title + saved line);
  // its title or ⤢ opens it again, × saves and closes. Every field saved as it was left, so nothing waits while it is small.
  const [small, setSmall] = useState(false)
  useEffect(() => {
    if (!given.open || given.phase !== 'draft') setSmall(false)
  }, [given.open, given.phase])
  const openHref = sent ? model.sent?.openHref : model.end?.openHref
  const act = editing
      ? { words: model.asks?.act ?? t('window.send'), icon: <Send size={14} aria-hidden />, onAct: leaveFieldThen(() => actions.onSend?.()), held: model.sendHeld, busy: model.busy }
      : openHref
        ? { words: t('window.openOrder'), icon: <ChevronRight size={14} aria-hidden />, onAct: () => actions.onOpenOrder?.() }
        : null
  // Still open: a row of it takes you to its field — a line's cell in the grid, the Subject or the date on top.
  const goTo = ({ id, rowId, field }: StillOpenEntry) => {
    if (rowId && gridDoor) return window.requestAnimationFrame(() => gridDoor.goTo(rowId, field ?? null))
    if (id === 'address' || id === 'lines') {
      const own = document.getElementById(id === 'address' ? 'od-deliver' : 'od-products')
      own?.scrollIntoView({ block: 'center', behavior: scrollWay() })
      return void window.requestAnimationFrame(() => own?.focus({ preventScroll: true }))
    }
    if (narrow && !document.getElementById('od-date')) document.querySelector<HTMLElement>('.fw-odw-topdoor')?.click()
    window.requestAnimationFrame(() => goToTop(id))
  }
  const goToTop = (id: string) => {
    const place = document.getElementById(id === 'subject' ? 'od-subject' : 'od-date')
    const target = place instanceof HTMLInputElement ? place : place?.querySelector<HTMLElement>('.nds-datefield button, .nds-datefield input')
    place?.scrollIntoView({ block: 'center', behavior: scrollWay() })
    window.requestAnimationFrame(() => target?.focus({ preventScroll: true }))
  }
  const stillOpen = <StillOpen entries={model.side.stillOpen} openCount={model.side.openCount} subjectNeeded={!model.header.subject.trim() && !model.header.note.trim() && !model.subjectFrom} onGo={goTo} />
  // What holds Send is said here, never only by a pale button: the value's own words, and the way to it; else why nothing goes now (offline).
  const holds = model.hold || model.sendHeld ? <FootLine hold={model.hold ?? null} sendHeld={model.sendHeld} onShow={goTo} onTakePrices={actions.onTakePrices} writeHeld={model.writeHeld} /> : null
  const askDelete = (
    <Button size="sm" variant="quiet" heldReason={model.deleteHeld} onClick={() => actions.onDelete?.()}>
      {t('window.deleteDraft')}
    </Button>
  )
  const more = sent ? (
    // owr-s2-12 (walk 105; prototype composeSent foot): Close · + Write another order · › Open the order, all at the right.
    <Button size="sm" className="fw-odw-another" onClick={() => actions.onNewOrder?.()}>
      <Plus size={14} aria-hidden /> {t('window.another')}
    </Button>
  ) : editing ? (
    <>
      {stillOpen}
      {holds ?? <span className="fw-od-quiet fw-odw-only">{model.side.lines > 0 ? (model.asks?.who ?? t('window.readyToSend')) : t('window.only')}</span>}
    </>
  ) : null
  // The grid's own doors: a phone's foot draws "Add lines" beside Send; Still open takes you to a line's cell.
  const [gridDoor, setGridDoor] = useState<DraftGridDoor | null>(null)
  const hostDoor = actions.grid.onDoor
  const onGridDoor = useCallback(
    (door: DraftGridDoor | null) => {
      setGridDoor(door)
      hostDoor?.(door)
    },
    [hostDoor],
  )
  const makeSmall = () => void (actions.onLeaveLines?.() ?? Promise.resolve(true)).then((go) => (go ? setSmall(true) : undefined))
  // owb-po-lm2e (prototype `composeWin` head): "Drafts n" sits in the head; it opens the list at the body's top.
  const [draftsShown, setDraftsShown] = useState(false)
  const drafts = model.drafts && model.drafts.length > 0 ? model.drafts : null
  const headLine = (
    <span className="fw-odw-headline">
      {model.saveFailed ? <span role="alert">{model.saveFailed}</span> : <span className="fw-odw-types">{t('save.notYet')}</span>}
      {model.savedDone && !model.saveFailed ? (
        <span className="fw-odw-savedtag">
          <Tag tone="success">{t('window.savedTag')}</Tag>
        </span>
      ) : null}
      {drafts ? (
        <Button size="sm" variant="quiet" className="fw-odw-draftsbtn" aria-expanded={draftsShown} aria-controls={draftsShown ? 'odw-drafts' : undefined} title={t('window.draftsTip')} onClick={() => setDraftsShown(!draftsShown)}>
          {t('window.drafts', { n: drafts.length })}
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
        onClose={actions.onClose}
        title={sent ? t('window.sentTitle') : editing ? t('window.newOrder') : model.title}
        subtitle={editing ? headLine : sent ? (model.sent?.yourNumber ?? t('window.yourOrder')) : undefined}
        icon={sent ? Check : editing ? null : Mail}
        tone="emerald"
        {...(editing
          ? {
              headChip: (
                <Button size="sm" variant="quiet" className="fw-odw-small" onClick={makeSmall}>
                  {t('window.makeSmall')}
                </Button>
              ),
            }
          : {})}
        {...(editing ? { leave: t('window.saveClose'), ...(model.side.draft ? { before: askDelete } : {}) } : sent ? { leave: t('window.close') } : {})}
        beside={
          editing && !narrow && gridDoor?.addLines ? (
            <Button size="sm" variant="secondary" className="fw-odw-addlines" onClick={gridDoor.addLines}>
              <Plus size={14} aria-hidden /> {t('window.addLines')}
            </Button>
          ) : undefined
        }
        act={act}
        more={more}
        size={sent ? 'lg' : 'full'}
        closeHeld={model.busy ? t('window.busy') : null}
      >
        <DraftWindowBody model={model} actions={actions} slots={slots} draftsShown={draftsShown} onGridDoor={onGridDoor} phoneEnd={
            <>
              {holds}
              {stillOpen}
              {model.side.draft ? askDelete : null}
            </>
          } />
      </WindowShell>
      {model.open && small ? (
        <div className="fw-odw-bar" role="dialog" aria-label={t('window.smallLabel')}>
          <button type="button" className="fw-odw-bartitle" aria-label={t('window.openSmall')} onClick={() => setSmall(false)}>
            <span className="fw-odw-bartile" aria-hidden>
              <Mail size={16} />
            </span>
            <span className="fw-odw-bartext">
              <strong>{model.title}</strong>
              <SavedLine words={model.saved} done={model.savedDone === true} />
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
export function DraftWindowBody({ model, actions, slots, draftsShown = false, onGridDoor, phoneEnd = null }: { model: DraftWindowModel; actions: DraftWindowActions; slots?: DraftWindowSlots; /** owb-po-lm2e: the head's "Drafts n" opened the list. */ draftsShown?: boolean; /** The grid's own doors, for the window's foot. */ onGridDoor?: DraftGridHost['onDoor']; /** A phone: "Delete draft" at the body's end (its foot holds Add lines and Send only). */ phoneEnd?: ReactNode }) {
  const { t } = useDraftWords()
  // owr-s2-17 (look S2-5; P/portal.js composeWin + v2.css:832 `.cmp.drop`): a file dropped anywhere on the window joins the order's files
  // (no drop box): the window shows a dashed edge while a file is over it.
  const [dragging, setDragging] = useState(false)
  const narrow = useNarrow()
  const [topOpen, setTopOpen] = useState<boolean | null>(null)
  // A field on top that holds the order is never folded away.
  const topShown = (topOpen ?? model.startsWithWords ?? false) || model.asksSubject === true || Object.values(model.headerErrors).some(Boolean)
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
    attach(list, actions.onFiles)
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
  const top = (
    <>
      <OrderTop
        model={{
          header: model.header,
          subjectFrom: model.subjectFrom ?? null,
          headerErrors: model.headerErrors,
          today: model.today,
          writeHeld: model.writeHeld,
          shipTo: model.shipTo,
          shipToHidden: model.shipToHidden === true,
          to: model.to ?? null,
          forCustomer: model.forCustomer ?? null,
          letter: { ...model.files, files: [...model.files.files, ...model.files.sheets] },
        }}
        actions={{
          onHeader: actions.onHeader,
          onHeaderLeave: actions.onHeaderLeave,
          onAddAddress: model.writeHeld === null ? actions.onAddAddress : undefined,
          onForCustomer: actions.onForCustomer,
          onFiles: actions.onFiles,
          onRemoveFile: actions.onRemoveFile,
          onLogo: actions.onLogo,
          onUsePicture: actions.onUsePicture,
        }}
        picture={model.files.open || pictureDrawn(model) ? <PictureTile model={model} onPicture={actions.onPicture} /> : null /* no file can come and none is there: nothing to press */}
      />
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
    </>
  )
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
      {narrow ? null : top}
      <section className="fw-odw-lines" id="od-products" tabIndex={-1} aria-label={t('window.lines')}>
        <DraftLinesGrid model={model.lines} {...(actions.lines ? { actions: actions.lines } : {})} grid={{ ...actions.grid, moreKeys: [{ keys: ['⌘', '↵'], does: t('window.send') }], ...(onGridDoor ? { onDoor: onGridDoor, addLinesInFoot: true } : {}) }} />
      </section>
      {narrow ? (
        // A phone: the products first; the day, a reference, a message wait under one door.
        <>
          <Button size="sm" variant="secondary" className="fw-odw-topdoor" aria-expanded={topShown} onClick={() => setTopOpen(!topShown)}>
            {t(topShown ? 'window.topLess' : 'window.topMore')}
          </Button>
          {topShown ? top : null}
        </>
      ) : null}
      {slots?.panels ? <div className="fw-odw-panels">{slots.panels}</div> : null}
      {phoneEnd ? (
        <div className="fw-odw-phoneend">
          {phoneEnd}
        </div>
      ) : null}
    </div>
  )
}

const pictureDrawn = (model: DraftWindowModel): boolean => !!model.pictureRecord && (model.picture?.chosen === true || model.side.lines > 0)

/** The order's picture (64 px): a press changes it; "Order picture" until the order has one (a file, or the design of its first line). */
function PictureTile({ model, onPicture }: { model: DraftWindowModel; onPicture?: () => void }) {
  const { t } = useDraftWords()
  const drawn = pictureDrawn(model)
  return (
    <Button className="fw-ot-pictile" variant="quiet" aria-label={t('window.picture')} title={t('window.picture')} heldReason={model.picture ? model.picture.held : t('window.pictureLater')} onClick={() => onPicture?.()}>
      {drawn ? (
        <OrderPic picture={model.pictureRecord ?? null} words={model.title} />
      ) : (
        <>
          <ImageIcon size={16} aria-hidden />
          <span>{t('top.picture')}</span>
        </>
      )}
    </Button>
  )
}

/** "Drafts n": open one, or delete it with a question first (it was not sent: the factory does not work on it). */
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
      {sent.notArrived && sent.notArrived.length > 0 ? <Banner tone="warning" title={t('window.notArrived', { count: sent.notArrived.length, names: sent.notArrived.join(', ') })} /> : null}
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
