import type { Locale } from '../../i18n/locales'
import { currencyPlaces, formatMoney } from '../../i18n/format'

/**
 * What waits for the customer's answer, as cards at the end of its chat, and what it just answered (some seconds with Undo). Pure: how a card reads.
 *
 * A person who sees no prices gets a card with an amount as `sum: null, hidden: true`: that there is a new price and who of theirs answers it. The server
 * leaves everything else of it out; nothing here can bring it back.
 */
export interface PartnerCard {
  readonly id: string
  readonly kind: 'DESIGN' | 'CHANGE' | 'PRICE' | 'DATE' | 'OTHER'
  /** How many questions its one answer is for. */
  readonly count: number
  readonly about: string | null
  readonly question: string | null
  readonly facts: readonly { readonly label: string; readonly value: string }[]
  readonly pictures: readonly PartnerCardPicture[]
  /** Pictures that are not shown here. */
  readonly more: number
  readonly sum: { readonly now: string; readonly before: string | null; readonly extra: boolean } | null
  /** An amount goes with it and the reader sees none. */
  readonly hidden: boolean
  readonly mine: boolean
  readonly who: readonly string[]
  readonly oneTap: boolean
}

/** A picture of a card as the page has it now: `src` null while it is read; `failed`: it could not be. */
export interface PartnerCardPicture {
  readonly id: string
  readonly name: string
  readonly src: string | null
  readonly failed: boolean
}

/**
 * What the card offers: YES, one press (every picture of it is on the screen); LOADS, that press rests until they are; LOOK, its window. A yes is never
 * offered for a picture that is not there: `broken`, the ones the browser could not draw.
 */
export function answerWayOf(card: Pick<PartnerCard, 'oneTap' | 'pictures'>, broken: ReadonlySet<string> = new Set()): 'YES' | 'LOADS' | 'LOOK' {
  if (!card.oneTap || card.pictures.some((picture) => picture.failed || broken.has(picture.id))) return 'LOOK'
  return card.pictures.every((picture) => picture.src !== null) ? 'YES' : 'LOADS'
}

/** What the person just answered, in words ("You said yes to 3 designs"), and until when Undo stands; `null`: it is on its way. */
export interface PartnerSaid {
  readonly id: string
  readonly words: string
  readonly until: number | null
  /** Undo is on its way, or it came too late (in words). */
  readonly busy?: boolean
  readonly problem?: string | null
}

export interface PartnerCards {
  readonly cards: readonly PartnerCard[]
  readonly said: PartnerSaid | null
  /** The card whose answer is on its way (its buttons rest). */
  readonly busy?: string | null
  readonly problem?: string | null
}

interface CardRead {
  readonly id: string
  readonly kind: PartnerCard['kind']
  readonly requests: readonly { readonly id: string }[]
  readonly about: { readonly it: string; readonly en: string } | null
  readonly question: string | null
  readonly facts: PartnerCard['facts']
  readonly pictures: readonly { readonly id: string; readonly originalName: string }[]
  readonly files: number
  readonly priced: boolean
  readonly money?: { readonly currency: string; readonly now: number; readonly before: number | null; readonly extra: boolean } | null | undefined
  readonly answers: 'YOU' | 'COLLEAGUE'
  readonly who: readonly string[]
  readonly oneTap: boolean
}

export function partnerCardOf(read: CardRead, locale: Locale, pictureOf: (fileId: string) => { readonly src: string | null; readonly failed: boolean } = () => ({ src: null, failed: false })): PartnerCard {
  // The server counts in the currency's smallest unit (cents).
  const money = (minor: number, currency: string) => formatMoney(minor / 10 ** currencyPlaces(currency), currency, locale)
  const sum = read.money ? { now: money(read.money.now, read.money.currency), before: read.money.before === null || read.money.before === read.money.now ? null : money(read.money.before, read.money.currency), extra: read.money.extra } : null
  return {
    id: read.id,
    kind: read.kind,
    count: read.requests.length,
    about: read.about?.[locale === 'it' ? 'it' : 'en'] ?? null,
    question: read.question,
    facts: read.facts,
    pictures: read.pictures.map((file) => ({ id: file.id, name: file.originalName, ...pictureOf(file.id) })),
    more: Math.max(0, read.files - read.pictures.length),
    sum,
    hidden: read.priced && sum === null && read.about === null,
    mine: read.answers === 'YOU',
    who: read.who,
    oneTap: read.oneTap,
  }
}
