import { tickPasses, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { DomainError, ForbiddenError, NotFoundError, ValidationError, wordsOfRefusal } from '@nexus/factory-domain/core/errors'
import type { PlannedLine } from '@nexus/factory-domain/sales/portal-ordering/office'
import type { SizeQuestion } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import { SIZE_NOT_NAMED } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { OPTION_NOT_PICKED, type OptionQuestion } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, StaleVersionError, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { officePeopleWho, officePeopleWhoEach } from '../../../platform/auth/who-may'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { ORDER_STOP_RIGHTS, type OrderStopCode } from '@nexus/factory-domain/sales/orders/order-stops'
import { serverClock } from '../../../core/time'
import { NAMES_MAX, setsPrices } from '../order-price/read'
import { confirmStops, leatherAhead, printStops, type Ahead } from './ahead'
import { askedWhenPriced, willWaitFor, type WillWait } from './will-wait'
import { assertMay } from '../orders/access'
import { PRICE_TO_FOLLOW } from '../orders/pricing'
import { usualDayFor } from '../orders/usual-day'
import { vatOnTopOf } from '../../pricing/on-basis'
import { quotePartyOf } from '../quotes/store'
import { lookAtConfirmIn, officeRequest, type ConfirmPrices, type SentAcceptBody } from '../portal-ordering/office'


/** The rollback of a look, carrying what the Confirm would have met. */
class LookAnswer extends Error {
  constructor(
    readonly checks: readonly CheckResult[],
    readonly sizes: readonly SizeQuestion[],
    readonly held: string | null,
    readonly ahead: readonly Ahead[] = [],
    readonly waits: readonly WillWait[] = [],
    readonly newAddresses: readonly AddressShown[] = [],
    readonly prices: ConfirmPrices | null = null,
    readonly lineAddresses: readonly { readonly seq: number; readonly addressId: string | null; readonly words: string }[] = [],
    readonly measured: readonly number[] = [],
    readonly heldIt: string | null = null,
    readonly choices: readonly OptionQuestion[] = [],
  ) {
    super('A look at the Confirm, rolled back.')
  }
}

/** The customer's rows in words of which a person sent a sheet of measures: that garment is made to measure, on a line of its own; nobody asked for it in those words. */
export const becomesMeasured = (planned: readonly PlannedLine[]): number[] => [...new Set(planned.filter((line) => line.kind !== 'MADE_TO_MEASURE' && line.people?.length === 1 && line.people[0]!.sheet === true).map((line) => line.requestSeq))]

/** The stops as the window asks them: a size at its line, each other stop by its tick or its words; the price is said, never asked. */
export function questionsOf(checks: readonly CheckResult[]): { readonly questions: { code: string; words: string; said?: { en: string; it: string }; answer: 'TICK' | 'WORDS' | 'STOP' }[]; readonly priceLater: boolean } {
  return {
    questions: checks.filter((check) => check.code !== SIZE_NOT_NAMED && check.code !== OPTION_NOT_PICKED && !(check.code === PRICE_TO_FOLLOW && check.overridable)).map((check) => ({ code: check.code, words: check.words, ...(check.said ? { said: { ...check.said } } : {}), answer: check.overridable ? (tickPasses(check.code) ? 'TICK' : 'WORDS') : 'STOP' })),
    priceLater: checks.some((check) => check.code === PRICE_TO_FOLLOW && check.overridable),
  }
}

/** The right that passes a stop, or that takes away what stops: a product that is not ready is made ready by who keeps the products. */
const rightOf = (code: string) => (code === 'STYLE_ARCHIVED' || code === 'COLOURWAY_NOT_ACTIVE' || code === 'SIZE_NOT_OFFERED' ? PRODUCT_STYLES_MANAGE : (ORDER_STOP_RIGHTS[code as OrderStopCode] ?? null))

/**
 * POST /sales/order-requests/:requestId/confirm/look — everything the Confirm would ask, BEFORE the press, for the same body: the Confirm's own
 * steps run in one transaction that is always rolled back (portal-ordering/office lookAtConfirmIn), so the window and the press never disagree.
 * It writes nothing: no product, no number, no history row, no event. A line that still lacks its product or its pieces is `held` in words (the
 * window asks it in its own fields); a price that is missing is a note with who sets it.
 */
export async function lookAtConfirm(caller: CommandCaller, requestId: string, body: SentAcceptBody) {
  const { context, row } = await officeRequest(caller, requestId)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  assertMay(context, ORDERS_MANAGE, scope, 'Order request')
  const met = await meetConfirm(caller, context, requestId, body)
  const { questions, priceLater } = questionsOf(met.checks)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    // What this person may not decide says who may.
    const rights = new Map(questions.flatMap((question) => { const right = question.answer === 'STOP' ? rightOf(question.code) : null; return right ? [[question.code, right] as const] : [] }))
    const deciders = rights.size > 0 ? await officePeopleWhoEach(client, context.tenantId, Object.fromEntries([...rights].map(([code, right]) => [code, (actor: Actor) => can(actor, right, scope)])), now) : {}
    const later = priceLater && !met.waits.some((wait) => wait.code === 'WAITS_YES') ? await askedWhenPriced(client, scope, context, now) : null
    return {
      usualDay: await usualDayFor(client, scope, now),
      sizes: met.sizes.map((size) => ({ ...size, sizes: [...size.sizes] })),
      choices: met.choices.map((choice) => ({ ...choice, group: { ...choice.group }, values: choice.values.map((value) => ({ id: value.id, name: { ...value.name } })) })),
      questions: questions.map((question) => (deciders[question.code] ? { ...question, who: deciders[question.code]!.slice(0, NAMES_MAX).map((person) => person.name) } : question)),
      notes: [
        ...(priceLater ? [{ code: 'PRICE_LATER' as const, who: (await officePeopleWho(client, context.tenantId, setsPrices(scope), now)).slice(0, NAMES_MAX).map((person) => person.name) }] : []),
        ...(later ? [later] : []),
        ...met.waits.map((wait) => ({ ...wait, who: [...wait.who] })),
        ...(met.measured.length > 0 ? [{ code: 'BECOMES_MEASURED' as const, who: [], seqs: [...met.measured] }] : []),
      ],
      newAddresses: met.newAddresses.map((address) => ({ ...address })),
      // A new one stands above the button already.
      lineAddresses: met.lineAddresses.flatMap(({ seq, addressId, words }) => (met.newAddresses.some((address) => address.id === addressId) ? [] : [{ seq, words }])),
      // What each line costs and where that comes from; the amounts only for who sees prices.
      prices: met.prices ? { currency: met.prices.currency, lines: met.prices.lines.map((line) => ({ ...line, price: asMoney('price', line.price) })), depositAmount: asMoney('price', met.prices.depositAmount) } : null,
      // A private customer pays VAT on top of each price that is typed here; for who sees prices.
      vatOnTop: seesPrices(actorOf(context)) ? vatOnTopOf(await quotePartyOf(client, row.partyId, now, row.companyId)) : null,
      held: met.held,
      heldIt: met.held === null ? null : met.heldIt,
      ahead: [...met.ahead],
    }
  })
}

