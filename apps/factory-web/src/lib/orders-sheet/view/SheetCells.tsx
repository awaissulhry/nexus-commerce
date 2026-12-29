'use client'

import { StoreImage } from '../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, BarChart3, Camera, Check, ChevronDown, ChevronRight, FileText, Hourglass, Mail, MailOpen, Paperclip, Plus, Send, Shirt, Trash2, TriangleAlert, X } from 'lucide-react'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { DetailPopover, type MenuItemDef } from '@nexus/ui/components'
import type { LifeNote, OrderLife } from '@nexus/factory-domain/sales/order-life'
import { actionsColumn, type ColDef, type ICellRendererParams, type RowVerb, type RowVerbs } from '@nexus/ui/grid'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { formatDate, formatNumber } from '../../i18n/format'
import { StateChip } from '../../order-cells/view/StateChip'
import { HandStepChip } from '../../order-cells/view/HandStepChip' // N16 (Session 3): a step set by hand
import { useCellWords } from '../../order-cells/words'
import { useT } from '../../i18n/provider'
import { departmentToneClass, type Department } from '../../department/model'
import './office-cards.css'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import { DeptChip } from '../../department/view/DeptChip'
import { useSheetPictures } from '../pictures'
import { DeptDots } from './DeptDots'
import { PairPicture } from './PairPicture' // owr-s2-40 (D3 a): the front + back pair
import { sheetIconOf } from '../icons'
import type { OrdersSheetLine, OrdersSheetOrder, SheetChip, SheetColumnId, SheetKind, SheetOwnValue } from '../model'
import { addLineOf, askOf, detailsOf, factsOrderOf, hasTwoButtons, mainActOf, markOfferedOf, orderOwnOf, productsOf, ownWordsOf, pieceShowsWhere, sideActOf, SHEET_NS, stepOfferedOf, targetOf, workNowOf, type SheetRow } from '../rows'
import { lineTargetOf, sizeFilesOf } from '../rows' // owr-s5-f1011 (rows 39, 41): a line's own doors
import { ACCEPT } from '../../order-draft/view/files' // owr-s5-f1011 (row 39): what a size file may be (the draft page's own list)
import { ProductCell, ProductsSummaryCell } from '../../product-cell/view/ProductCell' // session 2 PR 2 (N13): the ONE product cell
import { productFaceOf } from '../../product-cell/model'
import { lateKeyOf, lateOfOrder } from '../../production/late'

/** What every cell of the sheet reads (AG's grid context, set again when it changes). */
export interface SheetContext {
  readonly kind: SheetKind
  readonly withNew: boolean
  readonly shut: ReadonlySet<string>
  readonly totals: { readonly orders: number; readonly lines: number; readonly pieces: number; readonly selected: boolean }
  readonly t: Translate
  readonly locale: Locale
  readonly department: (no: number) => Department | null
  readonly onToggle: (orderKey: string) => void
  readonly onOpen: (target: string) => void
  readonly onNewOrder: (column: SheetColumnId) => void
  /** owr-s5-f1011 (row 39): a size file picked with a line's paperclip; absent: no paperclip. */
  readonly onSizeFile?: (lineKey: string, file: File) => void
}

type CellParams = ICellRendererParams<SheetRow, unknown, SheetContext> & { readonly column?: { getColId(): string } }

/** A day (`YYYY-MM-DD`) in the person's words; noon UTC, so no time zone moves it to another day. */
export const dayWords = (day: string, locale: Locale): string => formatDate(`${day}T12:00:00Z`, { locale })

// ---- the pinned first column ------------------------------------------------------------------------------------------------

