/**
 * A press whose answer was lost, pressed again, is the same press. Nearly every save of the office takes a new id for each try; the server does an act once
 * for one id, so the second try after a lost answer was a second act for it: another mail, another credit note, or a refusal ("its state does not allow it")
 * for something that had gone well. Here the one client of all pages remembers: this very request got no answer, under this id. The same request again goes
 * under the same id, and the server tells what it did, or does it now.
 *
 * Never by itself: only when the person presses again. And only the person knows whether they mean the same or a second one just like it, so:
 *   the page's own will wins     an id made when a window was opened anew means a new act (`mayBe`)
 *   a state is only set           a switch, a list: set twice it is the same, so it is simply set again. The old answer could say "on" when somebody
 *                                turned it off since. Not when it names the version it was made for: then a second try would be refused
 *   the page says so             once, when the answer is good: "that press and this one count as one" (onSamePress, lib/undo/place.tsx)
 *
 * It is forgotten
 *   as soon as the server answers the act, also with a no. A no said before it looked (WAITS) is not that answer
 *   when another act on the same record went through since: what it undid may be meant anew. Also after an act that has nothing to do with it (the
 *   invoice's mail between two tries of its credit note): then the second try is a second act, as it always was
 *   after five minutes, and with the page: loaded anew, it remembers nothing
 *   not when the program heard only that the press arrived (./ask-done.ts): pressed again it is the same press. So when a colleague took it back meanwhile, the
 *   next press tells the old answer, says that it counted as one, and one more does it. A new act that nobody wanted would cost more
 *   when somebody signs in or out, also when the same person comes back: the page does not know who it is
 */
export const REMEMBERS_MS = 5 * 60_000
/** An id that was made for this very request, or in the breath after the lost answer. */
export const BREATH_MS = 1_000
/** No page has so many open questions; the oldest goes. */
const AT_MOST = 60

/**
 * When each id was made. In this page's memory only, never in the id itself: an id goes to the server and is kept there, and one report of the floor must
 * not say when it was written.
 */
const made = new Map<string, number>()
/** A page that draws makes many. */
const MADE_AT_MOST = 10_000
export function noteMade(id: string, at: number = Date.now()): string {
  made.set(id, at)
  if (made.size > MADE_AT_MOST) made.delete(made.keys().next().value!)
  return id
}
/** `<id>:announce` was made when its id was. */
const madeAt = (id: string): number | undefined => made.get(id) ?? made.get(id.slice(0, 36))

interface Lost {
  readonly press: string
  readonly record: string | null
  readonly key: string
  /** The id the page gave for it: pressed once more while the page still waits, it gives the same one. */
  readonly given: string
  /** When it was pressed first. */
  readonly since: number
  /** When its answer was lost, the last time. */
  readonly at: number
}

export interface Press {
  /** The id it goes under. */
  readonly key: string
  /** No answer came, or a server in trouble gave one: nobody knows. */
  readonly lost: () => void
  /** The program asked what was done (./ask-done.ts), and still nobody knows. The page hears of the loss only now. */
  readonly stillLost: () => void
  readonly answered: (status: number) => void
}

const ID = /^.*?\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/i
/** `/x/<id>/act`: up to its id. An address without one is a record itself when something is put there (`PUT /rules/order`); a POST names none: null. */
const recordOf = (method: string, path: string): string | null => {
  const address = path.split('?')[0]!
  return ID.exec(address)?.[0] ?? (method === 'POST' ? null : address)
}
/** `"version":3` in what is said, `?version=3` in the question. */
const VERSION = /"\w*version\w*":|[?&]\w*version\w*=/i
/** Somebody else may sit here now. */
export const SIGNS = /\/(?:sign-?in|sign-?out|invitations?\/accept|password\/(?:set|reset))(?:\/|$)/
/** "Sign in first", "not you", "not there", "too many": said before the act looked whether it had been done. */
const WAITS: ReadonlySet<number> = new Set([401, 403, 404, 408, 425, 429])
/** Sent by a page and not by a person: nobody pressed, so there is nothing to say. */
const QUIET = /\/(?:read|seen|unread)$/

const listeners = new Set<(since: number) => void>()
/** A second press counted as the first one: `since` is when that was. */
export function onSamePress(listener: (since: number) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export interface Pressed {
  readonly method: string
  readonly path: string
  /** Everything that makes the request this one: whose company, the method, the path, the question and the body. */
  readonly whole: string
  /** None: it has no id. */
  readonly given: string | undefined
  /** A question sent as a POST. */
  readonly asks?: boolean
}

export class SamePress {
  private open: readonly Lost[] = []
  /** Who sits here: one more with each sign-in or sign-out. */
  private who = 0

  constructor(private readonly now: () => number = Date.now) {}

  readonly of = ({ method, path, whole, given, asks }: Pressed): Press | null => {
    if (SIGNS.test(path)) {
      this.open = []
      this.who += 1
    }
    if (given === undefined) return null
    const pressed = this.now()
    this.open = this.open.filter((one) => pressed - one.at < REMEMBERS_MS)
    const sets = (method === 'PUT' || method === 'PATCH') && !VERSION.test(whole)
    // Several like it may be open (three rows alike): each try takes one; its own id first.
    const mine = this.open.find((one) => one.press === whole && (one.key === given || one.given === given)) ?? this.open.find((one) => one.press === whole && !sets && this.mayBe(given, one, pressed))
    if (mine) this.open = this.open.filter((one) => one !== mine)
    const key = mine?.key ?? given
    const record = recordOf(method, path)
    const who = this.who
    const keep = (one: Lost) => {
      if (who === this.who) this.open = [...this.open, one].slice(-AT_MOST)
    }
    return {
      key,
      lost: () => keep({ press: whole, record, key, given, since: mine?.since ?? pressed, at: this.now() }),
      // Its breath begins now: a page that takes a new id after every error takes it now. Not lost once more: who pressed meanwhile has taken it.
      stillLost: () => {
        this.open = this.open.map((one) => (one.key === key && one.press === whole ? { ...one, at: this.now() } : one))
      },
      answered: (status) => {
        // Asked a second later what was done, it was lost only for that second.
        this.open = this.open.filter((one) => one.key !== key || one.press !== whole)
        if (WAITS.has(status)) return void (mine && keep(mine))
        if (status >= 400) return
        if (record !== null) this.open = this.open.filter((one) => one.record !== record)
        if (mine && key !== given && method === 'POST' && !asks && !QUIET.test(path)) for (const listener of listeners) listener(mine.since)
      },
    }
  }

  /**
   * Whether an id the page gave leaves it open which press this is. Made for this very request: yes, the page has no will. Made in the breath after the lost
   * answer: yes, the page takes a new one after every error. Made by hand and not by newIdempotencyKey: always for the request. Else it was made when
   * something was opened or changed, and means a new act.
   */
  private mayBe(given: string, lost: Lost, pressed: number): boolean {
    const at = madeAt(given)
    return at === undefined || Math.abs(pressed - at) < BREATH_MS || (at >= lost.at && at - lost.at < BREATH_MS)
  }
}