async function meetConfirm(caller: CommandCaller, context: OfficeContext, requestId: string, body: SentAcceptBody): Promise<LookAnswer> {
  try {
    await command(caller, { name: 'portalOrdering.confirmLook', input: { requestId, ...body } }, async (tools) => {
      const met = await lookAtConfirmIn(tools, requestId, body.version, body)
      // Every stop at once, and what would stop the Print after it: nobody comes back for the next one.
      const stops = await confirmStops(tools.tx, met.current, met.held, met.problems)
      throw new LookAnswer(met.checks, met.sizeQuestions, stops[0]?.words ?? null, [...stops, ...(await printStops(tools.tx, met.current, tools.now)), ...(await leatherAhead(tools.tx, met.current, met.planned))], met.about ? await willWaitFor(tools.tx, met.about, context, tools.now) : [], met.newAddresses, met.prices, met.lineAddresses, becomesMeasured(met.planned), stops[0]?.words === met.held ? met.heldIt : (met.problems.find((problem) => problem.message === stops[0]?.words)?.words?.it ?? null), met.choices)
    })
  } catch (error) {
    if (error instanceof LookAnswer) return error
    if (error instanceof StaleVersionError || error instanceof NotFoundError || error instanceof ForbiddenError) throw error
    // What still holds it in words: a row without its product, its colour or its pieces, a body half filled.
    if (error instanceof ValidationError || error instanceof DomainError) return new LookAnswer([], [], error.message, [], [], [], null, [], [], wordsOfRefusal(error.message, error.words, error.issues)?.it ?? null)
    throw error
  }
  throw new Error('The look at the Confirm ended without its answer.')
}