export const IdentityCell = memo(function IdentityCell(params: CellParams) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t } = ctx
  // owr-s2-3 (P5; prototype sheet.js tfoot): the identity says "Totals"; "Totals of n orders" stands in the Subject column (ValueCell).
  if (row.kind === 'T') {
    return (
      <span className="fw-osh-id fw-osh-id-total">
        <BarChart3 size={14} aria-hidden />
        <span>{t('part.totals.head')}</span>
      </span>
    )
  }
  if (row.kind === 'N') {
    return (
      <button type="button" className="fw-osh-id fw-osh-id-new" onClick={() => ctx.onNewOrder(ctx.kind === 'office' ? 'customer' : 'what')} title={t('part.newRow.tip')}>
        <span className="fw-osh-badge is-new" aria-hidden>
          <Plus size={12} />
        </span>
        <span className="fw-osh-strong">{t('part.newRow.words')}</span>
        <span className="fw-osh-muted fw-osh-ell">{t('part.newRow.hint')}</span>
      </button>
    )
  }
  const order = row.order
  if (!order) return null
  if (row.kind === 'C') {
    const line = row.line
    return (
      <span className="fw-osh-id fw-osh-id-line">
        <span className="fw-osh-badge is-line" aria-hidden>
          C
        </span>
        {/* owr-s2-15 (look round 2, S2-4; prototype sheet.js:128): C · the piece's picture · "Piece n of m" — every piece row has its
            picture place (no picture yet: the calm mark), and no product code (the code is the Subject · product cell's) */}
        {/* owr-s2-40 (D3 a; prototype sheet.js:128 the piece's page: its front + back): the line's pair; none: its one picture as before */}
        <MockupDoor line={line} words={t('part.line.openMockup')} onOpen={ctx.onOpen}>
          <PairPicture
            pair={line?.pair}
            words={{ both: t('part.pair.line', { seq: row.index + 1 }), front: t('part.pair.lineFront', { seq: row.index + 1 }) }}
            fallback={<LinePicture url={line?.picture?.url ?? null} alt={t('part.line.picture', { seq: row.index + 1 })} none={t('part.line.noPicture', { seq: row.index + 1 })} />}
          />
        </MockupDoor>
        <span className="fw-osh-muted">{t('part.line.of', { seq: row.index + 1, count: order.lines.length })}</span>
      </span>
    )
  }
  const shut = ctx.shut.has(order.key)
  const number = order.number ?? t('part.noNumber')
  const addLine = addLineOf(order, ctx.kind)
  return (
    <span className={hasTwoButtons(order, ctx.kind) ? 'fw-osh-id is-two' : 'fw-osh-id'}>
      {/* owb-of-lm26: a row with no pieces has nothing to show or hide — no chevron; its place stays, so every P lines up */}
      {order.lines.length > 0 ? (
        <button type="button" className="fw-osh-chev" onClick={() => ctx.onToggle(order.key)} aria-expanded={!shut} aria-label={shut ? t('part.lines.show', { number }) : t('part.lines.hide', { number })}>
          {shut ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </button>
      ) : (
        <span className="fw-osh-chev-gap" aria-hidden />
      )}
      <span className="fw-osh-badge" aria-hidden>
        P
      </span>
      <OrderPictureButton order={order} number={number} onOpen={() => ctx.onOpen(targetOf('picture', order.key))} t={t} />
      <button type="button" className="fw-osh-door fw-osh-number" onClick={() => ctx.onOpen(targetOf('open', order.key))} title={t('part.open', { number })}>
        <UnreadDot order={order} t={t} />
        {number}
      </button>
      <span className="fw-osh-grow" />
      {/* owb-of-lm24: the door's departments as the small dot strip (prototype sheetIdentity); owb-of-wf2: both doors pass them */}
      {order.departments && <DeptDots steps={order.departments} department={ctx.department} />}
      {/* owb-of-wf2 (W5): "+" where the order may take a piece; owb-of-wf3: the office's Sent order too (the design's canEditOrder) */}
      {addLine === 'go' && (
        <Button size="sm" variant="quiet" aria-label={t('part.addLine', { number })} title={t('part.addLine', { number })} onClick={() => ctx.onOpen(targetOf('addLine', order.key))}>
          <Plus size={14} aria-hidden />
        </Button>
      )}
      {/* prototype sheet.js:127: the bin on a draft, both doors ("Delete this draft (it was never sent)"); the door asks first */}
      {order.life === 'DRAFT' && order.may.deleteDraft && (
        <Button size="sm" variant="quiet" aria-label={t('part.deleteDraft', { number })} title={t('part.deleteDraft', { number })} onClick={() => ctx.onOpen(targetOf('deleteDraft', order.key))}>
          <Trash2 size={14} aria-hidden />
        </Button>
      )}
    </span>
  )
})

/** N15 (Session 3 PR 2; pictures 10, 12, 13): the dot before the number of a row with something new — said in words to a screen reader. */
export function UnreadDot({ order, t }: { order: Pick<OrdersSheetOrder, 'unread'>; t: Translate }) {
  return order.unread ? (
    <span className="fw-osh-undot">
      <span className="nds-vh">{t('part.unread')}</span>
    </span>
  ) : null
}

/** N32 (Session 3 PR 2): a List row's quiet line — the subject, then the first words of the message. */
export function SubjectLine({ order, t, className }: { order: Pick<OrdersSheetOrder, 'subject' | 'snippet'>; t: Translate; className: string }) {
  return (
    <span className={`${className} fw-osh-ell`} title={order.snippet ?? undefined}>
      <span className="fw-osh-subject">{order.subject ?? t('part.noSubject')}</span>
      {order.snippet ? ` · ${order.snippet}` : null}
    </span>
  )
}

