import type { Permission } from '@nexus/factory-domain/core/permissions'
import { mayFilter, readTerm, withAsk, type ChoiceAsk, type DayAsk, type DayWord, type FieldOf, type FilterField, type KeyOf, type ListFilterSpec, type RangeAsk, type TermRead } from '@nexus/factory-domain/views/filters/spec'
import { FILTER_LIMITS, FILTER_TERM, formatTerm, parseTerm } from '@nexus/factory-domain/views/filters/term'
import { INTL_LOCALE, type Locale } from '../../lib/i18n/locales'
import type { FilterChoice } from './host'

/** N33 — the filter bar above a list, without a screen: what a list gives its frame, and what a person typed as a term. */

type YesNoKey<Spec extends ListFilterSpec> = { [Key in KeyOf<Spec>]: FieldOf<Spec, Key> extends { readonly values: readonly ('yes' | 'no')[] } ? Key : never }[KeyOf<Spec>]
type FixedKey<Spec extends ListFilterSpec> = Exclude<{ [Key in KeyOf<Spec>]: FieldOf<Spec, Key> extends { readonly values: readonly string[] } ? Key : never }[KeyOf<Spec>], YesNoKey<Spec>>

export interface ListFilter {
  readonly spec: ListFilterSpec
  /** What filters now (the address's `f`, with the list's older links read into it). */
  readonly term: string
  /** The person changed it ('' : cleared). The page writes its address. */
  readonly onTerm: (term: string) => void
  /** The words of a field's fixed values (a status), in the list's own words. */
  readonly words: Readonly<Record<string, (value: string) => string>>
  /** A field's name when the list says it another way than the shared words ("Ship by" for the due day). */
  readonly labels?: Readonly<Record<string, string>> | undefined
  /** The page draws the bar itself, above two grids that take each other's place: a pick never closes its menu. The frame only says "No rows". */
  readonly drawn?: boolean | undefined
  /** Fields that say nothing here (the site, in a factory of one site): not drawn while nothing filters them. */
  readonly hide?: readonly string[] | undefined
  /** The list stands on one customer's page: the choices are of their rows only. */
  readonly party?: string | undefined
  /**
   * The choices of a list whose page reads it WHOLE (a plan, the load of the weeks): what its rows say (`rowChoices`); null while they are
   * read. A field that is not here is asked on the server. Never for a list read page by page: it would name only the rows on screen.
   */
  readonly own?: Readonly<Record<string, readonly FilterChoice[] | null>> | undefined
  /** The words of a read field whose choices are codes the pages have words for (a kind of record): the server answers the codes of the rows. */
  readonly says?: Readonly<Record<string, (value: string) => string | undefined>> | undefined
  /** The currency of the list's amounts, when they have only one (else the bound is a plain number: each amount in its own currency). */
  readonly currency?: string | undefined
}

/** A list's bar. Every fixed-value field must say its words (a list that forgets one does not compile); a plain yes / no says itself. */
export const listFilter = <const Spec extends ListFilterSpec>(
  spec: Spec,
  filter: Omit<ListFilter, 'spec' | 'words'> & { readonly words: { readonly [Key in FixedKey<Spec>]: (value: string) => string } & { readonly [Key in YesNoKey<Spec>]?: (value: string) => string } },
): ListFilter => ({ ...filter, spec, words: filter.words as ListFilter['words'] })

/** The choices the rows of a whole list say, each once, by name (`ListFilter.own`). Null rows: not read yet. */
export function rowChoices<Row>(rows: readonly Row[] | null | undefined, read: (row: Row) => readonly FilterChoice[] | FilterChoice | null | undefined): readonly FilterChoice[] | null {
  if (!rows) return null
  const found = new Map<string, FilterChoice>()
  for (const row of rows) for (const choice of [read(row) ?? []].flat() as FilterChoice[]) found.set(choice.value, choice)
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label))
}

/** A language or a country as a choice of a whole list, by its name in the reader's language (the code when it has none). */
export function codeChoice(type: 'language' | 'region', code: string): FilterChoice {
  const nameIn = (locale: 'en' | 'it'): string => {
    try {
      const name = new Intl.DisplayNames([locale], { type }).of(code) ?? code
      return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
    } catch {
      return code
    }
  }
  return { value: code, label: nameIn('en'), names: { en: nameIn('en'), it: nameIn('it') } }
}

