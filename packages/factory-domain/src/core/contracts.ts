import { z } from 'zod'
import { ERROR_CODES } from './errors'
import { isCurrencyCode, fitsDecimal, isMinorUnits, QUANTITY, UNIT_PRICE } from './money'
import { isBusinessDate, parseInstant } from './time'
import { OVERRIDE_CODE, OVERRIDE_CODES_MAX, OVERRIDE_REASON, overrideInputIssues } from './overrides'

/**
 * Contract helpers (plan A1 D2): the zod schemas the API validates requests and shapes responses with, and the web's
 * typed client reads. A module's contracts live in `src/<module>/contracts.ts` and use these building blocks.
 *
 *   input(shape)    a request body or query: unknown keys are refused (a typo never passes silently)
 *   output(shape)   a response: unknown keys are stripped on the way out (A1 §3.2 step 5)
 *
 * Money fields marked with a grain (cost, margin, price, wages) come with the roles step; until then a contract has
 * no money field.
 */

/*
 * owr-b-46 (GOLIVE: the API held ~1.9 GB at rest): each helper below returns ONE schema made once here, not a new one per call. A zod 4
 * schema object carries its own methods (~9-13 KB each), and the contracts call these helpers ~20 000 times. Sharing is safe: a zod schema
 * never changes after it is made — `.optional()`, `.nullable()`, `.describe()`, `.meta()` return a NEW wrapper and leave the shared one as it
 * is (and no code registers one of these in a zod registry). Measured: build/notes/owr-b-46-heap-plan.md.
 */

const ID = z.uuid()
/** A record id: a UUID (the app makes UUIDv7, `newId()`). */
export const id = () => ID

const BUSINESS_DATE = z.string().refine(isBusinessDate, { message: 'Expected a calendar day written YYYY-MM-DD.' })
/** A calendar day `YYYY-MM-DD` in the company's time zone (`core/time`). */
export const businessDate = () => BUSINESS_DATE

const INSTANT = z.string().refine((value) => parseInstant(value) !== null, { message: 'Expected an ISO 8601 time with a zone.' })
/** An instant: ISO 8601 with its zone (Z or ±hh:mm). Responses always send UTC with milliseconds (`toUtcIso`). */
export const instant = () => INSTANT

const CURRENCY = z.string().refine(isCurrencyCode, { message: 'Expected an ISO 4217 currency code.' })
export const currency = () => CURRENCY

const AMOUNT_MINOR = z.number().refine(isMinorUnits, { message: 'Expected an integer amount in minor units.' })
/** An amount in minor units (an integer in PostgreSQL's Int range). */
export const amountMinor = () => AMOUNT_MINOR

const UNIT_PRICE_TEXT = z.string().refine((value) => fitsDecimal(value, UNIT_PRICE.precision, UNIT_PRICE.scale), {
  message: 'Expected a decimal string with at most 12 digits before and 6 after the dot.',
})
/** A unit price or unit cost as a decimal string, Decimal(18,6). */
export const unitPrice = () => UNIT_PRICE_TEXT

const QUANTITY_TEXT = z.string().refine((value) => fitsDecimal(value, QUANTITY.precision, QUANTITY.scale), {
  message: 'Expected a decimal string with at most 14 digits before and 4 after the dot.',
})
/** A quantity as a decimal string, Decimal(18,4). */
export const quantity = () => QUANTITY_TEXT

// owr-b-61 (the override kit): "Do it anyway…" — the codes it passes and a reason (≥ 3 characters, trimmed); the reason may be left out
// when a tick passes every code, and `ticked` names the ticked ones beside others that have words (core/overrides.ts OVERRIDE_TICK_CODES).
const OVERRIDE_CODES = z.array(z.string().regex(OVERRIDE_CODE)).max(OVERRIDE_CODES_MAX)
const OVERRIDE = z
  .strictObject({
    reason: z.string().trim().max(OVERRIDE_REASON.max).default(''),
    codes: OVERRIDE_CODES.min(1),
    ticked: OVERRIDE_CODES.optional(),
  })
  .superRefine((value, ctx) => {
    for (const issue of overrideInputIssues(value)) ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message })
  })
/** A command's `override` field (optional on the command's input: `override: overrideField().optional()`). */
export const overrideField = () => OVERRIDE

/** A request body or query: unknown keys are refused. */
export const input = <Shape extends z.ZodRawShape>(shape: Shape) => z.strictObject(shape)

/** A response: unknown keys are stripped. */
export const output = <Shape extends z.ZodRawShape>(shape: Shape) => z.object(shape)

const BOTH = z.object({ en: z.string(), it: z.string() })
/** A text in both languages of the office and the portal (`{ en, it }`). */
export const bothWords = () => BOTH

/** The body of every error answer. */
export const errorBody = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    /** The message in both languages, where the server has it in both. */
    words: BOTH.optional(),
    requestId: z.string(),
    // `label`, `words`: what stands on a taken-back act, by its number and in both languages (core/take-back.ts); absent elsewhere.
    issues: z.array(z.object({ path: z.string(), message: z.string(), label: z.string().optional(), words: BOTH.optional() })).optional(),
  }),
})
export type ErrorBody = z.infer<typeof errorBody>

/** What one route accepts and answers. Every response status the route sends has a schema. */
export interface RouteContract {
  readonly params?: z.ZodType
  readonly querystring?: z.ZodType
  readonly body?: z.ZodType
  readonly headers?: z.ZodType
  readonly response: Readonly<Record<number, z.ZodType>>
}

/** Declares a contract (identity, for the types). */
export const defineContract = <Contract extends RouteContract>(contract: Contract): Contract => contract

/** `GET /health`: the process is up. `time` is the server's clock (UTC), for devices that check their own. */
export const healthContract = defineContract({
  response: { 200: output({ status: z.literal('ok'), time: instant() }) },
})

/** The state of one dependency in `GET /ready`. */
export const readinessState = z.enum(['ok', 'failed', 'not_configured'])

const readyBody = output({
  status: z.enum(['ready', 'not_ready']),
  checks: output({ database: readinessState, redis: readinessState }),
})

/** `GET /ready`: 200 when the database and Redis answer, 503 otherwise (no error detail; that goes to the log). */
export const readyContract = defineContract({ response: { 200: readyBody, 503: readyBody } })