/**
 * N14 (Session 3 PR 2): the Sheet's "N for you" on a List row (the List has no "Waits · news" column). Next round 2026-12-18 (B1, Q3 = A):
 * or, when nothing waits for the reader, the quiet "N wait on …" — the order's ONE number, as its page says it.
 */
export function ForYouChip({ order, onOpen }: { order: Pick<OrdersSheetOrder, 'chips'>; onOpen: (target: string) => void }) {
  const chip = order.chips.find((entry) => entry.mark === 'you' || entry.mark === 'waits')
  return chip ? <ChipButton chip={chip} onOpen={onOpen} /> : null
}

/**
 * The order's picture: the button to choose another (§ 5zj A); a small camera shows while the mouse is on the row. owb-of-lm26: a row
 * that may not change its picture (`may.picture === false`) shows the picture only — no button, no camera, no "choose another".
 * owr-s2-3 (walk 113, prototype oplus.js coverBtn): the picture is ONE button whose name says what it does ("The picture of the order:
 * change it") — also with no picture yet — and its camera (the primary colour, round) shows under the mouse; on a phone card it
 * always shows, top right. The picture itself is drawn, never a second button (no "open it large" that opens the change window).
 */
export function OrderPictureButton({ order, number, onOpen, t, size = 'cell' }: { order: OrdersSheetOrder; number: string; onOpen: () => void; t: Translate; size?: 'cell' | 'phone' }) {
  const pictures = useSheetPictures()
  const mayChoose = order.may.picture !== false
  const record = <RecordPicture source={pictures.sourceOf(order.record)} recordId={order.record.id} number={number} size={size} read={pictures.read} />
  // owr-s2-40 (D3 a; prototype ui.js:19 orderPage): the first line's front + back with "+n" (its other lines), while the order has no
  // picture of its own chosen (the door's read sends no pair then); none: the order's one picture as before.
  const others = Math.max(0, order.lines.length - 1)
  const picture = (
    <PairPicture
      pair={order.pair}
      words={{ both: t('part.pair.order', { number }), front: t('part.pair.orderFront', { number }) }}
      more={others > 0 ? { count: others, words: t('part.pair.more', { count: others }) } : null}
      fallback={record}
    />
  )
  if (!mayChoose) return <span className="fw-osh-pic">{picture}</span>
  return (
    <button type="button" className={size === 'phone' ? 'fw-osh-pic fw-osh-picbtn is-big' : 'fw-osh-pic fw-osh-picbtn'} onClick={onOpen} aria-label={t('part.picture.choose', { number })} title={t('part.picture.tip')}>
      {picture}
      <span className="fw-osh-cam" aria-hidden>
        <Camera size={size === 'phone' ? 14 : 10} />
      </span>
    </button>
  )
}

/**
 * owr-s5-f1011 (plan-S2 F10 row 41; prototype sheet.js:128 — the piece's picture is a button, "Open the mockup"): a line whose door says
 * `mockup` draws its picture as that door (`mockup:<lineKey>`; the door opens the line's design page, or the order's page); else the
 * picture alone, as before.
 */
function MockupDoor({ line, words, onOpen, children }: { line: OrdersSheetLine | null | undefined; words: string; onOpen: (target: string) => void; children: ReactNode }) {
  if (!line?.mockup) return <>{children}</>
  return (
    <button type="button" className="fw-osh-mockbtn" onClick={() => onOpen(lineTargetOf('mockup', line.key))} aria-label={words} title={words}>
      {children}
    </button>
  )
}

/**
 * owr-s5-f1011 (plan-S2 F10 row 39; prototype sheet.js:99-101): a line's size file — with one, a chip with its name that opens it
 * (`sizeFile:<lineKey>`) and, for a reader who may (`attachSize`), × "Take the file out" (`removeSize:<lineKey>`); without one, for that
 * reader, a paperclip "Attach a size file (Excel or PDF) instead of typing" after the sizes (the draft page's own file types). A door
 * that gives none of these draws the cell as before.
 */
