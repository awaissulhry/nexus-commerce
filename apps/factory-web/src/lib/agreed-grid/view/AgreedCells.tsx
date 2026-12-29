'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { memo, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Check, Hourglass, Lock, MessageSquare, Plus, Send, Undo2, X } from 'lucide-react'
import { Button, Input, Pill, Select } from '@nexus/ui/primitives'

import type { ICellRendererParams } from '@nexus/ui/grid'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { euroWords, plainAmount } from '../../prices-sheet/decimal-sum'
import { cellChipsOf, cellKey, countsOf, mayAccept, materialChoicesOf, mayTakeOut, productChoicesOf, stepWordsOf, type AgreedDoor, type AgreedMay, type Chip, type GridRow } from '../model'
import type { AgreedCell, AgreedRef, AgreedRow, AgreedSheet, AgreedStep } from '../schema'

/**
 * owr-s4-3 step 3.1 — the agreed grid's cells (prototype sheet.js `priceGrid`: `cell`, `head`, the last row): the product with its
 * picture and leather; a price cell (office: chips · the tick of an asked price · "€" and the price field; portal: chips · lock and the
 * price · "Yes" on an offer · "Ask", which opens "your wish" + "Ask" in the cell); the step head (office "1 – [50] pieces ×", portal
 * "1 – 50 pieces"); the strip's lock; "Lines that use it"; the last row's two pickers and its button. They draw what the grid's context
 * says and call its handlers; they fetch nothing.
 */

/** What every cell reads (AG's grid context, set again when it changes). */
export interface AgreedContext {
  /** What is typed in a price and not saved yet, by its cell: a field that the table draws anew (a phone is turned) takes it over. */
  readonly typed?: Map<string, string>
  readonly door: AgreedDoor
  readonly may: AgreedMay
  readonly sheet: AgreedSheet
  readonly t: Translate
  readonly locale: Locale
  /** The one cell whose "your wish" field is open (portal), or null. */
  readonly asking: string | null
  /** What the last row's two pickers hold. */
  readonly pick: AgreedRef | null
  /** Cells and steps that wait for the door's answer. */
  readonly busy: ReadonlySet<string>
  readonly onPrice: (row: AgreedRow, cell: AgreedCell, text: string) => Promise<boolean>
  readonly onAccept: (row: AgreedRow, cell: AgreedCell) => void
  readonly onTakeBack: (row: AgreedRow, cell: AgreedCell) => void
  readonly onYes: (row: AgreedRow, cell: AgreedCell) => void
  readonly onAskOpen: (key: string | null) => void
  readonly onAskBack: (row: AgreedRow, cell: AgreedCell) => void
  readonly onAskSend: (row: AgreedRow, cell: AgreedCell, text: string) => Promise<boolean>
  readonly onPick: (styleId: string, materialValueId: string | null) => void
  readonly onAdd: () => void
}

type CellParams = ICellRendererParams<GridRow, unknown, AgreedContext>

/** A chip in a cell or in the card's bar ("✓ agreed", "waits for yes", "⌛ asked € 38"); the ask's chip is dashed (prototype `.pst.ask`). */
export function AgreedChip({ chip, t, locale }: { chip: Chip; t: Translate; locale: Locale }) {
  const words = chip.wish !== undefined ? t(chip.key, { price: euroWords(chip.wish, locale) }) : t(chip.key, chip.params)
  const icon = chip.id === 'agreed' ? <Check size={10} aria-hidden /> : chip.id === 'ask' || chip.id === 'asks' ? <Hourglass size={10} aria-hidden /> : undefined
  return (
    <Pill tone={chip.tone} icon={icon} className={`fw-agr-chip is-${chip.id}`} title={chip.tip ? t(chip.tip) : undefined}>
      {words}
    </Pill>
  )
}

// ---- the pinned product column ------------------------------------------------------------------------------------------------

export const ProductCell = memo(function ProductCell(params: CellParams) {
  const grid = params.data
  const ctx = params.context
  if (!grid || !ctx) return null
  if (grid.kind === 'N') return <AddPickers ctx={ctx} />
  const row = grid.row
  if (!row) return null
  return (
    <span className="fw-agr-id">
      <StoreThumbnail src={row.product.picture?.url ?? null} alt={row.product.name} hoverPreview={false} />
      <span className="fw-agr-strong fw-agr-ell" title={`${row.product.code} · ${row.product.name}`}>
        {row.product.name}
      </span>
      {row.material && <span className="fw-agr-mat">{row.material}</span>}
    </span>
  )
})

