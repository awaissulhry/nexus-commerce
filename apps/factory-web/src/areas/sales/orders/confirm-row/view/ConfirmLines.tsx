'use client'

import { useId, type ReactNode } from 'react'
import { MapPin, MessageSquare, Paperclip, SlidersHorizontal } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, Input, Radio, Select, Tag } from '@nexus/ui/primitives'
import { SizeGridEditor } from '@nexus/ui/grid/size-grid/index'
import { COLOUR_AS_ASKED, COLOUR_NAME_MAX, OTHER_PRODUCT_NAME_MAX } from '@nexus/factory-domain/sales/other-products/rules'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale } from '../../../../../lib/i18n/provider'
import { useSizeCopy } from '../../../../../lib/order-draft/view/RowWindows'
import { useFlowWords } from '../../record/flow-words'
import { currencyMarkOf } from '../../record/lines-charge'
import { cellsOf, colourNowOf, coloursOf, groupOf, kindNowOf, offeredSizesOf, onlySizeOf, priceOf, sameProductAs, shapeOf, sizesTextOf, type LineAsk, type LineFacts, type LinesEntry } from '../model'
import type { ConfirmLinesActions } from '../use-lines'
import type { ConfirmWhy, LineWhy } from '../why'
import { sized } from '../../../../../lib/size'
import { paidWithVat } from '../../../../../lib/lines-grid/vat-on-top'
import './confirm-lines.css'

/** A line with what the window says of it beside its fields. */
export interface ConfirmLineView {
  readonly ask: LineAsk
  /** Its head: "Lanyards · row 2"; null: the window's own title says it (one new line). */
  readonly title: string | null
  /** How another line names it: "Row 2". */
  readonly name: string
  /** One quiet line under the head: who asked, when, the customer's own words. */
  readonly asked: string | null
  /** Its files by name; null: a file this reader may not see by name. */
  readonly files: readonly (string | null)[]
  /** Its own delivery address; null: as the order. */
  readonly goesTo: string | null
  readonly note: string | null
  /** What was picked for it ("Leather: Kangaroo"). */
  readonly choices: string | null
  /** The price it has now, written; the price right only. */
  readonly priceNow: string | null
  /** The same as a plain number, without VAT. */
  readonly priceNet?: string | null
  /** The same as a person types it: it stands in the empty field. */
  readonly priceTyped?: string | null
  /** What becomes of the size it was asked in, while nothing else is typed or picked. */
  readonly sizeHint?: string | null
  /** The host's own act on this line ("Refuse…"), at the end of its head. */
  readonly act?: ReactNode
  /** The host's own part under its fields. */
  readonly foot?: ReactNode
}
export interface StyleChoice {
  readonly id: string
  readonly code: string
  readonly name: string
  /** Made for this customer (else the factory's range). */
  readonly own: boolean
}
export interface ConfirmLinesModel {
  readonly lines: readonly ConfirmLineView[]
  readonly entries: LinesEntry
  readonly facts: LineFacts
  readonly unread: readonly string[]
  /** The products the customer's order may take; null: being read. */
  readonly styles: readonly StyleChoice[] | null
  readonly customer: string | null
  readonly seesPrices: boolean
  /** The order's currency (its mark stands before the price). */
  readonly currency: string
  /** A private customer: the VAT (percent) they pay on top of each price here. */
  readonly vatOnTop?: string | null
  readonly why: readonly LineWhy[]
}

/** A reason in the reader's language. */
export const whyWords = (why: ConfirmWhy, f: ReturnType<typeof useFlowWords>): string => ('words' in why ? why.words : f(why.key, why.params))

/**
 * Session 2 PR 4 (plan D3, D7; design 4w) — the lines a Confirm asks, the ONE part of both windows (a draft's or sent order's, new lines after
 * Confirm): its product (one that is there, "did you mean …?", or a new one for this customer with its kind), its colour, its size and pieces,
 * the price (the price right only); its files, its own address and its note are said; a refusal stands at the line it is about.
 */
export function ConfirmLines({ model, actions }: { readonly model: ConfirmLinesModel; readonly actions?: ConfirmLinesActions | undefined }) {
  return (
    <div className="fw-cr">
      {model.lines.map((line) => (
        <ConfirmLine key={line.ask.id} line={line} model={model} actions={actions} />
      ))}
    </div>
  )
}

