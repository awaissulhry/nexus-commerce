import type { Locale } from '../i18n/locales'
import { typedShown } from '../i18n/typed-decimal'
import type { OwnColumn, OwnValue } from '../order-lines/schema'
import type { CellChange, KeepPrice, LinesGridColumn } from './model'
import { plainNumber } from './numbers'
import { gridMoney, lineTotalOf, priceCheckOf, priceCheckWords, type PriceCheck } from './prices'
import { PriceCheckChip } from './view/cells'

/**
 * Session 2 PR 4 — the columns that read the same before and after Confirm, made once: the customer's own columns (Yours) and the four of
 * the Price band. The draft's grid and the confirmed order's put them in their own list.
 */
type Words = (key: string, params?: Record<string, string | number>) => string

/** One own column of the customer's. `valueOf`: the line's value in it (null: none). */
export function ownColumnOf<R>(column: OwnColumn, t: Words, locale: Locale, valueOf: (line: R | null) => OwnValue['value']): LinesGridColumn<R> {
  const yesNo = (value: unknown) => (value === true ? t('own.yes') : t('own.no'))
  return {
    colId: `own:${column.id}`,
    band: 'yours',
    label: column.name,
    own: true,
    width: 130,
    number: column.kind === 'NUMBER',
    text: (line) => {
      const value = valueOf(line)
      if (value === null) return ''
      return column.kind === 'YES_NO' ? yesNo(value) : column.kind === 'NUMBER' ? typedShown(String(value), locale) : String(value)
    },
    ...(column.kind === 'NUMBER' ? { editText: (line: R | null) => plainNumber(String(valueOf(line) ?? '')) } : {}),
    edit:
      column.kind === 'NUMBER'
        ? { kind: 'number' }
        : column.kind === 'YES_NO'
          ? { kind: 'list', options: () => [{ value: 'yes', label: t('own.yes') }, { value: 'no', label: t('own.no') }] }
          : column.kind === 'CHOICE'
            ? { kind: 'list', options: () => column.choices.map((choice) => ({ value: choice, label: choice })) }
            : { kind: 'text' },
  }
}

/** What the host knows of the prices. MONEY WALL: made only where the reader has them; without this there is no price column. */
export interface PriceColumnsOf<R> {
  readonly door: 'office' | 'portal'
  readonly currency: string
  readonly locale: Locale
  readonly t: Words
  /** The customer's own price and the factory's, as decimal text; null: none. */
  readonly brand: (line: R) => string | null
  readonly factory: (line: R) => string | null
  readonly pieces: (line: R) => number | null
  /** The check of a line; null: no check on it (a line that is not on the order yet). Absent: of its two prices. */
  readonly check?: (line: R) => PriceCheck | null
  /** Under the brand price: "all 3 sizes". */
  readonly brandSub?: (line: R) => string | null
  /** Under the factory price: where it comes from ("agreed", "this order only"). */
  readonly factorySub?: (line: R) => string | null
  readonly factoryNothing?: (line: R) => string
  /** What else there is to say of the factory price (pieces are sent already; a rule that asks for a reason). */
  readonly factoryHint?: (line: R) => string | null
  readonly typesBrand: boolean
  readonly typesFactory: boolean
  /** May this line's price be typed at all, and why not (a line that is only asked). */
  readonly brandOf?: { readonly may: (line: R | null) => boolean; readonly why: (line: R | null) => string | null }
  readonly factoryOf?: { readonly may: (line: R | null) => boolean; readonly why: (line: R | null) => string | null }
  readonly factoryChange?: (line: R) => CellChange | null
  /** The tick beside a typed factory price ("Keep as the agreed price for Seed Racing"); null: this line has none. */
  readonly factoryKeep?: (line: R | null) => KeepPrice | null
}

export function priceColumnsOf<R>(of: PriceColumnsOf<R>): LinesGridColumn<R>[] {
  const { t, currency, locale, door } = of
  const money = (amount: string | number | null) => gridMoney(amount, currency, locale)
  const checkOf = (line: R | null) => (line === null ? null : of.check ? of.check(line) : priceCheckOf(of.brand(line), of.factory(line)))
  const typed = (may: boolean, price: (line: R) => string | null, held?: PriceColumnsOf<R>['brandOf'], keep?: PriceColumnsOf<R>['factoryKeep']) =>
    may
      ? {
          edit: { kind: 'number' as const, ...(keep ? { keep } : {}) },
          editText: (line: R | null) => plainNumber((line === null ? null : price(line)) ?? '', 2),
          typedNumber: (value: number) => money(value),
          ...(held ? { editable: held.may, heldWhy: held.why } : {}),
        }
      : {}
  return [
    {
      colId: 'price:brand',
      band: 'price',
      label: door === 'portal' ? t('col.yourPrice') : t('col.brandPrice'),
      pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
      width: 108,
      money: true,
      number: true,
      cardAt: 5,
      text: (line) => (line === null ? '' : money(of.brand(line))),
      sub: (line) => (line === null ? null : (of.brandSub?.(line) ?? null)),
      nothing: '—',
      ...typed(of.typesBrand, of.brand, of.brandOf),
      aliases: ['price', 'unit price', 'prezzo', 'brand price'],
    },
    {
      colId: 'price:same',
      band: 'price',
      label: t('col.same'),
      pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
      width: 134,
      money: true,
      cardJoins: 'price:brand',
      text: (line) => {
        const check = checkOf(line)
        return check ? priceCheckWords(check, locale, t) : ''
      },
      renderer: ({ row }) => {
        const check = checkOf(row.line)
        return check ? <PriceCheckChip check={check} words={priceCheckWords(check, locale, t)} /> : null
      },
    },
    {
      colId: 'price:factory',
      band: 'price',
      label: t('col.factoryPrice'),
      pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
      width: 112,
      money: true,
      number: true,
      cardAt: 6,
      text: (line) => (line === null ? '' : money(of.factory(line))),
      sub: (line) => (line === null ? null : (of.factorySub?.(line) ?? null)),
      nothing: of.factoryNothing ?? t(door === 'portal' ? 'price.toFollow' : 'price.toSet'),
      ...(of.factoryHint ? { hint: of.factoryHint } : {}),
      ...(of.factoryChange ? { change: of.factoryChange } : {}),
      ...typed(of.typesFactory, of.factory, of.factoryOf, of.factoryKeep),
      aliases: ['factory price', 'our price', 'prezzo fabbrica', 'il nostro prezzo'],
    },
    {
      colId: 'price:total',
      band: 'price',
      label: door === 'portal' ? t('col.total') : t('col.lineTotal'),
      pinned: 'right', // approved design: prices beside the ⋯ (check-row-actions ALLOW)
      width: 112,
      money: true,
      number: true,
      cardAt: 7,
      text: (line) => (line === null ? '' : money(lineTotalOf(of.factory(line), of.pieces(line)))),
      nothing: '—',
    },
  ]
}