/**
 * The last row's identity cell: the "+" mark, the product picker, the material picker (a product without leather: no choice). owr-s4-10
 * (K9): a picker with nothing to pick shows the design's "—" (its words on hover and for a screen reader), never an empty box or words
 * cut in half ("No materi…"); with choices the first product and its first leather stand picked (pickOf), as the design shows them.
 * owr-s4-14a (K9): the first product + leather NOT on the card yet; the "+" mark solid (prototype css/v2.css:461 `.rb.n`).
 * owr-buildc-f12 (walk W18; prototype sheet.js:257): the product picker takes the room its name needs first (`.fw-agr-pick-product`,
 * agreed-grid.css), the material picker keeps its own width; the picked product's whole name is the product picker's title.
 * owr-s4-ns-16b (no-stops 16-b): the title says the code before the name, as the saved row's; two products of one name say their code
 * in the option too (productChoicesOf).
 */
export function AddPickers({ ctx }: { ctx: AgreedContext }) {
  const { t, sheet, pick } = ctx
  const products = productChoicesOf(sheet.choices)
  const picked = products.find((choice) => choice.styleId === pick?.styleId) ?? products[0] ?? null
  const materials = materialChoicesOf(sheet.choices, pick?.styleId ?? null)
  const noMaterial = materials.length === 0 || (materials.length === 1 && materials[0]?.materialValueId === null)
  const noProduct = products.length === 0
  return (
    <span className="fw-agr-id fw-agr-add">
      <span className="fw-agr-plus" aria-hidden>
        <Plus size={12} />
      </span>
      <Select
        size="xs"
        className="fw-agr-pick fw-agr-pick-product"
        aria-label={noProduct ? `${t('add.product')}: ${t('add.noChoice')}` : t('add.product')}
        title={noProduct ? t('add.noChoice') : picked?.title /* owr-s4-ns-16b: "<code> · <name>", as the saved row's */}
        value={pick?.styleId ?? ''}
        disabled={noProduct}
        onChange={(event) => ctx.onPick(event.target.value, null)}
      >
        {noProduct ? (
          <option value="">—</option>
        ) : (
          products.map((choice) => (
            <option key={choice.styleId} value={choice.styleId}>
              {choice.words /* owr-s4-ns-16b: the code too when two products share the name */}
            </option>
          ))
        )}
      </Select>
      <Select
        size="xs"
        className="fw-agr-pick"
        aria-label={noMaterial ? `${t('add.material')}: ${t('add.noMaterial')}` : t('add.material')}
        title={noMaterial ? t('add.noMaterial') : undefined}
        value={pick?.materialValueId ?? ''}
        disabled={noMaterial}
        onChange={(event) => pick && ctx.onPick(pick.styleId, event.target.value === '' ? null : event.target.value)}
      >
        {noMaterial ? (
          <option value="">—</option>
        ) : (
          materials.map((choice) => (
            <option key={choice.materialValueId ?? ''} value={choice.materialValueId ?? ''}>
              {choice.material ?? t('add.noMaterial')}
            </option>
          ))
        )}
      </Select>
    </span>
  )
}

// ---- a price cell -------------------------------------------------------------------------------------------------------------

export const PriceCell = memo(function PriceCell(params: CellParams & { readonly stepId: string; readonly first: boolean }) {
  const grid = params.data
  const ctx = params.context
  if (!grid || !ctx) return null
  if (grid.kind === 'N') return params.first ? <AddButton ctx={ctx} /> : null
  const row = grid.row
  const cell = row?.cells.find((entry) => entry.stepId === params.stepId)
  const step = ctx.sheet.steps.find((entry) => entry.id === params.stepId)
  if (!row || !cell || !step) return null
  return ctx.door === 'office' ? <OfficeCell ctx={ctx} row={row} cell={cell} step={step} /> : <PortalCell ctx={ctx} row={row} cell={cell} />
})

interface CellProps {
  readonly ctx: AgreedContext
  readonly row: AgreedRow
  readonly cell: AgreedCell
  readonly step: AgreedStep
}

