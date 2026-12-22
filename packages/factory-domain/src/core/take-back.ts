import { z } from 'zod'
import { bothWords, output } from './contracts'
import { DomainError, type Issue } from './errors'

/**
 * TAKING AN ACT BACK: the one shape of "what stands on it". An act that has a way back is taken back by one server command, reached by two
 * doors: "Undo" in the message right after the press (never a reason), and "Take back…" on the record later (a reason only when somebody
 * outside was told). Both stop at the same thing: something newer stands on the act (a shipment that left, an invoice that was issued).
 *
 *   each act       owns one pure function `…Stops(facts): StandsOn[]` in its own module; the read of the record and the command that takes
 *                  it back call the SAME one, so the button and the refusal never disagree
 *   the read       gives `takeBack: takeBackDoor({ offered, stands, asksReason })`
 *   the command    `refuseWhatStands(stands)` under its lock: 409 `conflict`, one issue `stands/<Type>/<id>` for each record, with its number
 *                  and the sentence in both languages
 *   a partner      a portal reader never gets the office's own list: `standsForPartner` keeps the records they may open, said with THEIR
 *                  number, and says one neutral sentence for anything else. The command then refuses with `refuseWhatPartnerSees`.
 *
 * Pure. A take-back is an act like any other: it writes its own audit row and event and deletes nothing.
 */

/** A text in both languages. */
export interface BothWords {
  readonly en: string
  readonly it: string
}

/** One newer record that stands on an act. */
export interface StandsOn {
  /** The record's type, as record links name it (`Shipment`, `WorkOrder`, `Invoice`). */
  readonly type: string
  readonly id: string
  /** Its number, as the reader knows it: "SH-12". */
  readonly label: string
  /** What happened, with the number in it and no full stop: "Shipment SH-12 left on 22 Dec" / "La spedizione SH-12 è partita il 22 dic". */
  readonly words: BothWords
  /** What to do first, when it is not "undo that first": "credit it first" / "prima emetti la nota di credito". */
  readonly first?: BothWords
}

/** The "Take back…" of a record, as its read answers it. */
export interface TakeBackDoor {
  /** The reader has the right (false: the page draws no button). */
  readonly offered: boolean
  /** Why it cannot be taken back now, in one sentence; null: it can. */
  readonly held: BothWords | null
  /** What stands on it, the one to undo first at the top. */
  readonly stands: readonly StandsOn[]
  /** Somebody outside was told: the window asks why. */
  readonly asksReason: boolean
}

export const TAKE_BACK_WORDS = Object.freeze({
  /** The end of a sentence about a record that has a way back itself. */
  undoFirst: Object.freeze({ en: 'undo that first', it: 'annulla prima quel passo' }),
  /** For a partner, when something they may not see stands on it. */
  ask: Object.freeze({ en: 'The factory works on it already: ask us.', it: 'La fabbrica ci sta già lavorando: chiedete a noi.' }),
}) satisfies Readonly<Record<string, BothWords>>

/** "Shipment SH-12 left on 22 Dec: undo that first." */
export function standsSentence(row: Pick<StandsOn, 'words' | 'first'>): BothWords {
  const first = row.first ?? TAKE_BACK_WORDS.undoFirst
  return { en: `${row.words.en}: ${first.en}.`, it: `${row.words.it}: ${first.it}.` }
}

/** The door of a record. `held`: a reason that is no record (a closed month); without it, the first record that stands on the act. */
export function takeBackDoor(input: { readonly offered: boolean; readonly stands: readonly StandsOn[]; readonly held?: BothWords | null; readonly asksReason?: boolean }): TakeBackDoor {
  const first = input.stands[0]
  return { offered: input.offered, held: input.held ?? (first ? standsSentence(first) : null), stands: input.stands, asksReason: input.asksReason ?? false }
}

const standsOut = output({ type: z.string(), id: z.string(), label: z.string(), words: bothWords(), first: bothWords().optional() })
const DOOR = output({ offered: z.boolean(), held: bothWords().nullable(), stands: z.array(standsOut), asksReason: z.boolean() })
/** The `takeBack` field of a record's answer. */
export const takeBackDoorOut = () => DOOR

// ---- the refusal ------------------------------------------------------------------------------------------------------------------

/** The issue path of a record that stands on the act: `stands/<Type>/<id>`. */
export const STANDS_ISSUE = 'stands/'