function ConfirmLine({ line, model, actions }: { readonly line: ConfirmLineView; readonly model: ConfirmLinesModel; readonly actions: ConfirmLinesActions | undefined }) {
  const f = useFlowWords()
  const locale = useLocale()
  const sizeCopy = useSizeCopy()
  const radios = useId()
  const { ask } = line
  const { entries, facts } = model
  const entry = entries.lines[ask.id]
  if (!entry) return null
  const why = model.why.filter((found) => found.lineId === ask.id)
  const said = line.files.length > 0 || !!line.goesTo || !!line.note || !!line.choices
  // A line that is whole asks nothing: its price for who sees it, what it brings with it, and why it was refused.
  if (!entry.open && !model.seesPrices && !said && why.length === 0) return null

  const customer = model.customer ?? f('cr.thisCustomer')
  const isNew = entry.open && entry.make === 'NEW'
  const group = groupOf(ask)
  const product = entries.products[group]
  const same = isNew ? sameProductAs(ask, model.lines.map((other) => other.ask), entries) : null
  const kind = isNew ? kindNowOf(product, facts.kinds) : null
  const detail = entry.styleId ? facts.details[entry.styleId] : undefined
  const productName = detail?.name || model.styles?.find((style) => style.id === entry.styleId)?.name || ask.close.find((close) => close.styleId === entry.styleId)?.name || ask.style?.name || ''
  const colour = colourNowOf(ask, entry, facts)
  const onlySize = onlySizeOf(ask, entry, entries, facts)
  const shape = shapeOf(ask, onlySize)
  const offered = offeredSizesOf(entry, colour, facts)
  const guess = ask.close[0] ?? null

  const paid = paidWithVat(entry.unitPrice.trim() === '' ? line.priceNet : priceOf(entry.unitPrice), model.vatOnTop, model.currency, locale)
  const priceHint = line.priceNow ? f('cr.priceNow', { price: line.priceNow }) : f(isNew ? 'cr.priceHintNew' : 'cr.priceHint')
  const price = model.seesPrices ? (
    <Field label={f('cr.price')} hint={model.vatOnTop ? `${priceHint} ${paid ? f('cr.priceVat', { price: paid }) : f('cr.priceNoVat')}` : priceHint}>
      <Input value={entry.unitPrice} inputMode="decimal" maxLength={20} placeholder={line.priceTyped ?? undefined} prefix={currencyMarkOf(model.currency, locale)} className="fw-money-input" onChange={(event) => actions?.onEntry(ask, { unitPrice: event.target.value })} />
    </Field>
  ) : null
  const pieces = (
    <Field label={f('cr.pieces')}>
      <Input value={entry.pieces} inputMode="numeric" maxLength={7} onChange={(event) => actions?.onEntry(ask, { pieces: event.target.value })} />
    </Field>
  )
  const size = ask.madeToMeasure ? null : (
    <Field label={f('cr.size')} hint={line.sizeHint && entry.size === (ask.size ?? '') && entry.styleId === (ask.style?.id ?? null) ? line.sizeHint : undefined}>
      {offered.length > 0 ? (
        <Select value={entry.size.trim() || (onlySize ?? '')} onChange={(event) => actions?.onEntry(ask, { size: event.target.value })}>
          {entry.size.trim() === '' && onlySize === null ? <option value="">{f('cr.pickSize')}</option> : null}
          {/* The customer's own words for a size stay, beside the sizes it is made in. */}
          {entry.size.trim() !== '' && !offered.includes(entry.size.trim()) ? <option value={entry.size.trim()}>{sized(entry.size.trim())}</option> : null}
          {offered.map((name) => (
            <option key={name} value={name}>
              {name === 'ONE' ? f('cr.oneSize') : name}
            </option>
          ))}
        </Select>
      ) : (
        <Input value={sized(entry.size)} maxLength={40} placeholder={onlySize !== null ? f('cr.oneSize') : undefined} onChange={(event) => actions?.onEntry(ask, { size: event.target.value })} />
      )}
    </Field>
  )

  return (
    <section className="fw-cr-line" aria-label={line.title ?? line.name}>
      {line.title || line.act || ask.madeToMeasure ? (
        <div className="fw-cr-head">
          {line.title ? <strong>{line.title}</strong> : null}
          {ask.madeToMeasure ? <Tag tone="info">{f('cr.madeToMeasure')}</Tag> : null}
          {line.act ? <span className="fw-cr-act">{line.act}</span> : null}
        </div>
      ) : null}
      {line.asked ? <p className="fw-cr-quiet">{line.asked}</p> : null}
      <Said line={line} />
      {why.length > 0 ? (
        <ul className="fw-cr-why" role="alert">
          {why.map(({ why: reason }) => {
            const words = whyWords(reason, f)
            return <li key={words}>{words}</li>
          })}
        </ul>
      ) : null}

      {entry.open && ask.style === null ? (
        facts.mayMake ? (
          <div className="fw-cr-radios" role="radiogroup" aria-label={f('cr.product')}>
            <span className="fw-cr-label">{f('cr.product')}</span>
            <Radio name={radios} checked={entry.make === 'NEW'} onChange={() => actions?.onMake(ask, 'NEW')} label={f('cr.makeNew', { customer })} />
            <Radio
              name={radios}
              checked={entry.make === 'OLD'}
              onChange={() => actions?.onMake(ask, 'OLD')}
              label={
                <>
                  {f('cr.existing')}
                  {guess ? <span className="fw-cr-quiet"> · {f('cr.didYouMean', { name: guess.name || guess.code })}</span> : null}
                </>
              }
            />
          </div>
        ) : (
          <p className="fw-cr-quiet">{f('cr.noRight')}</p>
        )
      ) : null}

      {isNew && same ? <p className="fw-cr-quiet">{f('cr.sameNew', { line: model.lines.find((other) => other.ask.id === same.id)?.name ?? '' })}</p> : null}
      {isNew && !same ? (
        <div className="fw-cr-fields is-product">
          <Field label={f('cr.name')}>
            <Input value={product?.name ?? ''} maxLength={OTHER_PRODUCT_NAME_MAX} onChange={(event) => actions?.onProduct(group, { name: event.target.value })} />
          </Field>
          <Field label={f('cr.kind')}>
            <Select value={kind?.value ?? ''} onChange={(event) => actions?.onProduct(group, { kind: event.target.value })}>
              {kind ? null : <option value="">{f('cr.pickKind')}</option>}
              {facts.kinds.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.words}
                </option>
              ))}
            </Select>
          </Field>
          <p className="fw-cr-quiet fw-cr-wide">{f(kind === null ? 'cr.newNote' : kind.protective ? 'cr.newProtective' : 'cr.newGoods', { customer })}</p>
        </div>
      ) : null}

      {entry.open && !isNew ? (
        <div className="fw-cr-fields is-product">
          <Field label={f('cr.product')} hint={model.styles === null ? f('cr.stylesReading') : undefined}>
            <Select value={entry.styleId ?? ''} onChange={(event) => actions?.onStyle(ask, event.target.value)}>
              {entry.styleId === null ? <option value="">{f('cr.pickProduct')}</option> : null}
              <ProductOptions ask={ask} styleId={entry.styleId} styles={model.styles ?? []} customer={customer} name={productName} />
            </Select>
          </Field>
          <ExistingColour ask={ask} model={model} productName={productName} actions={actions} />
        </div>
      ) : null}

      {entry.open ? (
        shape === 'ONE' ? (
          <div className="fw-cr-fields is-size">
            {isNew ? <NewColour ask={ask} words={colour?.by === 'WORDS' ? colour.words : ''} label={f('cr.colour')} actions={actions} /> : null}
            {size}
            {pieces}
            {price}
          </div>
        ) : (
          <>
            <Field label={f('cr.sizes')} hint={ask.people ? f('cr.fromPeople', { count: ask.people }) : ask.run.length === 0 && ask.pieces ? f('cr.sizesLater', { count: ask.pieces }) : undefined}>
              {offered.length > 0 ? (
                <SizeGridEditor
                  layout="auto"
                  colours={[{ key: ask.id, label: colour?.by === 'ID' ? (detail?.colourways.find((own) => own.id === colour.id)?.name ?? productName) : colour?.by === 'WORDS' ? colour.words : productName, offered: [...new Set([...offered, ...Object.keys(cellsOf(entry.sizesText))])] }]}
                  sizes={[...new Set([...offered, ...Object.keys(cellsOf(entry.sizesText))])].map((name) => ({ key: name, label: sized(name) }))}
                  value={{ [ask.id]: cellsOf(entry.sizesText) }}
                  onChange={(next) => actions?.onEntry(ask, { sizesText: sizesTextOf(next[ask.id] ?? {}) })}
                  issues={[]}
                  caption={`${f('cr.sizes')} · ${line.title ?? line.name}`}
                  locale={INTL_LOCALE[locale]}
                  copy={sizeCopy}
                />
              ) : (
                <Input value={entry.sizesText} placeholder="48:2 50:3" onChange={(event) => actions?.onEntry(ask, { sizesText: event.target.value })} />
              )}
            </Field>
            {isNew || price ? (
              <div className="fw-cr-fields is-product">
                {isNew ? <NewColour ask={ask} words={colour?.by === 'WORDS' ? colour.words : ''} label={f('cr.colour')} actions={actions} /> : null}
                {price}
              </div>
            ) : null}
          </>
        )
      ) : price ? (
        <div className="fw-cr-fields is-size">{price}</div>
      ) : null}
      {line.foot}
    </section>
  )
}

