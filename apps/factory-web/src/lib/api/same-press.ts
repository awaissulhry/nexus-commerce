/**
 * A press whose answer was lost, pressed again, is the same press. Nearly every save of the office takes a new id for each try; the server does an act once
 * for one id, so the second try after a lost answer was a second act for it: another mail, another credit note, or a refusal ("its state does not allow it")
 * for something that had gone well. Here the one client of all pages remembers: this very request got no answer, under this id. The same request again goes
 * under the same id, and the server tells what it did, or does it now.
 *
 * Never by itself: only when the person presses again. It is forgotten
 *   as soon as an answer comes, also a no
 *   when another act on the same record went through since: what it undid may be meant anew
 *   after half an hour, and when somebody signs in or out
 */
export const REMEMBERS_MS = 30 * 60_000
/** No page has so many open questions; the oldest goes. */
const AT_MOST = 60

interface Lost {
  readonly press: string
  readonly record: string | null
  readonly key: string
  readonly at: number
}

export interface Press {
  /** The id it goes under. */
  readonly key: string
  /** No answer came, or a server in trouble gave one: nobody knows. */
  readonly lost: () => void
  readonly answered: (wentThrough: boolean) => void
}

/** `/x/<id>/act`: up to its id; null: it names no record. */
const recordOf = (path: string): string | null => /^.*?\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/i.exec(path)?.[0] ?? null
const WHO = /\/(?:sign-in|sign-out)(?:\/|$)/

export class SamePress {
  private open: readonly Lost[] = []

  constructor(private readonly now: () => number = Date.now) {}

  /** `whole`: everything that makes the request this one: whose company, the method, the path, the question and the body. No id given: null, it has none. */
  readonly of = (path: string, whole: string, given: string | undefined): Press | null => {
    if (WHO.test(path)) this.open = []
    if (given === undefined) return null
    this.open = this.open.filter((one) => this.now() - one.at < REMEMBERS_MS)
    // Several like it may be open (three rows alike): each try takes one; its own id first.
    const mine = this.open.find((one) => one.press === whole && one.key === given) ?? this.open.find((one) => one.press === whole)
    if (mine) this.open = this.open.filter((one) => one !== mine)
    const key = mine?.key ?? given
    const record = recordOf(path)
    return {
      key,
      lost: () => {
        this.open = [...this.open, { press: whole, record, key, at: this.now() }].slice(-AT_MOST)
      },
      answered: (wentThrough) => {
        if (wentThrough && record !== null) this.open = this.open.filter((one) => one.record !== record)
      },
    }
  }
}