/** The term as this person may read it. `refused`: fields of the link that are not available to them. */
export const readFilter = (filter: Pick<ListFilter, 'spec' | 'term'>, can: (permission: Permission) => boolean): TermRead => readTerm(filter.spec, filter.term, can)

/** The fields this person's bar draws. */
export const fieldsFor = (spec: ListFilterSpec, can: (permission: Permission) => boolean): readonly FilterField[] => spec.fields.filter((field) => mayFilter(field, can))

/** How many fields of the link this person cannot use (a right they lack, a field or a value the list does not know). */
export const unusable = (read: TermRead): number => read.refused.length + read.problems.length

// ---- the address -----------------------------------------------------------------------------------------------------------

interface Params {
  get(name: string): string | null
}

/** The bar's term of an address. */
export const termOfAddress = (params: Params | null | undefined, name: string = FILTER_TERM): string => params?.get(name)?.trim() ?? ''

/** A term that fits: a saved view and the API take at most so many characters, fields and values. */
export const fits = (term: string): boolean => term.length <= FILTER_LIMITS.term && parseTerm(term).problems.length === 0

/** An older single term of the address (`?party=`, `?due=overdue`) read into the bar's, unless the bar already asks that field. */
export function withOlder(spec: ListFilterSpec, term: string, older: Readonly<Record<string, string | null | undefined>>): string {
  let out = term
  for (const [key, value] of Object.entries(older)) {
    const field = spec.fields.find((entry) => entry.key === key)
    if (!value || !field || parseTerm(term).clauses.some((clause) => clause.key === key)) continue
    if (field.kind === 'choice') out = withAsk(out, key, { kind: 'choice', values: [value] })
    else if (field.kind === 'day') {
      const days = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.exec(value)
      if (days) {
        out = withAsk(out, key, { kind: 'day', words: [], from: days[1] ?? null, to: days[2] ?? null })
        continue
      }
      const word = value === 'overdue' ? 'late' : value
      if ((field.words as readonly string[]).includes(word)) out = withAsk(out, key, { kind: 'day', words: [word as DayWord], from: null, to: null })
    }
  }
  return out
}

/** An older pair of terms (`?from=&to=`) as one older value of a day field (`rules.older`): its two days, or null for none. */
export const olderWindow = (from: string | null | undefined, to: string | null | undefined): string | null => (from || to ? `${from ?? ''}..${to ?? ''}` : null)

/** A term without one of its fields. */
export const withoutField = (term: string, key: string): string => withAsk(term, key, null)

/** The values a choice field of a term picks (none: not asked). */
export const valuesIn = (spec: ListFilterSpec, term: string, key: string): readonly string[] => (readTerm(spec, term, () => true).asks.get(key) as ChoiceAsk | undefined)?.values ?? []

/** A list's own address, with the bar's term beside its older terms. */
interface BarAddress {
  readonly f: string
}
type KeysOf<Address, Value> = { [Key in keyof Address]-?: Address[Key] extends Value | undefined ? Key : never }[keyof Address] & string

/** The saved rows of a list (`?view=`) that are one state each ("Drafts"), its "every row", and the one it opens with. */
export interface StateViews<Address, Field extends string> {
  readonly key: KeysOf<Address, string>
  readonly field: Field
  /** view → the state it shows. A view that is not here and is not `all` or `base` (late, waiting …) filters beside the bar. */
  readonly states: Readonly<Record<string, string>>
  readonly all: string
  readonly base: string
  /** The view the list opens with, when it is another one than `base` and stands beside the bar ("My projects"): Clear goes back to it. */
  readonly opens?: string
  /** A view beside the bar → the states it can never show ("Late" holds no closed row): one of them picked in the bar looks in every row. */
  readonly excludes?: Readonly<Record<string, readonly string[]>>
  /** A view beside the bar → the field it speaks about ("Leather" is a kind): the field picked in the bar takes the view's place, and the view picked takes the field out of the bar. */
  readonly about?: Readonly<Record<string, Field>>
}

export interface BarRules<Address, Field extends string> {
  /** Fields whose ONE value stays an address key of its own, because the rest of the page reads it: `{ site: 'siteId' }`. */
  readonly single?: Readonly<Partial<Record<Field, KeysOf<Address, string | null>>>>
  readonly views?: StateViews<Address, Field>
  /** Other older single terms of the address, read into the bar; `cleared` takes them out of the address when the bar changes. */
  readonly older?: Readonly<Partial<Record<Field, (address: Address) => string | null | undefined>>>
  readonly cleared?: Partial<Address>
}