function SizeFileParts({ line, t, onOpen, onSizeFile }: { line: OrdersSheetLine; t: Translate; onOpen: (target: string) => void; onSizeFile: ((lineKey: string, file: File) => void) | undefined }) {
  const input = useRef<HTMLInputElement>(null)
  const files = sizeFilesOf(line)
  if (files.length > 0) {
    // Of several, each says whose it is (its file's name stands in its words); they are taken out where the people are.
    const several = files.length > 1
    return (
      <span className="fw-osh-sizefile">
        {files.map((file) => {
          const words = t('part.sizeFileOpen', { name: file.of ? `${file.name} (${file.of})` : file.name })
          return (
            <Pill key={file.id} tone="neutral" icon={<FileText size={11} aria-hidden />} title={words} aria-label={words} onClick={() => onOpen(lineTargetOf('sizeFile', line.key, file.id))}>
              {several && file.of ? file.of : file.name}
            </Pill>
          )
        })}
        {line.attachSize && !several && line.sizeFile && (
          <Button size="sm" variant="quiet" aria-label={t('part.sizeFileRemove')} title={t('part.sizeFileRemove')} onClick={() => onOpen(lineTargetOf('removeSize', line.key))}>
            <X size={14} aria-hidden />
          </Button>
        )}
      </span>
    )
  }
  if (!line.attachSize || !onSizeFile) return null
  return (
    <>
      <Button size="sm" variant="quiet" aria-label={t('part.sizeFileAttach')} title={t('part.sizeFileAttach')} onClick={() => input.current?.click()}>
        <Paperclip size={14} aria-hidden />
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={ACCEPT.SHEET}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onSizeFile(line.key, file)
        }}
      />
    </>
  )
}

/**
 * owb-of-lm24 (S1's ask; prototype sheet.js sheetIdentity, the C row's 30 px picture) — a line's small picture after its C. The address
 * is the door's (already one the browser opens). owr-s2-15 (look round 2: the prototype draws a picture on every piece row): no address
 * (the office read sends none yet: shared-ask to the S2 server) or a file that does not answer draws the calm "no picture" mark in the
 * same 30 px place, never a broken image.
 */
function LinePicture({ url, alt, none }: { url: string | null; alt: string; none: string }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [url])
  if (!url || broken) {
    return (
      <span className="fw-osh-linepic is-none" role="img" aria-label={none} title={none}>
        <Shirt size={14} aria-hidden />
      </span>
    )
  }
  return (
    <span className="fw-osh-linepic">
      <StoreImage src={url} alt={alt} loading="lazy" onError={() => setBroken(true)} />
    </span>
  )
}

// ---- the value cells --------------------------------------------------------------------------------------------------------

/**
 * owr-s2-3 (step 4) → owr-s2-15 (look round 2, S2-2 / S2-4; prototype ui.js lifeChip0, both doors): "Where it is" — an order in production
 * shows the department its work is in now ("3 Patch & print", the department's tone), every other order its life word. ONE chip for the
 * P row, its piece rows and the phone card, in both doors.
 */
export const noteOf = (order: Pick<OrdersSheetOrder, 'life' | 'beingPacked' | 'partly' | 'refused'>): LifeNote | null =>
  order.life === 'WITHDRAWN' && order.refused ? { kind: 'REFUSED' } : order.life === 'READY_TO_SHIP' && order.beingPacked ? { kind: 'BEING_PACKED' } : order.life === 'SHIPPED' && order.partly ? { kind: 'PARTLY_SHIPPED', shipped: order.partly.shipped, total: order.partly.of } : null

export function WhereChip({ order, department, size }: { order: OrdersSheetOrder; department: (no: number) => Department | null; size?: 'md' }) {
  // N16 (Session 3; picture 10): a step set by hand — ONE chip, a hand and the step; never the department now (a fact) nor a second chip.
  if (order.byHand) return <HandWhereChip life={order.life} factsLife={order.byHand.factsLife} {...(size ? { size } : {})} />
  const now = workNowOf(order)
  const dept = now !== null ? department(now) : null
  // owr-s2-26 (look round 3, M-114): the phone card's chip is the design's full chip (`size="md"`: its 13 px mark; the card sizes it)
  return dept ? <DeptChip dept={dept} /> : <StateChip life={order.life} stage={order.stageWord ?? null} note={noteOf(order)} {...(size ? { size } : {})} />
}

/** N16: the hand chip in the sheet's words — the step shown, its tip with the facts' own ("Set by hand. The facts say: Ready to ship."). */
function HandWhereChip({ life, factsLife, size }: { life: OrderLife; factsLife: OrderLife; size?: 'md' }) {
  const t = useT(SHEET_NS)
  const words = useCellWords()
  return <HandStepChip words={words.life(`life.${life}`)} byHand={t('part.byHand')} tip={t('part.byHandHint', { facts: words.life(`life.${factsLife}`) })} {...(size ? { size } : {})} />
}

/**
 * owr-s5-f1011 (plan-S2 F11 row 40; prototype sheet.js:105 `stageChip(st, {short:true})` + `problemFlag(1)`, door `order|<id>|production`):
 * a piece row's own place — its department's chip (none: "Ready to ship"), the red "Problem" flag, a door to the order's Production
 * (`production:<orderKey>`; that page keeps its own wall). null: "—".
 */
