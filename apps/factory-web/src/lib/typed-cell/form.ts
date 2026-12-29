/**
 * A form of many fields over a record that others change too (the whole-form brother of ./field.ts). A new read of the record never throws away what
 * a person typed and did not save: the fields they changed stay, all the others follow the server. When somebody else changed the very field they are
 * changing, the first Save writes nothing and says what stands there now; the next Save writes theirs over it, or they take the other one's.
 * Their own save that comes back is no change of somebody else, also when the server wrote it another way ("abc" → "ABC"). Pure: no React here.
 */
export type SameField<T> = (field: keyof T & string, one: T, other: T) => boolean

/** The same words but for the spaces round them; lists and switches by what they hold. */
export function sameField<T extends object>(field: keyof T & string, one: T, other: T): boolean {
  const word = (value: unknown) => (typeof value === 'string' ? value.trim() : (JSON.stringify(value) ?? ''))
  return word(one[field]) === word(other[field])
}

/** One press of Save: what was sent, and what the server said then. */
interface Save<T> {
  readonly draft: T
  readonly over: T
}

export interface FormHand<T extends object> {
  draft(): T
  /** The person changes it. */
  types(draft: T): void
  /** The server says something new. */
  reads(fresh: T): void
  /** The fields both changed, which the person was not told yet. */
  both(): readonly (keyof T & string)[]
  /** Save is pressed: 'told' writes nothing (the page says what stands there now), 'write' sends it. */
  presses(only?: (field: keyof T & string) => boolean): 'told' | 'write'
  /** The answer to a save: taken, not taken, or a page that does not say. */
  answers(ok: boolean | undefined): void
  /** The person takes what the others wrote; the rest they typed stays. */
  takesTheirs(): void
  /** All of it back to what the server says. */
  discards(): void
}

export function formHand<T extends object>(says: T, seed?: T | null, same: SameField<T> = sameField): FormHand<T> {
  let server = says
  /** What the person knows of each field: what the server said when they began, or what they were told. */
  let known = says
  let draft = seed ?? says
  let sent: Save<T> | null = null
  /** A save that was taken: its fields are not "typed" any more, the next read brings them as the server wrote them. */
  let taken: Save<T> | null = null
  /** A save that was not taken: it may have arrived all the same, when only its answer was lost. */
  let unsure: Save<T> | null = null
  /** What was told and not answered yet. */
  let told: readonly (keyof T & string)[] = []
  /** Of the server's and of the person's: in a list by name (words by language) one adds a name or takes one away. */
  const fields = () => [...new Set([...Object.keys(server), ...Object.keys(draft)])] as (keyof T & string)[]
  const put = (into: T, field: keyof T & string, from: T) => {
    if (field in from) into[field] = from[field]
    else delete into[field]
  }
  /** The own save comes back, and the person typed on in this field since: also when they typed back what it said before. */
  const typedOn = (field: keyof T & string, fresh: T) => {
    return [sent, taken, unsure].some((own) => own !== null && !same(field, own.draft, own.over) && same(field, own.draft, fresh) && !same(field, own.draft, draft))
  }
  const both = () => fields().filter((field) => !same(field, known, draft) && !same(field, known, server) && !same(field, server, draft))
  /** The fields that this save changed and that are still what was sent. */
  const settles = (save: Save<T>) => {
    const out = { ...draft }
    for (const field of fields())
      if (!same(field, save.draft, save.over) && same(field, save.draft, draft)) {
        put(out, field, server)
        known = { ...known, [field]: server[field] }
      }
    draft = out
  }
  return {
    draft: () => draft,
    types: (next) => {
      draft = next
    },
    reads: (fresh) => {
      // The same said once more (a page that builds it at every drawing): nothing arrived, a save on its way is still on its way.
      if (fields().every((field) => JSON.stringify(server[field]) === JSON.stringify(fresh[field]))) return
      server = fresh
      const next = { ...fresh }
      for (const field of fields()) {
        if ((!same(field, known, draft) || typedOn(field, fresh)) && !same(field, fresh, draft)) {
          put(next, field, draft)
          // Their own save comes back while they already type on: no news.
          if ([sent, taken, unsure].some((own) => own !== null && same(field, own.draft, fresh))) known = { ...known, [field]: fresh[field] }
        } else known = { ...known, [field]: fresh[field] }
      }
      draft = next
      if (taken) settles(taken)
      taken = null
    },
    both,
    presses: (only = () => true) => {
      // Typed there and back to what they knew, while somebody else changed it: nothing was meant, so the other one's stands. Not at the key: it would come under
      // the typing hand.
      for (const field of fields())
        if (only(field) && same(field, known, draft) && !same(field, known, server)) {
          const next = { ...draft }
          put(next, field, server)
          draft = next
          known = { ...known, [field]: server[field] }
        }
      told = both().filter(only)
      if (told.length > 0) {
        const next = { ...known }
        for (const field of told) next[field] = server[field]
        known = next
        return 'told'
      }
      sent = { draft, over: server }
      return 'write'
    },
    answers: (ok) => {
      if (ok === true && sent) {
        if (sent.over !== server) settles(sent)
        else taken = sent
        unsure = null
      }
      if (ok === false) unsure = sent ?? unsure
      if (ok !== undefined) sent = null
    },
    takesTheirs: () => {
      const next = { ...draft }
      for (const field of told) put(next, field, server)
      draft = next
      told = []
    },
    discards: () => {
      known = server
      draft = server
      taken = unsure = null
      told = []
    },
  }
}

/** A draft as its answers: what belongs together (own, and how much) is one answer; a list by kind is one answer for each kind. */
export interface Answers<T> {
  readonly apart: (draft: T) => Record<string, unknown>
  readonly together: (answers: Record<string, unknown>) => T
}
export const byField = <T extends object>(): Answers<T> => ({ apart: (draft) => ({ ...draft }) as Record<string, unknown>, together: (answers) => answers as T })
/** The whole draft is one answer: "own" with its number, or "as every company". */
export const oneAnswer = <T extends object>(): Answers<T> => ({ apart: (draft) => ({ all: draft }), together: (answers) => answers.all as T })

/**
 * For a page that holds its draft itself: read again after a save that was not taken, what one typed stays and every answer nobody here touched follows. Kept
 * whole, the next Save would send the others' old values back with the newest version; taken anew, what was typed would be gone.
 */
export function rebased<T extends object>(began: T, typed: T, fresh: T, answers: Answers<T> = byField<T>()): T {
  const hand = formHand(answers.apart(began), answers.apart(typed))
  hand.reads(answers.apart(fresh))
  return answers.together(hand.draft())
}

/** The answers both changed, each to something else: the person's stands, and the page says what the other one is. */
export function bothChanged<T extends object>(began: T, typed: T, fresh: T, answers: Answers<T> = byField<T>()): string[] {
  const [then, mine, now] = [answers.apart(began), answers.apart(typed), answers.apart(fresh)]
  return Object.keys({ ...now, ...mine }).filter((key) => !sameField(key, then, now) && !sameField(key, mine, now) && !sameField(key, mine, then))
}