/** While something waits: which price counts until then, and the office's one act on it. */
function Counts({ ctx, row, cell }: Omit<CellProps, 'step'>) {
  const { t, locale } = ctx
  const counts = countsOf(cell)
  const office = ctx.door === 'office' && ctx.may.price
  const yes = office && mayAccept(cell)
  if (!counts && !yes) return null
  const held = ctx.busy.has(cellKey(row, cell.stepId)) ? t('busy') : null
  return (
    <span className="fw-agr-counts">
      <span className="fw-agr-muted fw-agr-small">{counts && t(`cell.counts.${counts.until}.${ctx.door}`, { price: euroWords(counts.price, locale) })}</span>
      {yes && (
        <Button size="xs" variant="link" title={t('cell.accept', { price: euroWords(cell.ask?.wish, locale) })} heldReason={held} onClick={() => ctx.onAccept(row, cell)}>
          {t('cell.sayYes', { price: euroWords(cell.ask?.wish, locale) })}
        </Button>
      )}
      {office && !yes && counts?.until === 'yes' && (
        <Button size="xs" variant="link" heldReason={held} onClick={() => ctx.onTakeBack(row, cell)}>
          {t('cell.takeBack')}
        </Button>
      )}
    </span>
  )
}

/** The office: what is agreed or waits on the left, "€" and the price field on the right (Tab or Enter saves); under them what counts. */
function OfficeCell({ ctx, row, cell, step }: CellProps) {
  const { t, locale } = ctx
  const stepWords = stepWordsOf(step)
  const key = cellKey(row, cell.stepId)
  // An ask waits: the line under it says which price counts, so "agreed" is not said beside it.
  const chips = cellChipsOf(cell, 'office').filter((chip) => !(chip.id === 'agreed' && cell.ask))
  return (
    <span className="fw-agr-two">
      <span className="fw-agr-pcell">
        <span className="fw-agr-pmeta">
          {chips.map((chip) => (
            <AgreedChip key={chip.id} chip={chip} t={t} locale={locale} />
          ))}
        </span>
        <span className="fw-agr-pin">
          {ctx.may.price ? (
            <MoneyField typed={ctx.typed} id={key} value={cell.price} placeholder="—" label={t('cell.priceFor', { step: t(stepWords.key, stepWords.params) })} busy={ctx.busy.has(key)} onCommit={(text) => ctx.onPrice(row, cell, text)} />
          ) : (
            <span className={cell.price === null ? 'fw-agr-muted' : 'fw-agr-strong'}>{euroWords(cell.price, locale)}</span>
          )}
        </span>
      </span>
      <Counts ctx={ctx} row={row} cell={cell} />
    </span>
  )
}

/** The portal: chips; lock and the price (or "—"), "Yes" on an offer, "Ask"; while asking, "€" + "your wish" + "Ask" (send). */
export function PortalCell({ ctx, row, cell, wide = false }: Omit<CellProps, 'step'> & { /** There is room for the words of every button (a phone's card). */ readonly wide?: boolean }) {
  const { t, locale } = ctx
  const chips = cellChipsOf(cell, 'portal')
  const key = cellKey(row, cell.stepId)
  const asking = ctx.asking === key
  return (
    <span className="fw-agr-two">
      <span className="fw-agr-pcell is-theirs">
        {/* While a price is typed in a cell of the table, the field has the cell: the state's word stood under it. */}
        {asking && !wide ? null : (
          <span className="fw-agr-pmeta">
            {chips.map((chip) => (
              <AgreedChip key={chip.id} chip={chip} t={t} locale={locale} />
            ))}
          </span>
        )}
        {asking ? (
          <WishField ctx={ctx} row={row} cell={cell} busy={ctx.busy.has(key)} />
        ) : (
          <span className="fw-agr-pin">
            {cell.price === null ? (
              <span className="fw-agr-muted">—</span>
            ) : (
              <span className="fw-agr-locked">
                <Lock size={12} aria-hidden />
                <b>{euroWords(cell.price, locale)}</b>
              </span>
            )}
            {cell.state === 'OFFER' && !cell.yesWaits && ctx.may.yes && (
              <Button size="xs" variant="primary" heldReason={ctx.busy.has(key) ? t('busy') : null} onClick={() => ctx.onYes(row, cell)}>
                <Check size={12} aria-hidden />
                {t('cell.yes')}
              </Button>
            )}
            {ctx.may.ask && cell.ask ? (
              <Button size="xs" variant="ghost" {...(wide ? {} : { 'aria-label': t('cell.askBack'), title: t('cell.askBack') })} heldReason={ctx.busy.has(key) ? t('busy') : null} onClick={() => ctx.onAskBack(row, cell)}>
                <Undo2 size={12} aria-hidden />
                {wide ? t('cell.askBack') : null}
              </Button>
            ) : ctx.may.ask && !cell.yesWaits ? (
              <Button size="xs" variant="ghost" onClick={() => ctx.onAskOpen(key)}>
                {t('cell.ask')}
              </Button>
            ) : null}
          </span>
        )}
      </span>
      <Counts ctx={ctx} row={row} cell={cell} />
    </span>
  )
}