export const standsIssues = (stands: readonly StandsOn[]): Issue[] =>
  stands.map((row) => {
    const words = standsSentence(row)
    return { path: `${STANDS_ISSUE}${row.type}/${row.id}`, message: words.en, label: row.label, words }
  })

/**
 * The refusal of a take-back: 409 `conflict`; the first sentence is its message, each record is an issue. `held`: a sentence that names no
 * record and stands before them (a closed month; a partner who may not see what it is).
 */
export class StandsOnItError extends DomainError {
  override name = 'StandsOnItError'
  constructor(stands: readonly StandsOn[], held: BothWords | null = null) {
    const nameless = held ?? (stands.length === 0 ? TAKE_BACK_WORDS.ask : null)
    const issues = [...(nameless ? [{ path: `${STANDS_ISSUE}-`, message: nameless.en, words: nameless }] : []), ...standsIssues(stands)]
    super('conflict', issues[0]!.message, issues)
  }
}

/** In the take-back's command, under its lock: refuses when anything stands on the act. */
export function refuseWhatStands(stands: readonly StandsOn[]): void {
  if (stands.length > 0) throw new StandsOnItError(stands)
}

/** A record that stands on an act, as a page reads it from a refusal; `record` null: a sentence with nothing to open. */
export interface StandsSaid {
  readonly record: { readonly type: string; readonly id: string; readonly label: string } | null
  readonly words: BothWords
}

/** What a refusal says stands on the act (its issues as the API answered them); empty: not such a refusal. */
export function standsSaidOf(issues: readonly { readonly path?: unknown; readonly message?: string | undefined; readonly label?: string | undefined; readonly words?: BothWords | undefined }[]): StandsSaid[] {
  return issues.flatMap((issue): StandsSaid[] => {
    if (typeof issue.path !== 'string' || !issue.path.startsWith(STANDS_ISSUE)) return []
    const said = issue.message ?? ''
    const words = issue.words ?? { en: said, it: said }
    const [, type, id] = issue.path.split('/')
    return [{ record: type && id ? { type, id, label: issue.label ?? '' } : null, words }]
  })
}

// ---- a partner in the portal (the brand wall) ---------------------------------------------------------------------------------------

/** A record as a partner reads it: their own number and words, never the office's. */
export interface PartnerStands extends Pick<StandsOn, 'label' | 'words' | 'first'> {
  /** The partner holds a paper with this very number (an invoice, a delivery note): the office's number may be said. */
  readonly theirPaper?: true
}

export interface PartnerSees {
  readonly stands: readonly StandsOn[]
  readonly held: BothWords | null
}

/**
 * What stands on a partner's act, as that partner may read it. `own` answers for each record how the partner reads it ("#12",
 * "Shipment 2 of 3"), or null when they may not open it: another company's record, or one the portal never shows (a work order). It must be
 * asked with the reader's own scope. Anything they may not open is left out of `stands` and only makes `held` the neutral sentence: no
 * number, no type, no count of it leaves the server. A sentence that still holds the office's own number is treated the same way, unless
 * it is the number of a paper the partner holds.
 */
export function standsForPartner(stands: readonly StandsOn[], own: (row: StandsOn) => PartnerStands | null): PartnerSees {
  const seen: StandsOn[] = []
  let hidden = false
  for (const row of stands) {
    const said = own(row)
    if (!said || (!said.theirPaper && names(said, row.label))) {
      hidden = true
      continue
    }
    seen.push({ type: row.type, id: row.id, label: said.label, words: said.words, ...(said.first ? { first: said.first } : {}) })
  }
  return { stands: seen, held: hidden ? TAKE_BACK_WORDS.ask : seen[0] ? standsSentence(seen[0]) : null }
}

/** Whether what a partner would read names the office's number. */
const names = (said: PartnerStands, office: string): boolean =>
  office !== '' && [said.label, said.words.en, said.words.it, said.first?.en ?? '', said.first?.it ?? ''].some((text) => text.includes(office))

/** In a partner's take-back: refuses with what they may read, and only that; nothing stands on it: nothing. */
export function refuseWhatPartnerSees(seen: PartnerSees): void {
  if (seen.held) throw new StandsOnItError(seen.stands, seen.held === TAKE_BACK_WORDS.ask ? seen.held : null)
}
