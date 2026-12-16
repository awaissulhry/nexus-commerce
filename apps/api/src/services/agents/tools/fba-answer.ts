/**
 * Claude tools for fulfilment, PR 2 and 3 (plan docs/fulfillment-redesign/mcp-tools, Owner 2026-12-15) — how a page's
 * answer (FBA, supply, stock) is handed to Claude. The numbers are the page's own (the same service); only three things change:
 *
 *   money   a person without the fees right sees no amount. call-tool.ts strips the money KEYS (FBA_MONEY); here the two
 *           places a key cannot hide: an amount inside a sentence ("€86.40 over the limit"), and a limit check, an
 *           exception or a fix whose `value` / `limit` / `to` is euro cents.
 *   people  the rows keep an actor as an e-mail or a user id. Claude gets the display name, or "a person in Nexus"; a
 *           program keeps its word ("automation:<rule id>" → "automation").
 *   files   photo, label and PDF links are left out: they are for the page.
 */
import { FBA_AUTO_MONEY_KEYS } from '@nexus/shared/fba-limits'
import { FIELDS } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import type { FieldPermission, ToolContext } from '../tool-types.js'
import { personNames } from '../../fba-inbound/person-names.js'

const fees = FIELDS.financialsFeesView
const costs = FIELDS.financialsCostsView
/** Every money key of the FBA answers → the right that shows it (a tool's `restrictedFields`). */
export const FBA_MONEY: Readonly<Record<string, FieldPermission>> = Object.freeze({
  ...Object.fromEntries([
    'amountCents', 'amazonFeeCents', 'amazonFeeStopCents', 'boxContentCents', 'carrierCents', 'cents', 'costs', 'declaredValueCents',
    'diffCents', 'discounts', 'estimateCents', 'expectCents', 'feeCents', 'fees', 'itemLabelCents', 'largestSendCents', 'leftCents', 'money',
    'monthEurCents', 'monthLimitCents', 'monthMaxCents', 'monthToDateCents', 'monthUsedCents', 'openBookingsCents', 'placementFees', 'prepCents',
    'priceCents', 'quote', 'quotedCents', 'refundCents', 'sendEurCents', 'settledCents', 'spentSinceRunCents',
    'toleranceCents', 'totalCents', 'usedCents',
  ].map((key) => [key, fees])),
  ...Object.fromEntries(['expectedCents', 'reimbursedCents', 'totalCostPrice', 'unitValueCents'].map((key) => [key, costs])),
})
/** The limit checks and exceptions whose `value` and `limit` are euro cents. */
const MONEY_CHECKS = new Set(['EUR_PER_SEND', 'EUR_PER_MONTH', 'AMAZON_FEE', 'AMAZON_FEE_NONZERO'])

const LINKS = new Set(['imageUrl', 'thumbnailUrl', 'url', 'href'])
/** A key that names who did something: decidedBy, bookedByActor, by, person, who, actor … (never bookedByName: already a name). */
const ACTOR = /^(by|person|who|actor|\w+By|\w+ByActor)$/
const EMAIL = /[^\s<>(),;:"']+@[^\s<>(),;:"']+\.[^\s<>(),;:"'.]+/g
/** €86.40 (every sentence: euros()), and the notes of an automatic order run: "costEur=8640c", "8640c EUR / 9100c supplier". */
const AMOUNT = /[−-]?€\s?\d[\d,]*(?:\.\d+)?|(?<=\bcost(?:Eur|Supplier)=)-?\d+c\b|-?\b\d+c (?:EUR|supplier)\b/g
const SOMEONE = 'a person in Nexus'

const plain = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function actorsIn(value: unknown, out: Set<string>): Set<string> {
  if (typeof value === 'string') for (const email of value.match(EMAIL) ?? []) out.add(email)
  else if (Array.isArray(value)) for (const item of value) actorsIn(item, out)
  else if (plain(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (ACTOR.test(key) && typeof item === 'string') out.add(item)
      actorsIn(item, out)
    }
  }
  return out
}

/** "user:<id>" is the person <id>. */
const personKey = (actor: string) => actor.trim().replace(/^user:/, '')

/**
 * The page's answer as Claude may read it. Writes nothing; one read for the names. `amounts`: every right a person needs
 * to see an amount inside a sentence (fees for FBA; the supply pages speak of costs too).
 */
export async function forClaude<T>(value: T, ctx: Pick<ToolContext, 'can'>, amounts: readonly FieldPermission[] = [fees]): Promise<T> {
  const names = await personNames(prisma, [...actorsIn(value, new Set())].map(personKey))
  const money = amounts.every((right) => ctx.can(right))
  const who = (actor: string): string => {
    if (actor === 'auto' || actor.startsWith('auto:')) return 'Auto'
    const name = names.get(personKey(actor))
    if (name) return name
    // A program ("automation:<rule id>") is its word. A word (AUTO, PERSON, amazon, you) stands, and so does a name the
    // page put there already ("José Núñez 2"); an id or an e-mail without a display name does not.
    const program = /^(?!user:)([a-z][a-z-]*):/.exec(actor)?.[1]
    if (program) return program
    return /^[A-Za-z][A-Za-z -]{0,40}$/.test(actor) || (/[^\x21-\x7e]/.test(actor) && !actor.includes('@')) ? actor : SOMEONE
  }
  const text = (raw: string): string => {
    const named = raw.replace(EMAIL, (email) => names.get(email) ?? SOMEONE)
    return money ? named : named.replace(AMOUNT, '(amount hidden)')
  }
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return text(node)
    if (Array.isArray(node)) return node.map(walk)
    if (!plain(node)) return node
    const hideCheck = !money && typeof node.code === 'string' && MONEY_CHECKS.has(node.code)
    // The fix "Raise the limit": its new value (`to`) is euro cents for a money limit.
    const hideRaise = !money && (FBA_AUTO_MONEY_KEYS as readonly unknown[]).includes(node.limitKey)
    return Object.fromEntries(Object.entries(node).flatMap(([key, item]) => {
      if (LINKS.has(key) || (hideCheck && (key === 'value' || key === 'limit')) || (hideRaise && key === 'to')) return []
      return [[key, ACTOR.test(key) && typeof item === 'string' ? who(item) : walk(item)]]
    }))
  }
  return walk(value) as T
}