function LinePlaceCell({ place, order, ctx }: { place: NonNullable<OrdersSheetLine['place']> | null; order: OrdersSheetOrder; ctx: SheetContext }) {
  const { t } = ctx
  if (!place) return <span className="fw-osh-muted">—</span>
  const dept = place.departmentNo !== null ? ctx.department(place.departmentNo) : null
  return (
    <button type="button" className={`fw-osh-door ${place.problem ? 'fw-osh-promised' : 'fw-osh-cellrow'}`} onClick={() => ctx.onOpen(targetOf('production', order.key))} aria-label={t('part.openProduction', { number: order.number ?? t('part.noNumber') })}>
      {dept ? <DeptChip dept={dept} /> : <StateChip life="READY_TO_SHIP" />}
      {place.problem && (
        <Pill tone="danger" icon={<TriangleAlert size={11} aria-hidden />}>
          {t('part.problem')}
        </Pill>
      )}
    </button>
  )
}

/** owr-s2-3 (P14; prototype sheet.js `askc`): the asked value beside the official one — "⌛ new value"; its tip says it waits for a yes. */
function AskMark({ to, t }: { to: string; t: Translate }) {
  return (
    <span className="fw-osh-ask" title={t('part.ask.tip', { to })} aria-label={t('part.ask.asked', { to })}>
      <Hourglass size={12} aria-hidden />
      <span aria-hidden>{to}</span>
    </span>
  )
}

export function ChipButton({ chip, onOpen }: { chip: SheetChip; onOpen: (target: string) => void }) {
  const Icon = sheetIconOf(chip.icon)
  const icon = Icon ? <Icon size={11} aria-hidden /> : undefined
  // owr-s2-3 (P15): a chip in a group tone (violet "Remake of …", pink "Designer helps"), the office cards' flag look.
  if (chip.hue) {
    const hue = chip.hue
    const words = (
      <>
        {icon}
        {chip.words}
      </>
    )
    if (!chip.door) {
      return (
        <span className={`fw-oc-flag ${departmentToneClass(hue)}`} title={chip.hint ?? chip.words}>
          {words}
        </span>
      )
    }
    const target = chip.door.target
    return (
      <button type="button" className={`fw-oc-flag fw-osh-flagbtn ${departmentToneClass(hue)}`} title={chip.hint ?? chip.words} aria-label={chip.hint ?? chip.words} onClick={() => onOpen(target)}>
        {words}
      </button>
    )
  }
  if (!chip.door) {
    return (
      <Pill tone={chip.tone} icon={icon} title={chip.hint ?? chip.words}>
        {chip.words}
      </Pill>
    )
  }
  const target = chip.door.target
  return (
    <Pill tone={chip.tone} icon={icon} {...(chip.mark === 'you' ? { className: 'fw-osh-foryou' } : {}) /* N14: the amber "N for you" */} title={chip.hint ?? chip.words} aria-label={chip.hint ?? chip.words} onClick={() => onOpen(target)}>
      {chip.words}
    </Pill>
  )
}

/** The chips of an order: the first three, then "+ n" with the rest in its tip. */
export function ChipRow({ chips, onOpen, t, max = 3 }: { chips: readonly SheetChip[]; onOpen: (target: string) => void; t: Translate; max?: number }) {
  if (chips.length === 0) return <span className="fw-osh-muted">—</span>
  const shown = chips.slice(0, max)
  const rest = chips.slice(max)
  return (
    <span className="fw-osh-chips">
      {shown.map((chip, index) => (
        <ChipButton key={`${chip.words}:${index}`} chip={chip} onOpen={onOpen} />
      ))}
      {rest.length > 0 && <MoreChips chips={rest} onOpen={onOpen} t={t} />}
    </span>
  )
}

/** "+ n": a press shows the other chips whole, each with its own door (their words are its name; the pointer opens it too). */
function MoreChips({ chips, onOpen, t }: { chips: readonly SheetChip[]; onOpen: (target: string) => void; t: Translate }) {
  const words = chips.map((chip) => chip.words).join(' · ')
  return (
    <DetailPopover trigger={t('part.more', { count: chips.length })} triggerLabel={`${t('part.more', { count: chips.length })}: ${words}`} triggerClassName="fw-osh-more" label={words}>
      {({ close }) => (
        <span className="fw-osh-chips is-list">
          {chips.map((chip, index) => (
            <ChipButton
              key={`${chip.words}:${index}`}
              chip={chip}
              onOpen={(target) => {
                close()
                onOpen(target)
              }}
            />
          ))}
        </span>
      )}
    </DetailPopover>
  )
}

