import { DomainError, type Issue } from '../../core/errors'
import { givenToOf, rowGives, type GiveRow, type PlacedBasket } from './hand'

/**
 * Sharing work out: baskets to one person or to several, in ONE press with ONE Undo (apps/factory-api production/dispatch/give-many.ts; the
 * office's Production pages and the team leader's phone). Pure.
 *
 *   all or nothing   one basket that cannot go stops the whole press: nothing is given, and the refusal names each such basket and why, so
 *                    the person changes that row and presses again
 *   TWICE            the same basket in two gives
 *   READY            it is ready to ship: nobody works on it any more
 *   DONE_HERE        its work at the step it stands at is reported already
 *   STOPPED          its work order takes no work (not released, closed)
 *   TAKEN            somebody has it now (given to them today, or they work on it), and the person who pressed did not say they saw that
 *                    (`passOn` names the baskets they saw with somebody, and with WHOM: those go on to the new person. With somebody
 *                    else by now, it is TAKEN: a list that was read a while ago never takes a basket from another person in silence)
 *   already          the person has it today already: nothing to do, said in the answer, no refusal
 */

export const SHARE_STOPS = ['TWICE', 'READY', 'DONE_HERE', 'STOPPED', 'TAKEN'] as const
export type ShareStop = (typeof SHARE_STOPS)[number]

/** The most people of one press. */
export const SHARE_PEOPLE_MAX = 30

export interface ShareGive {
  readonly workerId: string
  readonly bundleIds: readonly string[]
}

/** A basket named, where it stands, and whether it may be given there. */
export interface ShareBasket extends PlacedBasket {
  /** Its name, as the paper says it ("B-0402"). */
  readonly name: string
  readonly doneHere: boolean
  /** Its work order takes work now. */
  readonly live: boolean
}

export interface SharePlan {
  readonly stops: readonly { readonly bundleId: string; readonly name: string; readonly stop: ShareStop }[]
  /** Each person's baskets, by the step each stands at. */
  readonly gives: readonly { readonly workerId: string; readonly steps: ReadonlyMap<string, readonly string[]> }[]
  readonly already: readonly string[]
}

/** The baskets the page showed with somebody, each with that person; null: the page did not say who. */
export type SeenWith = ReadonlyMap<string, string | null>
export const seenWithOf = (passOn: readonly (string | { readonly bundleId: string; readonly workerId: string })[] | undefined): SeenWith => new Map((passOn ?? []).map((one) => (typeof one === 'string' ? [one, null] : [one.bundleId, one.workerId])))
const sawWith = (seen: SeenWith, bundleId: string, holder: string): boolean => {
  const with_ = seen.get(bundleId)
  return with_ !== undefined && (with_ === null || with_ === holder)
}

/**
 * What a press gives, or what stops it. `rows`: today's gives of the site; `working`: who works on each basket at its step now (another
 * person's open stretch), by basket.
 */
export function sharePlan(input: { readonly gives: readonly ShareGive[]; readonly baskets: ReadonlyMap<string, ShareBasket>; readonly rows: readonly GiveRow[]; readonly working: ReadonlyMap<string, string>; readonly passOn: SeenWith; /** Who a basket was given to before midnight, in the shift that still runs. */ readonly givenBefore?: ReadonlyMap<string, string> }): SharePlan {
  const stops: { bundleId: string; name: string; stop: ShareStop }[] = []
  const already: string[] = []
  const seen = new Set<string>()
  const givenTo = givenToOf(input.rows, [...input.baskets.values()])
  const gives = input.gives.map((give) => {
    const steps = new Map<string, string[]>()
    for (const bundleId of new Set(give.bundleIds)) {
      const basket = input.baskets.get(bundleId)!
      const stopped = (stop: ShareStop) => stops.push({ bundleId, name: basket.name, stop })
      if (seen.has(bundleId)) {
        stopped('TWICE')
        continue
      }
      seen.add(bundleId)
      if (basket.operationId === null) stopped('READY')
      else if (basket.doneHere) stopped('DONE_HERE')
      else if (!basket.live) stopped('STOPPED')
      else if (input.rows.some((row) => row.workerId === give.workerId && rowGives(row, basket))) already.push(bundleId)
      else {
        const holder = input.working.get(bundleId) ?? givenTo.get(bundleId) ?? input.givenBefore?.get(bundleId) ?? null
        if (holder !== null && holder !== give.workerId && !sawWith(input.passOn, bundleId, holder)) stopped('TAKEN')
        else steps.set(basket.operationId, [...(steps.get(basket.operationId) ?? []), bundleId])
      }
    }
    return { workerId: give.workerId, steps }
  })
  return { stops, gives, already }
}

const WORDS: Readonly<Record<ShareStop, { readonly en: string; readonly it: string }>> = Object.freeze({
  TWICE: { en: '{name} is there twice. Give it to one person.', it: '{name} c’è due volte. Dallo a una persona sola.' },
  READY: { en: '{name} is ready to ship. Nobody works on it any more.', it: '{name} è pronto da spedire. Non ci lavora più nessuno.' },
  DONE_HERE: { en: '{name}: the work here is done. Move it to its next department first.', it: '{name}: qui il lavoro è fatto. Prima spostalo al reparto dopo.' },
  STOPPED: { en: '{name}: its work order takes no work now.', it: '{name}: il suo ordine di lavoro ora non prende lavoro.' },
  TAKEN: { en: 'Somebody has {name} now.', it: 'Adesso {name} ce l’ha qualcuno.' },
})
export const shareStopWords = (stop: ShareStop, name: string): { readonly en: string; readonly it: string } => ({ en: WORDS[stop].en.replace('{name}', name), it: WORDS[stop].it.replace('{name}', name) })

/** The path of a stopped basket in the refusal: `basket/<STOP>/<bundleId>`; its `label` is the basket's name, its `words` say why. */
export const SHARE_ISSUE = 'basket/'

export function shareIssues(stops: SharePlan['stops']): Issue[] {
  return stops.map(({ bundleId, name, stop }) => {
    const words = shareStopWords(stop, name)
    return { path: `${SHARE_ISSUE}${stop}/${bundleId}`, message: words.en, label: name, words }
  })
}

/** The stopped baskets of a refusal, for a page that marks their rows; null: another refusal. */
export function shareStopsOf(issues: readonly Issue[] | undefined): { readonly bundleId: string; readonly name: string; readonly stop: ShareStop; readonly words: { readonly en: string; readonly it: string } }[] | null {
  const found = (issues ?? []).flatMap((issue) => {
    const [kind, stop, bundleId] = issue.path.split('/')
    return `${kind}/` === SHARE_ISSUE && bundleId && (SHARE_STOPS as readonly string[]).includes(stop ?? '') ? [{ bundleId, name: issue.label ?? '', stop: stop as ShareStop, words: issue.words ?? { en: issue.message, it: issue.message } }] : []
  })
  return found.length > 0 ? found : null
}

/** 409: nothing was given (the file's head). */
export class SharedOutStoppedError extends DomainError {
  override name = 'SharedOutStoppedError'
  constructor(stops: SharePlan['stops']) {
    super('conflict', shareIssues(stops)[0]?.message ?? 'One of the baskets cannot be given now.', shareIssues(stops))
  }
}