/** Its files, its own address, its note and what was picked for it, each with its sign. */
function Said({ line }: { readonly line: ConfirmLineView }) {
  const f = useFlowWords()
  const names = line.files.filter((name): name is string => name !== null)
  const rows: [icon: ReactNode, words: string][] = [
    ...(line.files.length > 0 ? [[<Paperclip key="i" size={14} aria-hidden />, names.length > 0 ? f('cr.files', { count: line.files.length, names: names.join(' · ') }) : f('cr.filesCount', { count: line.files.length })] as [ReactNode, string]] : []),
    ...(line.goesTo ? [[<MapPin key="i" size={14} aria-hidden />, f('cr.goesTo', { address: line.goesTo })] as [ReactNode, string]] : []),
    ...(line.choices ? [[<SlidersHorizontal key="i" size={14} aria-hidden />, line.choices] as [ReactNode, string]] : []),
    ...(line.note ? [[<MessageSquare key="i" size={14} aria-hidden />, f('cr.note', { note: line.note })] as [ReactNode, string]] : []),
  ]
  if (rows.length === 0) return null
  return (
    <ul className="fw-cr-said">
      {rows.map(([icon, words]) => (
        <li key={words}>
          {icon}
          <span>{words}</span>
        </li>
      ))}
    </ul>
  )
}