export function DetailChips({ own, t }: { own: readonly SheetOwnValue[]; t: Translate }) {
  const yesNo = { yes: t('part.yes'), no: t('part.no') }
  const { shown, more } = detailsOf(own)
  if (shown.length === 0) return <span className="fw-osh-muted">—</span>
  const words = (value: SheetOwnValue) => `${value.name}: ${ownWordsOf(value, yesNo) ?? ''}`
  return (
    <span className="fw-osh-chips">
      {shown.map((value) => (
        <Tag key={`${value.columnId}:${String(value.value)}`} truncate title={words(value)}>
          {words(value)}
        </Tag>
      ))}
      {more.length > 0 && (
        <Tag title={more.map(words).join(' · ')}>{t('part.more', { count: more.length })}</Tag>
      )}
    </span>
  )
}

/**
 * N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design system's
 * actionsColumn — last, pinned right, as wide as its widest row's buttons (was a data column of 124 px, not pinned, that cut "✈ Send… ✕").
 * An order's P row offers the verbs its cell drew (owr-s2-15, prototype sheet.js:91-92): the main one — "✓ Confirm" (an office draft) /
 * "✈ Send…" (the customer's draft), blue; else "Open ›" — then the customer's "x" (Withdraw / Ask to cancel), named by its words. A piece,
 * the New order row and the totals: none. After them the ⋯ (N15: Mark as not read / as read; N16: Move to a step…, where it is offered). `kind` and `t` rebuild the sheet's columns anyway; `onOpen` is the sheet's steady door.
 */
export function actColumnOf(kind: SheetKind, t: Translate, onOpen: (target: string) => void): ColDef<SheetRow> {
  return actionsColumn<SheetRow>({
    primary: (row): RowVerbs<SheetRow> => {
      const order = row.kind === 'P' ? row.order : null
      if (!order) return []
      const main = mainActOf(order, kind)
      const side = sideActOf(order, kind)
      const first: RowVerb<SheetRow> = {
        id: main.act,
        label: (
          <>
            {main.act === 'send' ? <Send size={14} aria-hidden /> : main.act === 'confirm' ? <Check size={14} aria-hidden /> : null}
            {t(`part.act.${main.act}`)}
            {main.act === 'open' ? <ChevronRight size={14} aria-hidden /> : null}
          </>
        ),
        tone: main.primary ? 'primary' : 'default',
        onClick: () => onOpen(targetOf(main.act, order.key)),
      }
      if (!side) return [first]
      return [first, { id: side, label: <X size={14} aria-hidden />, ariaLabel: () => t(`part.act.${side}`), onClick: () => onOpen(targetOf(side, order.key)) }]
    },
    // N16 (owner round 2026-12-17, Session 3; picture 10): the row's ⋯ — "→ Move to a step…" for who may (the office's door says it per
    // order); a row with nothing in it draws no ⋯. N15 (PR 2, both doors): "Mark as not read" / "Mark as read" first (a draft nobody sent: none).
    items: (row): MenuItemDef[] => {
      const order = row.kind === 'P' ? row.order : null
      if (!order) return []
      const mark = markOfferedOf(order)
      return [
        ...(mark ? [{ id: 'mark', label: t(`part.mark.${mark}`), icon: mark === 'read' ? <MailOpen size={14} aria-hidden /> : <Mail size={14} aria-hidden />, onSelect: () => onOpen(targetOf('mark', order.key)) }] : []),
        ...(stepOfferedOf(order, kind) ? [{ id: 'step', label: t('part.act.step'), icon: <ArrowRight size={14} aria-hidden />, onSelect: () => onOpen(targetOf('step', order.key)) }] : []),
      ]
    },
    menuLabel: (row) => t('part.act.more', { number: row.order?.number ?? t('part.noNumber') }),
    prefsLabel: t('office.customise.act'),
  })
}