/**
 * The bar of a list that has an address of its own already: old links and saved views show in the bar, and a change of the bar
 * never leaves the older form beside the new one. A list without older terms needs none of this (its term is its `f`).
 */
export function addressBar<const Spec extends ListFilterSpec, Address extends BarAddress>(spec: Spec, rules: BarRules<Address, KeyOf<Spec>>) {
  const { views, cleared } = rules
  // Clear opens the list as it opens: a first view that IS one state would put that state back into the bar (Clear then does nothing).
  if (views && (views.states[views.base] || (views.opens && views.states[views.opens]))) throw new Error(`${spec.list}: the view the list opens with is not a state of its bar`)
  const single = Object.entries(rules.single ?? {}) as [string, KeysOf<Address, string | null>][]
  const older = Object.entries(rules.older ?? {}) as [string, (address: Address) => string | null | undefined][]
  const viewOf = (address: Address): string => (views ? (address[views.key] as string) : '')

  /** What the bar shows. */
  const term = (address: Address): string =>
    withOlder(spec, address.f, {
      ...Object.fromEntries(single.map(([field, key]) => [field, address[key] as string | null])),
      ...(views ? { [views.field]: views.states[viewOf(address)] ?? null } : {}),
      ...Object.fromEntries(older.map(([field, read]) => [field, read(address)])),
    })
  const ownKeys = (next: string): { out: Record<string, unknown>; f: string } => {
    let f = next
    const out: Record<string, unknown> = { ...cleared }
    for (const [field, key] of single) {
      const picked = valuesIn(spec, next, field)
      out[key] = picked.length === 1 ? picked[0]! : null
      if (picked.length === 1) f = withoutField(f, field)
    }
    return { out, f }
  }

  return {
    term,
    /**
     * The bar changed: the address terms that say the same. A state picked in the bar looks in every row, not only in the rows the
     * list opens with; ONE state is that state's own view (its tile is pressed); no state any more: the list as it opens.
     */
    change(address: Address, next: string): Partial<Address> {
      const { out, f: rest } = ownKeys(next)
      let f = rest
      if (views) {
        const view = viewOf(address)
        const picked = valuesIn(spec, next, views.field)
        const about = views.about?.[view]
        // Any kind of field: a view may speak about a day ("Overdue" is the due day), not only about a choice.
        const said = about !== undefined && readTerm(spec, next, () => true).asks.has(about)
        const beside = !said && view !== views.all && view !== views.base && views.states[view] === undefined && !picked.some((state) => views.excludes?.[view]?.includes(state))
        const own = picked.length === 1 ? Object.keys(views.states).find((name) => views.states[name] === picked[0]) : undefined
        if (!beside) {
          const had = valuesIn(spec, term(address), views.field).length > 0
          out[views.key] = own ?? (picked.length > 0 ? views.all : had || said ? (views.opens ?? views.base) : view)
          if (own) f = withoutField(f, views.field)
        }
      }
      return { ...out, f } as unknown as Partial<Address>
    },
    /** A tile or the Rows menu picks a view: the bar's state goes (two states at once would show no row). */
    view(address: Address, next: string): Partial<Address> {
      if (!views) return {}
      const about = views.about?.[next]
      if (about === undefined) return { [views.key]: next, f: withoutField(address.f, views.field) } as unknown as Partial<Address>
      const { out, f } = ownKeys([views.field, about].reduce(withoutField, term(address)))
      return { ...out, [views.key]: next, f } as unknown as Partial<Address>
    },
    /** What the tiles count under: every field of the bar but the state, which each tile picks itself (and the field its view speaks about). */
    counts(address: Address, view?: string): string | undefined {
      if (!views) return term(address) || undefined
      const about = view === undefined ? undefined : views.about?.[view]
      const f = withoutField(term(address), views.field)
      return (about === undefined ? f : withoutField(f, about)) || undefined
    },
  }
}

/** The rules of a bar (`addressBar`), without the list's own types. */
export interface AddressRules<Address> {
  term(address: Address): string
  change(address: Address, next: string): Partial<Address>
  view(address: Address, next: string): Partial<Address>
  counts(address: Address, view?: string): string | undefined
}