/** The products in three groups: those of close words, this customer's own, the factory's range. */
function ProductOptions({ ask, styleId, styles, customer, name }: { readonly ask: LineAsk; readonly styleId: string | null; readonly styles: readonly StyleChoice[]; readonly customer: string; readonly name: string }) {
  const f = useFlowWords()
  const close = ask.close.map((product) => ({ id: product.styleId, code: product.code, name: product.name, own: true }))
  const rest = styles.filter((style) => !close.some((product) => product.id === style.id))
  const here = styleId !== null && ![...close, ...rest].some((style) => style.id === styleId)
  const groups = [
    { words: f('cr.groupClose'), list: close },
    { words: f('cr.groupOwn', { customer }), list: rest.filter((style) => style.own) },
    { words: f('cr.groupRange'), list: rest.filter((style) => !style.own) },
  ].filter((group) => group.list.length > 0)
  return (
    <>
      {/* The product the line names, while the list is read or when it is no longer in it. */}
      {here ? <option value={styleId}>{ask.style?.id === styleId ? `${ask.style.code} · ${ask.style.name}` : name}</option> : null}
      {groups.map((group) => (
        <optgroup key={group.words} label={group.words}>
          {group.list.map((style) => (
            <option key={style.id} value={style.id}>
              {style.name ? `${style.code} · ${style.name}` : style.code}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}

/** A colour in words: a new product's, or one added to a product that is there. */
function NewColour({ ask, words, label, actions }: { readonly ask: LineAsk; readonly words: string; readonly label: string; readonly actions: ConfirmLinesActions | undefined }) {
  const f = useFlowWords()
  return (
    <Field label={label}>
      <Input value={words} maxLength={COLOUR_NAME_MAX} placeholder={f('cr.asAsked')} onChange={(event) => actions?.onColour(ask, { by: 'WORDS', words: event.target.value })} />
    </Field>
  )
}

/** The colour of a product that is there: one of its own, the customer's words added to it (D7), another new one, or "as asked". */
function ExistingColour({ ask, model, productName, actions }: { readonly ask: LineAsk; readonly model: ConfirmLinesModel; readonly productName: string; readonly actions: ConfirmLinesActions | undefined }) {
  const f = useFlowWords()
  const { facts } = model
  const entry = model.entries.lines[ask.id]!
  const styleId = entry.styleId
  const detail = styleId ? facts.details[styleId] : undefined
  const colour = colourNowOf(ask, entry, facts)
  const asked = ask.colourText?.trim().slice(0, COLOUR_NAME_MAX) || null
  if (styleId !== null && model.unread.includes(styleId) && colour === null)
    return (
      <Field label={f('cr.colour')} hint={f('cr.colourUnread')}>
        <Button variant="secondary" onClick={() => actions?.onReadAgain(styleId)}>
          {f('cr.readAgain')}
        </Button>
      </Field>
    )
  if (colour?.by === 'DESIGN')
    return (
      <Field label={f('cr.colour')} hint={f('cr.colourDesign')}>
        <Input value={asked ?? f('cr.asAsked')} readOnly />
      </Field>
    )
  const own = coloursOf(detail)
  const typed = colour?.by === 'WORDS' ? colour.words : null
  const addsAsked = typed !== null && typed === asked
  const value = colour === null ? '' : colour.by === 'ID' ? `id:${colour.id}` : colour.by === 'ASKED' ? 'asked' : addsAsked ? 'words' : 'other'
  const named = { product: productName || f('cr.thisProduct') }
  const unknown = asked !== null && !facts.mayMake && colour?.by === 'ASKED'
  return (
    <>
      <Field label={f('cr.colour')} hint={styleId !== null && colour === null ? f('cr.colourReading') : unknown ? f('cr.colourAskedNoRight', { colour: asked, ...named }) : undefined}>
        <Select
          value={value}
          disabled={styleId === null}
          onChange={(event) => {
            const pick = event.target.value
            if (pick.startsWith('id:')) actions?.onColour(ask, { by: 'ID', id: pick.slice(3) })
            else if (pick === 'words' && asked) actions?.onColour(ask, { by: 'WORDS', words: asked })
            else if (pick === 'other') actions?.onColour(ask, { by: 'WORDS', words: '' })
            else if (pick === 'asked') actions?.onColour(ask, { by: 'ASKED' })
          }}
        >
          {colour === null ? <option value="">{styleId === null ? f('cr.productFirst') : f('cr.colourReading')}</option> : null}
          {/* The colour the line names, when it is not one of the product's (it was taken out of use). */}
          {colour?.by === 'ID' && !own.some((entryColour) => entryColour.id === colour.id) ? <option value={`id:${colour.id}`}>{detail?.colourways.find((entryColour) => entryColour.id === colour.id)?.name ?? asked ?? f('cr.asAsked')}</option> : null}
          {own.map((entryColour) => (
            <option key={entryColour.id} value={`id:${entryColour.id}`}>
              {entryColour.name === COLOUR_AS_ASKED ? f('cr.asAsked') : entryColour.name || entryColour.code}
            </option>
          ))}
          {facts.mayMake && detail ? (
            <>
              {asked && !own.some((entryColour) => entryColour.name.trim().toLowerCase() === asked.toLowerCase()) ? <option value="words">{f('cr.addColour', { colour: asked, ...named })}</option> : null}
              <option value="other">{f('cr.addOther', named)}</option>
            </>
          ) : null}
          {colour?.by === 'ASKED' || (facts.mayMake && detail && asked === null) ? <option value="asked">{f(facts.mayMake ? 'cr.asAskedOption' : 'cr.pickColour')}</option> : null}
        </Select>
      </Field>
      {typed !== null && !addsAsked ? (
        <div className="fw-cr-wide">
          <NewColour ask={ask} words={typed} label={f('cr.newColour')} actions={actions} />
        </div>
      ) : null}
    </>
  )
}