/** "€" + "your wish" + "Ask": Enter sends, Esc closes; a refused wish stays typed (prototype `plAskSend`). */
function WishField({ ctx, row, cell, busy }: { ctx: AgreedContext; row: AgreedRow; cell: AgreedCell; busy: boolean }) {
  const { t } = ctx
  const [text, setText] = useState('')
  const [refused, setRefused] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  const send = async () => {
    const ok = await ctx.onAskSend(row, cell, text)
    setRefused(!ok)
  }
  return (
    <span className="fw-agr-pin">
      <Input
        ref={field}
        size="xs"
        affix="outside"
        prefix="€"
        className="fw-agr-num fw-money-input"
        fieldClassName="fw-agr-field"
        value={text}
        placeholder={t('cell.wish')}
        inputMode="decimal"
        aria-label={t('cell.wishLabel')}
        aria-invalid={refused || undefined}
        onChange={(event) => {
          setText(event.target.value)
          setRefused(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void send()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            ctx.onAskOpen(null)
          }
        }}
      />
      <Button size="xs" variant="primary" heldReason={busy ? t('busy') : null} onClick={() => void send()}>
        <Send size={12} aria-hidden />
        {t('cell.askSend')}
      </Button>
    </span>
  )
}

/**
 * A money field that saves itself: Tab or leaving the field saves, Enter leaves it (so it saves), Esc puts the price back. A refused
 * value stays typed and the field says so (aria-invalid); a new price from the server replaces what is shown.
 */
export function MoneyField({ typed, id = '', value, placeholder, label, busy, onCommit }: { typed?: Map<string, string>; id?: string; value: string | null; placeholder: string; label: string; busy: boolean; onCommit: (text: string) => Promise<boolean> }) {
  // Half typed when the table drew the field anew: it goes on with it, and has the cursor again. Never saved by itself: "77" may be on its way to "770".
  const [halfTyped] = useState(() => typed?.get(id))
  const [text, setText] = useState(() => halfTyped ?? plainAmount(value))
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (halfTyped !== undefined) field.current?.focus({ preventScroll: true })
  }, [halfTyped])
  const [refused, setRefused] = useState(false)
  const shown = useRef(value)
  useEffect(() => {
    if (shown.current === value) return
    shown.current = value
    typed?.delete(id)
    setText(plainAmount(value))
    setRefused(false)
  }, [value, typed, id])
  const commit = async () => {
    typed?.delete(id)
    if (text.trim() === plainAmount(value)) {
      setRefused(false)
      return
    }
    const ok = await onCommit(text)
    // Refused, it stays typed: also for a field that is drawn anew.
    if (!ok) typed?.set(id, text)
    setRefused(!ok)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      typed?.delete(id)
      setText(plainAmount(value))
      setRefused(false)
    }
  }
  return (
    <Input
      size="xs"
      affix="outside"
      prefix="€"
      className="fw-agr-num fw-money-input"
      fieldClassName="fw-agr-field"
      value={text}
      placeholder={placeholder}
      inputMode="decimal"
      aria-label={label}
      aria-invalid={refused || undefined}
      aria-busy={busy || undefined}
      ref={field}
      onChange={(event) => {
        typed?.set(id, event.target.value)
        setText(event.target.value)
        setRefused(false)
      }}
      onBlur={() => void commit()}
      onKeyDown={onKeyDown}
    />
  )
}

/**
 * The last row's button and its line: office "Add this product" · "Then type its prices."; portal "Ask the factory for a price".
 * owr-s4-14a (look S4 K9): never faded — the pickers stand on a product from the start (pickOf), and the button adds only on a press
 * (prototype js/sheet.js:261 `btn sm ${office ? '' : 'primary'}`: the office's plain, the portal's primary). Only its own wait holds it.
 * owr-s4-20a (look S4 K9): the design's `btn sm` — 30 px tall, 12.5 px words, 11 px sides (css/base.css:136) — is the DS `sm` button
 * (12.5 px, 0 11 px) at the DS's 30 px control height (agreed-grid.css `.fw-agr-addrow .nds-btn.sm`); never the 23 px `xs` (11.5 px).
 */