/** The bar of a page's second or third list: the same rules, its term in an address key of its own (`?f2=`, `?f3=`). */
export function barAt<Address extends BarAddress>(key: KeysOf<Address, string>, bar: AddressRules<Address>): AddressRules<Address> {
  const at = (address: Address): Address => ({ ...address, f: address[key] })
  const back = ({ f, ...rest }: Partial<Address>): Partial<Address> => ({ ...rest, ...(f === undefined ? {} : { [key]: f }) }) as unknown as Partial<Address>
  return {
    term: (address) => bar.term(at(address)),
    change: (address, next) => back(bar.change(at(address), next)),
    view: (address, next) => back(bar.view(at(address), next)),
    counts: (address, view) => bar.counts(at(address), view),
  }
}

// ---- what a person types ------------------------------------------------------------------------------------------------------

/** The boxes still half typed after the term moved from `was` to `now`: a field the term asks otherwise now gives its text up. */
export function stillTyped<Text>(typed: Readonly<Record<string, Text>>, was: string, now: string): Readonly<Record<string, Text>> {
  const asked = (term: string, key: string) => formatTerm(parseTerm(term).clauses.filter((clause) => clause.key === key))
  const gone = Object.keys(typed).filter((key) => asked(was, key) !== asked(now, key))
  return gone.length === 0 ? typed : Object.fromEntries(Object.entries(typed).filter(([key]) => !gone.includes(key)))
}

/** A from–to window as typed in the date boxes: null while a box holds half a year ("0202-12-01"). */
export function windowTyped(from: string, to: string): Pick<DayAsk, 'from' | 'to'> | null {
  const whole = (day: string) => day === '' || /^2[01]\d\d-\d\d-\d\d$/.test(day)
  if (!whole(from) || !whole(to)) return null
  return { from: from || null, to: to || null }
}

/** One bound as typed ("1.250,5", "1250.50"): its number, null when empty, undefined when it is not a number yet. */
function boundTyped(text: string, kind: RangeAsk['kind']): number | null | undefined {
  const plain = text.replace(/\s/g, '')
  if (plain === '') return null
  // The last sign is the decimal one; the others group the thousands. A number holds three decimals ("1,125" minutes), an amount never does: one sign in a number is always the decimal one.
  const at = Math.max(plain.lastIndexOf(','), plain.lastIndexOf('.'))
  const thousands = kind === 'amount' || /^\d+(\.\d{3}){2,}$|^\d+(,\d{3}){2,}$/.test(plain)
  const grouped = thousands && at >= 0 && plain.length - at - 1 === 3 && !/^0/.test(plain)
  const value = Number(at < 0 || grouped ? plain.replace(/[.,]/g, '') : `${plain.slice(0, at).replace(/[.,]/g, '')}.${plain.slice(at + 1)}`)
  if (!Number.isFinite(value) || value < 0 || value > 999_999_999) return undefined
  return kind === 'amount' ? Math.round(value * 100) : Math.round(value * 10_000) / 10_000
}

/** A min–max as typed (an amount in the currency's units → whole minor units); null while a box is not a number. */
export function rangeTyped(min: string, max: string, kind: RangeAsk['kind']): Pick<RangeAsk, 'min' | 'max'> | null {
  const [low, high] = [boundTyped(min, kind), boundTyped(max, kind)]
  return low === undefined || high === undefined ? null : { min: low, max: high }
}

/** A bound as its box shows it ("1250.5"; in Italian "1250,5"). */
export function boundText(value: number | null, kind: RangeAsk['kind'], comma: boolean): string {
  if (value === null) return ''
  const text = String(kind === 'amount' ? value / 100 : value)
  return comma ? text.replace('.', ',') : text
}

const SAID = ': '
/** The name of two date boxes with the days the list asks ("Due from – to: 5 Dec 2026 – 9 Dec 2026"), and the name alone again. */
export const withDays = (name: string, days: string | null): string => (days === null ? name : `${name}${SAID}${days}`)
export const withoutDays = (label: string): string => label.split(SAID)[0]!
/** "5 dic 2026": the month is a word, so nobody reads it as the 12th of May beside a box that writes 12/05. A day that is none yet (the browser's box takes a year of
 * six digits) stands as it was typed. */
export const dayInWords = (iso: string, locale: Locale): string =>
  Number.isNaN(Date.parse(`${iso}T12:00:00Z`)) ? iso : new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T12:00:00Z`))