/** One cell of a data column (the column's id is the renderer's own param). */
export const ValueCell = memo(function ValueCell(params: CellParams & { readonly sheetColumn: SheetColumnId }) {
  const row = params.data
  const ctx = params.context
  const column = params.sheetColumn
  if (!row || !ctx) return null
  const { t, locale } = ctx
  if (row.kind === 'T') {
    // owr-s2-3 (P5; prototype sheet.js tfoot): "Totals of n orders" (of the selected ones when some are) under Subject; the pieces.
    if (column === 'what') return <span className="fw-osh-strong">{ctx.totals.selected ? t('part.totals.selected', { count: ctx.totals.orders }) : t('part.totals.all', { count: ctx.totals.orders })}</span>
    return column === 'pieces' ? <span className="fw-osh-strong">{formatNumber(ctx.totals.pieces, locale)}</span> : null
  }
  if (row.kind === 'N') {
    if (ctx.kind === 'office' && column === 'customer') {
      return (
        <button type="button" className="fw-osh-door fw-osh-placeholder" onClick={() => ctx.onNewOrder('customer')}>
          {t('part.newRow.customer')}
        </button>
      )
    }
    // owb-of-wf2 (W4): the office's N row says "Pick a customer…" only (prototype sheetCell); the customer types to start.
    if (column === 'what' && ctx.kind === 'portal') return <span className="fw-osh-placeholder">{t('part.newRow.type')}</span>
    return null
  }
  const order = row.order
  if (!order) return null
  // owb-of-wf5: no lock mark any more — a Sent order's cells are the office's to type (the design's canEditOrder); a cell that reads only
  // says why in its tip (OrdersSheet's tooltipValueGetter: heldWhyOf).
  const ask = askOf(row, column)
  const askMark = ask ? <AskMark to={ask.to} t={t} /> : null

  if (row.kind === 'P') {
    switch (column) {
      case 'what':
        // N32 (Session 3 PR 2; picture 10): the first words of the message, the grey second line under the subject (the two-line row's).
        return (
          <span className={order.snippet ? 'fw-osh-two' : 'fw-osh-cellrow'}>
            {order.subject ? <span className="fw-osh-strong fw-osh-ell" title={order.subject}>{order.subject}</span> : <span className="fw-osh-placeholder">{t('part.noSubject')}</span>}
            {order.snippet ? (
              <span className="fw-osh-snip fw-osh-ell" title={order.snippet}>
                {order.snippet}
              </span>
            ) : null}
          </span>
        )
      case 'customer':
        // The name, and its code under it: side by side they cut each other in a narrow column.
        return order.customer ? (
          <span className="fw-osh-two">
            <span className="fw-osh-ell" title={order.customer.name /* gh-s1-visual (V03-P22): a name cut to "Apex Mot…" reads whole on hover */}>
              {order.customer.name}
            </span>
            <span className="fw-osh-code fw-osh-ell" title={order.customer.code}>
              {order.customer.code}
            </span>
          </span>
        ) : (
          <span className="fw-osh-muted">—</span>
        )
      case 'wanted':
        return <span className="fw-osh-cellrow">{order.wantedFor ? dayWords(order.wantedFor, locale) : <span className="fw-osh-muted">—</span>}</span>
      case 'promised': {
        const late = lateOfOrder(order)
        return order.promised && order.life !== 'DRAFT' && order.life !== 'SENT' ? (
          // gh-s1-visual (glitch hunt 12-07, V03-P22 + V02-P21): a "12 giorni di ritardo" pill beside the day was cut to a sliver in the
          // 108 px column (both doors). The day, and under it a short pill "+12 d" / "+12 g": its full words in its title and for a
          // screen reader. The phone card keeps the long pill (it has the room).
          late ? (
            <span className="fw-osh-promised">
              <span>{dayWords(order.promised, locale)}</span>
              <Pill tone="danger" title={t(lateKeyOf('part', late), { count: late.days })}>
                <span aria-hidden="true">{t(late.why === 'DAY_OVER' ? 'part.lateShort' : 'part.floorShort', { count: late.days })}</span>
                <span className="nds-vh">{t(lateKeyOf('part', late), { count: late.days })}</span>
              </Pill>
            </span>
          ) : (
            <span className="fw-osh-cellrow">{dayWords(order.promised, locale)}</span>
          )
        ) : (
          <span className="fw-osh-muted" title={t('part.promisedLater')}>
            —
          </span>
        )
      }
      case 'where':
        // owr-s2-3 (step 4) → owr-s2-15: the department now (both doors), else the life word; On hold beside it (the office's read).
        return (
          <button type="button" className={`fw-osh-door ${order.where?.held ? 'fw-osh-promised' : 'fw-osh-cellrow'}`} onClick={() => ctx.onOpen(targetOf('open', order.key))} aria-label={t('part.open', { number: order.number ?? t('part.noNumber') })}>
            <WhereChip order={order} department={ctx.department} />
            {order.where?.held && <Pill tone="warning">{t('part.onHold')}</Pill>}
          </button>
        )
      case 'news':
        return <ChipRow chips={order.chips} onOpen={ctx.onOpen} t={t} />
      case 'material': {
        // Session 2 PR 2 (N13; design 5 "Orders sheet — the product cell"): the order row names its products, "Race suit No. 27 +2 more"
        // with the first pictures (was its materials, "Not decided · Cowhide leather").
        const products = productsOf(order)
        if (products.names.length === 0) return <span className="fw-osh-muted">—</span>
        return <ProductsSummaryCell names={products.names} pictures={products.pictures} />
      }
      case 'sizes':
        return <span className="fw-osh-muted">—</span>
      case 'pieces':
        return <span className="fw-osh-strong">{formatNumber(order.pieces, locale)}</span>
      case 'details':
        return <DetailChips own={orderOwnOf(order)} t={t} />
    }
    return null
  }

  const line = row.line
  if (!line) return null
  switch (column) {
    case 'what': {
      // owr-a-f15b (F15 W10; prototype sheet.js:97): the piece's name ("Race suit 1") when the door gives it; else the product or the words
      const words = line.label ?? (line.product ? `${line.product.code} · ${line.product.name}` : line.text)
      return (
        <span className={ctx.kind === 'office' && !line.product && line.text ? 'fw-osh-promised' : 'fw-osh-cellrow'}>
          {words ? (
            <span className="fw-osh-ell" title={words}>
              {words}
            </span>
          ) : (
            <span className="fw-osh-placeholder fw-osh-ell">{t('part.pickProduct')}</span>
          )}
          {/* owr-s2-3 (P5; prototype sheet.js: "As text" is the office's word): the customer wrote it so, the chip is not for the customer */}
          {ctx.kind === 'office' && !line.product && line.text && <Pill tone="info">{t('part.asText')}</Pill>}
          {askMark}
        </span>
      )
    }
    case 'material':
      // Session 2 PR 2 (N13): the line's product — picture + name + kind — with its leather under it ("Race suit · Kangaroo"); the leather
      // select still opens here (a draft's line), and a line with none says "Not decided yet".
      return (
        <span className="fw-osh-cellrow">
          <ProductCell
            face={productFaceOf({ product: line.product ? { name: line.product.name, code: line.product.code, type: line.product.productType ?? null, picture: line.pair?.front ?? line.picture?.url ?? null } : null, words: line.text, picture: line.pair?.front ?? line.picture?.url ?? null })}
            whose={false}
            detail={
              line.material ? (
                line.material
              ) : (
                <span className="fw-osh-open">{t('part.notDecided')}</span>
              )
            }
          />
          {askMark}
        </span>
      )
    case 'sizes':
      // owr-s5-f1011 (row 39): the size file's chip (and ×) when the door names it; else the sizes, and the paperclip for a reader who may.
      if (sizeFilesOf(line).length > 0) {
        return (
          <span className="fw-osh-cellrow">
            <SizeFileParts line={line} t={t} onOpen={ctx.onOpen} onSizeFile={ctx.onSizeFile} />
            {askMark}
          </span>
        )
      }
      return (
        <span className="fw-osh-cellrow">
          {line.sizeFileId ? (
            <Tag>{t('part.sizeFile')}</Tag>
          ) : line.sizes ? (
            <span className="fw-osh-ell">{line.sizes}</span>
          ) : (
            <span className="fw-osh-open">
              <Hourglass size={12} aria-hidden />
              {t('part.comeLater')}
            </span>
          )}
          {!line.sizeFileId && <SizeFileParts line={line} t={t} onOpen={ctx.onOpen} onSizeFile={ctx.onSizeFile} />}
          {askMark}
        </span>
      )
    case 'pieces':
      return (
        <span className="fw-osh-cellrow fw-osh-num">
          {formatNumber(line.pieces, locale)}
          {askMark}
        </span>
      )
    case 'details':
      return <DetailChips own={line.own} t={t} />
    case 'where':
      // owr-s5-f1011 (plan-S2 F11 row 40; prototype sheet.js:105): a line whose door gives its own place says where ITS pieces are — the
      // department of its basket furthest behind (Ready to ship when none is at one) and a red "Problem" when a basket of it has an open
      // floor problem (the door sends it only behind the work orders' wall), a door to the order's Production; no basket: "—".
      if (line.place !== undefined) return <LinePlaceCell place={line.place} order={order} ctx={ctx} />
      // owr-s2-15 (look round 2, S2-4; prototype sheet.js:105): a piece of an order in the work says where it is (the order's chip, a door
      // to the order); before the print and after it left: "—".
      // N16 (Session 3): a step set by hand is the order's only; its pieces go on saying the facts.
      return pieceShowsWhere(factsOrderOf(order)) ? (
        <button type="button" className="fw-osh-door fw-osh-cellrow" onClick={() => ctx.onOpen(targetOf('open', order.key))} aria-label={t('part.open', { number: order.number ?? t('part.noNumber') })}>
          <WhereChip order={factsOrderOf(order)} department={ctx.department} />
        </button>
      ) : (
        <span className="fw-osh-muted">—</span>
      )
    default:
      return null
  }
})