export function AddButton({ ctx }: { ctx: AgreedContext }) {
  const { t, door } = ctx
  return (
    <span className="fw-agr-addrow">
      <Button size="sm" variant={door === 'office' ? 'secondary' : 'primary'} heldReason={ctx.busy.has('add') ? t('busy') : null} onClick={ctx.onAdd}>
        {door === 'office' ? <Plus size={14} aria-hidden /> : <MessageSquare size={14} aria-hidden />}
        {t(`add.button.${door}`)}
      </Button>
      {/* Nothing to pick: the office reads where a product gets the leathers it stands here by. */}
      <span className="fw-agr-muted fw-agr-small">{door === 'office' && ctx.sheet.choices.length === 0 ? t('add.noChoiceWhy') : t(`add.line.${door}`)}</span>
    </span>
  )
}

// ---- "Lines that use it" ------------------------------------------------------------------------------------------------------

export const LinesCell = memo(function LinesCell(params: CellParams) {
  const row = params.data?.row
  if (!row || params.data?.kind !== 'P') return null
  return row.linesUsing > 0 ? <span className="fw-agr-num-text">{row.linesUsing}</span> : <span className="fw-agr-muted">—</span>
})

// ---- the heads ------------------------------------------------------------------------------------------------------------------

export interface StepHeadParams {
  readonly displayName?: string
  readonly step: AgreedStep
  readonly index: number
  readonly steps: readonly AgreedStep[]
  /** gh-s4 (AP-4): the sheet's rows (a step with a price or an ask at it is never taken out). */
  readonly rows?: readonly Pick<AgreedRow, 'cells'>[]
  readonly door: AgreedDoor
  readonly mayPrice: boolean
  readonly t: Translate
  readonly busy: boolean
  readonly onUpTo: (step: AgreedStep, index: number, text: string) => Promise<boolean>
  readonly onOut: (step: AgreedStep) => void
}

/**
 * A step's head: the office types where a step ends ("1 –" [50] "pieces", Tab or Enter saves; × "Take this quantity step out" while
 * more than two steps remain); the last (open) step and the portal read "101 and more pieces" / "1 – 50 pieces".
 */
export function StepHead({ step, index, steps, rows, door, mayPrice, t, busy, onUpTo, onOut }: StepHeadParams) {
  const words = stepWordsOf(step)
  const [text, setText] = useState(step.upTo === null ? '' : String(step.upTo))
  const [refused, setRefused] = useState(false)
  const shown = useRef(step.upTo)
  useEffect(() => {
    if (shown.current === step.upTo) return
    shown.current = step.upTo
    setText(step.upTo === null ? '' : String(step.upTo))
    setRefused(false)
  }, [step.upTo])
  if (door !== 'office' || !mayPrice || step.upTo === null) return <span className="fw-agr-head">{t('head.pieces', { step: t(words.key, words.params) })}</span>
  const commit = async () => {
    if (text.trim() === String(step.upTo)) {
      setRefused(false)
      return
    }
    setRefused(!(await onUpTo(step, index, text)))
  }
  return (
    <span className="fw-agr-head">
      <span>{t('head.from', { from: step.from })}</span>
      <Input
        size="xs"
        className="fw-agr-brk"
        fieldClassName="fw-agr-brkfield"
        value={text}
        inputMode="numeric"
        aria-label={t('head.upTo')}
        aria-invalid={refused || undefined}
        aria-busy={busy || undefined}
        onChange={(event) => {
          setText(event.target.value)
          setRefused(false)
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            setText(String(step.upTo))
            setRefused(false)
          }
        }}
      />
      <span>{t('head.piecesWord')}</span>
      {mayTakeOut(steps, step, rows) && (
        <Button size="xs" variant="quiet" className="fw-agr-out" title={t('head.out')} aria-label={t('head.out')} heldReason={busy ? t('busy') : null} onClick={() => onOut(step)}>
          <X size={12} aria-hidden />
        </Button>
      )}
    </span>
  )
}

/** The strip's band over the steps: "Price for one piece — by the quantity in one order", with a lock on the portal. */
export function StripHead({ displayName, lock }: { readonly displayName?: string; readonly lock?: boolean }) {
  return (
    <span className="fw-agr-strip">
      {lock && <Lock size={12} aria-hidden />}
      <span>{displayName}</span>
    </span>
  )
}
