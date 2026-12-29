/**
 * Returns › Rules — one page for what the old pages Policies and Automation held. The table writes `ReturnPolicy` of the channel (the
 * row "all markets, all products"), the rest `ReturnException` and `ReturnSettings`. rules.ts reads the same rows for every step, so
 * what stands here is what happens.
 *
 * LOCKS: what the channel or the law decides, in one sentence, never a value a person can change. "Yes", "label", "money" and "note"
 * by itself start OFF. Every save answers with `undo`: the body that puts the old value back.
 *
 * SWITCHED OFF: the database keeps ONE row for a whole channel, on or off (ReturnPolicy_scope_uniq). One that was switched off on
 * the old page is named here with its values, its column shows the start rules that count, and it changes only after it is on again.
 */
import type { Prisma } from '@prisma/client'
import { canOf, GRADES, OUR_FAULT, PLACES, REASON_IDS, REASONS, RULE_COLUMNS, RULE_LINES, SWAP_LEAVES, TEXT_KINDS, TEXT_LANGUAGES, type ReasonId, type ReturnRules, type ReturnTextKind, type RuleCell, type RuleColumn, type RuleLine, type RuleText, type TryAnswer } from '@nexus/shared/returns'
import { languageName } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { countryName } from '../../numbers/vat.js'
import { readProducts } from '../../numbers/products.js'
import type { ReturnWho } from '../return-actions.service.js'
import { addressList, readAddress, storedAddresses } from './address.js'
import { RETURN_SWITCH, returnActionsOn } from './channel-steps.js'
import { labelsAreReal, no, type Answer } from './decide.js'
import { euros, returnLabelsHeld, ruleAwake, SELF_LABEL_MAX_CENTS } from '../label-lock.js'
import { START_TEXTS, TEXT_FIELDS, type NoteLanguage } from './note.js'
import { isKnownWord, reasonKey, reasonOf, reasonWord } from './reasons.js'
import { returnTabs } from './read.js'
import { deskContext } from './facts.js'
import { cash, dayWords } from './steps.js'
import { daysOfRequest, feeAllowed, feeOf, gradeRules, LAW_DAYS, ruleBook, whyNotByItself, type RuleBook } from './rules.js'

const DAY = 86_400_000
const CHANNEL_OF: Record<RuleColumn, string> = { AMAZON: 'AMAZON', AMAZON_SHIPS: 'AMAZON', EBAY: 'EBAY', SHOPIFY: 'SHOPIFY', ETSY: 'ETSY' }
const HAND = 'by hand'
/** What nobody here can decide. */
const LOCKS: Record<RuleLine, Partial<Record<RuleColumn, string>>> = {
  days: { AMAZON: '30, clothing', AMAZON_SHIPS: '30, clothing' }, whoPays: { AMAZON: 'Amazon says', AMAZON_SHIPS: 'Amazon' },
  ourFault: { AMAZON: 'We pay', AMAZON_SHIPS: 'Amazon', EBAY: 'We pay', SHOPIFY: 'We pay', ETSY: 'We pay' },
  autoYes: { AMAZON: 'Amazon does it', AMAZON_SHIPS: 'Amazon', ETSY: HAND }, lookFirst: { AMAZON: 'Amazon does it', AMAZON_SHIPS: 'Amazon', ETSY: HAND }, autoLabel: { AMAZON: 'Amazon does it', AMAZON_SHIPS: 'Amazon', EBAY: 'on eBay', ETSY: 'copy and send' },
  keepIt: { AMAZON: 'in Seller Central', AMAZON_SHIPS: 'in Seller Central', EBAY: 'offer it on eBay', ETSY: HAND }, payAfter: { AMAZON: 'in Seller Central', AMAZON_SHIPS: 'Amazon', ETSY: 'on Etsy' }, moneyBack: { AMAZON_SHIPS: 'Amazon' },
  fee: { AMAZON: 'not allowed', AMAZON_SHIPS: 'Amazon', EBAY: 'not allowed' }, note: { AMAZON: 'not allowed', AMAZON_SHIPS: 'not allowed', ETSY: 'copy only' },
  swapFree: { AMAZON: 'Amazon has no swap', AMAZON_SHIPS: 'Amazon has no swap' }, swapLeaves: { AMAZON: 'Amazon has no swap', AMAZON_SHIPS: 'Amazon has no swap' },
}
const option = (value: string | number, label: string) => ({ value, label })
const CHOICES: Partial<Record<RuleLine, Array<{ value: string | number; label: string }>>> = {
  days: [14, 30, 45, 60, 90, 100].map((n) => option(n, `${n} days`)), whoPays: [option('BUYER', 'The buyer'), option('US', 'We pay')], keepIt: [option(0, 'never'), ...[500, 1000, 1500, 2000, 2500].map((c) => option(c, `up to €${c / 100}`))],
  lookFirst: [option(0, 'never'), ...[5000, 10_000, 15_000, 20_000, 30_000, 50_000].map((c) => option(c, `from €${c / 100}`))], moneyBack: [3, 5, 7, 10, LAW_DAYS].map((n) => option(n, `${n} days`)),
  payAfter: [option('ASK', 'Ask me'), option('SELF', 'By itself')], fee: [0, 5, 10, 15, 20].map((n) => option(n, `${n} %`)), swapFree: [option(1, 'We pay'), option(0, 'The buyer')], swapLeaves: Object.entries(SWAP_LEAVES).map(([id, words]) => option(id, words)),
}
/** The field of `ReturnPolicy` behind a line, and how a value of the page becomes one; undefined = not a value of this line. */
const FIELD: Record<Exclude<RuleLine, 'ourFault'>, { field: string; read: (rule: ReturnType<RuleBook['base']>) => string | number | boolean; write: (v: unknown) => unknown }> = {
  days: { field: 'windowDays', read: (r) => r.windowDays, write: (v) => (Number.isInteger(v) && (v as number) >= LAW_DAYS && (v as number) <= 365 ? v : undefined) },
  whoPays: { field: 'whoPaysBack', read: (r) => r.whoPaysBack, write: (v) => (v === 'US' || v === 'BUYER' ? v : undefined) },
  autoYes: { field: 'autoYes', read: (r) => r.autoYes, write: (v) => (typeof v === 'boolean' ? v : undefined) }, autoLabel: { field: 'autoLabel', read: (r) => r.autoLabel, write: (v) => (typeof v === 'boolean' ? v : undefined) },
  keepIt: { field: 'keepItMaxCents', read: (r) => r.keepItMaxCents, write: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000 ? v : undefined) },
  // "Never" is an empty column: a limit of 0 would stop every return.
  lookFirst: { field: 'highValueThresholdCents', read: (r) => r.highValueCents ?? 0, write: (v) => (v === 0 ? null : Number.isInteger(v) && (v as number) > 0 && (v as number) <= 10_000_000 ? v : undefined) },
  moneyBack: { field: 'refundDeadlineDays', read: (r) => r.refundDays, write: (v) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= LAW_DAYS ? v : undefined) },
  payAfter: { field: 'payAfterCheck', read: (r) => r.payAfterCheck, write: (v) => (v === 'ASK' || v === 'SELF' ? v : undefined) }, fee: { field: 'restockingFeePct', read: (r) => r.feePercent, write: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 50 ? v : undefined) },
  note: { field: 'noteOnArrival', read: (r) => r.noteOnArrival, write: (v) => (typeof v === 'boolean' ? v : undefined) },
  swapFree: { field: 'swapFree', read: (r) => (r.swapFree ? 1 : 0), write: (v) => (v === true || v === 1 ? true : v === false || v === 0 ? false : undefined) }, swapLeaves: { field: 'swapLeaves', read: (r) => r.swapLeaves, write: (v) => (typeof v === 'string' && v in SWAP_LEAVES ? v : undefined) },
}
const COLUMNS = Object.keys(RULE_COLUMNS) as RuleColumn[]
const LINES = Object.keys(RULE_LINES) as RuleLine[]

/** Something starts by itself only where Nexus may talk to the channel. */
function heldCell(line: RuleLine, column: RuleColumn): string | undefined {
  if (line === 'autoYes' && !returnActionsOn(CHANNEL_OF[column])) return `Nexus may not talk to ${canOf(CHANNEL_OF[column]).page} about returns yet.`
  if (line === 'autoLabel') return returnLabelsHeld() ?? (labelsAreReal() ? undefined : 'Only test labels are made here.')
  return undefined
}
const OFF_WORDS = 'Your rules here are switched off.'
const policyWords = (p: { windowDays: number; restockingFeePct: unknown }) => `${p.windowDays} days${Number(p.restockingFeePct) ? ` · ${Number(p.restockingFeePct)} % fee` : ''}`
function cellOf(line: RuleLine, column: RuleColumn, book: RuleBook): RuleCell {
  const lock = LOCKS[line][column]
  const unused = line === 'fee' && column !== 'AMAZON_SHIPS' ? book.unusedFees[CHANNEL_OF[column]] : undefined
  if (lock || line === 'ourFault') return { lock: `${lock ?? 'We pay'}${unused ? `, so the ${unused} % of the old page are not taken` : ''}` }
  const value = FIELD[line].read(book.base(CHANNEL_OF[column]))
  const choices = CHOICES[line]
  const held = book.off.some((p) => p.channel === CHANNEL_OF[column]) ? OFF_WORDS : heldCell(line, column)
  // A value of before that is in no list stays, and can be seen.
  return { value, ...(choices ? { choices: choices.some((c) => c.value === value) ? choices : [option(value as number, line === 'days' || line === 'moneyBack' ? `${value} days` : line === 'fee' ? `${value} %` : `${line === 'lookFirst' ? 'from' : 'up to'} ${cash({ cents: Number(value), currency: 'EUR' })}`), ...choices] } : {}), ...(held ? { held } : {}), ...(line === 'autoLabel' && !held ? { note: book.sleeping.includes(CHANNEL_OF[column]) ? 'It was on before. It sleeps until an owner switches it on again.' : undefined, asks: `Nexus then buys a label each time it says yes by itself. You pay each label, at most ${euros(SELF_LABEL_MAX_CENTS)}. A dearer one waits for you.` } : {}) }
}

/** The usual words of the channels, only to read (seen in the channels' lists on 24 December 2026; not all of them). */
const USUAL: Record<ReasonId, [amazon: string, ebay: string, shopify: string]> = {
  small: ['Too small', 'Does not fit', 'Size was too small'], large: ['Too large', 'Does not fit', 'Size was too large'], fit: ['–', 'Does not fit', '–'], mind: ['No longer needed', 'Changed my mind', 'Unwanted'], colour: ['–', '–', 'Colour'], quality: ['Not as described', 'Not as described', 'Not as described'],
  broken: ['Damaged by carrier', 'Arrived damaged', 'Damaged'], defect: ['Defective', 'Does not work', 'Defective'], wrong: ['Wrong item', 'Wrong item sent', 'Wrong item'], late: ['Missed the day', 'Arrived late', '–'], other: ['–', 'Other', 'Other'], none: ['No reason given', '–', 'Unknown'],
}
const list = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 80)))].slice(0, 50) : [])
const dateOf = (v: unknown): Date | null | undefined => { if (v === null || v === undefined || v === '') return null; const at = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(`${v.slice(0, 10)}T00:00:00Z`) : null; return at && !Number.isNaN(at.getTime()) ? at : undefined }
const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null

type Exception = RuleBook['exceptions'][number]
/** "Back until 31 January · eBay, Shopify". */
export function exceptionWords(e: Exception): string {
  const day = (d: Date) => dayWords(d, 'UTC').replace(/^\w+ /, '')
  return [
    e.notTaken && 'Not taken back', e.askFirst && 'A person looks first', e.backUntil && `Back until ${day(e.backUntil)}`, e.windowDays !== null && `${e.windowDays} days`, e.feePercent !== null && `${e.feePercent} % fee`,
    e.boughtFrom || e.boughtTo ? `bought ${e.boughtFrom ? day(e.boughtFrom) : 'any day'} to ${e.boughtTo ? day(e.boughtTo) : 'today'}` : null, e.companies && 'companies', e.countries.length ? e.countries.map(countryName).join(', ') : null, e.productTypes.length ? e.productTypes.join(', ') : null,
    e.channels.length ? e.channels.map((c) => canOf(c).page).join(', ') : 'every channel but Amazon',
  ].filter(Boolean).join(' · ')
}
const FEE_CHANNELS = COLUMNS.filter((c) => c !== 'AMAZON_SHIPS').map((c) => String(c))
/** A fee in a row where the channel allows none is never taken (rules.ts): the row says so, and a person can take it out. */
export function feeWarn(feePercent: unknown, channels: readonly string[]): string | null {
  if (!Number(feePercent)) return null
  // An exception never counts for Amazon, so one "for every channel" speaks of the others.
  const without = (channels.length ? channels.map((c) => c.toUpperCase()) : FEE_CHANNELS.filter((c) => c !== 'AMAZON')).filter((c) => !feeAllowed(c)).map((c) => canOf(c).page.replace('Seller Central', 'Amazon'))
  return without.length ? `The fee is not taken on ${without.join(' and ')}: no fee is allowed there.` : null
}
const viewOf = (e: Exception): ReturnRules['exceptions'][number] => ({ id: e.id, name: e.name, on: e.isActive, says: exceptionWords(e), channels: e.channels, countries: e.countries, productTypes: e.productTypes, boughtFrom: iso(e.boughtFrom), boughtTo: iso(e.boughtTo), companies: e.companies, windowDays: e.windowDays, backUntil: iso(e.backUntil), askFirst: e.askFirst, feePercent: e.feePercent, notTaken: e.notTaken, warn: feeWarn(e.feePercent, e.channels) })

const textBag = (book: Pick<RuleBook, 'texts'>, kind: ReturnTextKind) => (book.texts[kind] ?? {}) as Record<string, string>
const changedAt = (book: Pick<RuleBook, 'texts'>, kind: ReturnTextKind) => ((book.texts[kind] as unknown as { at?: Record<string, string> } | undefined)?.at ?? {}) as Record<string, string>

/** GET /api/returns/desk/rules */
export async function rulesView(viewer: Viewer, now = new Date()): Promise<ReturnRules> {
  const from = new Date(now.getTime() - 90 * DAY)
  const [book, settings, items, last, types, tabs] = await Promise.all([
    ruleBook(), prisma.returnSettings.findFirst({ select: { addresses: true } }), prisma.returnItem.findMany({ where: { return: { status: { not: 'REJECTED' }, createdAt: { gte: from } } }, select: { quantity: true, return: { select: { channel: true, reason: true, reasonId: true, buyerComment: true } } }, take: 10_000 }),
    prisma.return.findMany({ where: { isFbaReturn: false, authorizedAt: { not: null }, channel: { not: 'UNKNOWN' } }, orderBy: { authorizedAt: 'desc' }, take: 20, select: { id: true } }),
    prisma.product.findMany({ where: { deletedAt: null, productType: { not: null } }, distinct: ['productType'], select: { productType: true }, take: 200 }), returnTabs(now),
  ])
  const byRule = last.length ? await prisma.auditLog.findMany({ where: { entityType: 'Return', entityId: { in: last.map((r) => r.id) }, action: 'approve', after: { path: ['by'], equals: 'RULE' } }, select: { entityId: true }, distinct: ['entityId'] }) : []
  const pieces = new Map<ReasonId, number>()
  const words = new Map<string, { channel: string; word: string; reason: ReasonId | null; pieces: number }>()
  for (const { quantity, return: r } of items) {
    const reason = reasonOf(r, book.reasonWords)
    pieces.set(reason, (pieces.get(reason) ?? 0) + quantity)
    const key = reasonKey(r.channel, r.reason)
    if (!reasonWord(r.reason) || (isKnownWord(r.channel, r.reason) && !(key in book.reasonWords))) continue
    const own = words.get(key) ?? { channel: r.channel.toUpperCase(), word: reasonWord(r.reason), reason: (book.reasonWords[key] as ReasonId | undefined) ?? null, pieces: 0 }
    own.pieces += quantity
    words.set(key, own)
  }
  // A word a person put into the list stays in sight, also when nobody used it lately.
  for (const [key, reason] of Object.entries(book.reasonWords)) if (!words.has(key)) { const [channel, word] = key.split('|'); words.set(key, { channel, word: word ?? '', reason: reason as ReasonId, pieces: 0 }) }
  const labels = returnLabelsHeld()
  return {
    readAt: now.toISOString(), version: book.version, lines: LINES.map((id) => ({ id, name: RULE_LINES[id].name, says: RULE_LINES[id].says, cells: Object.fromEntries(COLUMNS.map((c) => [c, cellOf(id, c, book)])) as Record<RuleColumn, RuleCell> })),
    off: book.off.flatMap((p) => { const column = COLUMNS.find((c) => c === p.channel && LINES.some((line) => line !== 'ourFault' && !LOCKS[line][c])); return column ? [{ id: `old:${p.id}`, column, name: canOf(p.channel).page, says: policyWords(p) }] : [] }),
    exceptions: [
      ...book.exceptions.map(viewOf),
      // Rows of the old page Policies with a market or a type: they still count, and can be seen and switched off.
      ...book.old.map((p) => ({ id: `old:${p.id}`, name: [canOf(p.channel).page, p.marketplace, p.productType].filter(Boolean).join(' '), on: p.isActive, says: `${policyWords(p)} · from the old page Policies`, channels: [p.channel], countries: p.marketplace ? [p.marketplace] : [], productTypes: p.productType ? [p.productType] : [], boughtFrom: null, boughtTo: null, companies: false, windowDays: p.windowDays, backUntil: null, askFirst: false, feePercent: p.restockingFeePct === null ? null : Number(p.restockingFeePct), notTaken: false, warn: feeWarn(p.restockingFeePct, [p.channel]) })),
    ],
    grades: book.grades, reasons: REASON_IDS.filter((id) => id !== 'none' || pieces.get('none')).map((id) => ({ id, name: REASONS[id], amazon: USUAL[id][0], ebay: USUAL[id][1], shopify: USUAL[id][2], pieces: pieces.get(id) ?? 0 })), words: [...words.values()].sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || b.pieces - a.pieces).slice(0, 60),
    addresses: (await addressList(settings?.addresses)).map((a) => ({ ...a, countryName: a.country === '*' ? 'All others' : countryName(a.country === 'GB' ? 'UK' : a.country), says: a.lines.join(', ') })),
    texts: (Object.keys(TEXT_KINDS) as ReturnTextKind[]).map((kind) => {
      const [own, at] = [textBag(book, kind), changedAt(book, kind)]
      const newest = Object.values(at).sort().at(-1) ?? null
      return { kind, name: TEXT_KINDS[kind].name, says: TEXT_KINDS[kind].says, languages: TEXT_LANGUAGES.map((id) => ({ id, own: !!own[id]?.trim(), ready: !newest || (at[id] ?? '') >= newest || new Date(newest).getTime() - new Date(at[id] ?? 0).getTime() < 10 * 60_000 })) }
    }),
    last: { yes: byRule.length, of: last.length },
    switches: [
      ...Object.keys(RETURN_SWITCH).map((id) => ({ id, name: `Tell ${canOf(id).page}`, on: returnActionsOn(id), words: returnActionsOn(id) ? `Nexus says yes, no and “it is here” to ${canOf(id).page}.` : `Off: a person says yes and no in ${canOf(id).page}.` })),
      { id: 'LABEL', name: 'Return labels', on: labelsAreReal() && !labels, words: labels ?? (labelsAreReal() ? 'Nexus buys the label.' : 'Test labels only: no carrier takes them.') },
    ],
    canEdit: viewer.can('returns.process'), productTypes: types.flatMap((t) => t.productType ?? []).sort(), tabs,
  }
}

// ── Saving ──────────────────────────────────────────────────────────

const audit = (tx: Prisma.TransactionClient, who: ReturnWho, entityId: string, action: string, before: unknown, after: unknown) => tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'ReturnRules', entityId, action, before: (before ?? {}) as Prisma.InputJsonValue, after: (after ?? {}) as Prisma.InputJsonValue } })
const changed = (): Answer => no('CHANGED', 'Somebody changed the rules a moment ago. Look again. Nothing was saved.')

/** PUT /rules/cell { column, line, value }. `value: null` = the rule Nexus starts with. */
export async function saveCell(body: { column?: string; line?: string; value?: unknown }, who: ReturnWho, viewer: { isOwner?: boolean } = {}): Promise<Answer> {
  const column = COLUMNS.find((c) => c === body.column)
  const line = LINES.find((l) => l === body.line)
  if (!column || !line) return no('BAD_INPUT', 'This rule is not here.', 400)
  const lock = LOCKS[line][column]
  if (lock || line === 'ourFault') return no('LOCKED', `${RULE_LINES[line].name}: the channel or the law decides this (${lock ?? 'we pay'}).`)
  const { field, write } = FIELD[line]
  const value = body.value === null ? null : write(body.value)
  if (value === undefined) return no('BAD_VALUE', line === 'days' ? 'Give a number of days from 14 (the law) to 365.' : line === 'moneyBack' ? 'Give a number of days from 1 to 14 (the law).' : 'This value does not fit this rule.', 400)
  const turnsOn = (line === 'autoYes' || line === 'autoLabel') && value === true
  const held = turnsOn ? heldCell(line, column) : undefined
  if (held) return no('HELD', held)
  // It buys labels without a press: only an owner lets that begin.
  if (turnsOn && line === 'autoLabel' && !viewer.isOwner) return no('OWNER_ONLY', 'Only an owner can switch this on: each label costs money.', 403)
  const channel = CHANNEL_OF[column]
  // Days and fee have a start of their own in the table: 14 days, no fee.
  const stored = value === null && (field === 'windowDays' || field === 'refundDeadlineDays') ? LAW_DAYS : value
  const saved = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`return-rules:${channel}`}))`
    const found = await tx.returnPolicy.findFirst({ where: { channel, marketplace: null, productType: null }, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] })
    // Its other values would begin to count with it: a person says yes to that, not this change.
    if (found && !found.isActive) return no('SWITCHED_OFF', `Your rules for ${canOf(channel).page} are switched off (${policyWords(found)}). Switch it on first, then change it.`)
    const row = found ?? await tx.returnPolicy.create({ data: { channel, windowDays: LAW_DAYS } })
    const before = (row as unknown as Record<string, unknown>)[field]
    await tx.returnPolicy.update({ where: { id: row.id }, data: { [field]: stored, ...(line === 'autoLabel' ? { autoLabelAt: value === true ? new Date() : null } : {}) } })
    await audit(tx, who, row.id, 'rule', { channel, line, value: before === null || before === undefined ? null : typeof before === 'object' ? Number(before) : before }, { channel, line, value: stored })
    const old = before === null || before === undefined ? null : typeof before === 'object' ? Number(before) : before
    return { ok: true, body: { undo: { column, line, value: line === 'autoLabel' && !ruleAwake(row) ? false : field === 'swapFree' && typeof old === 'boolean' ? (old ? 1 : 0) : old } } } as Answer
  })
  return saved
}

/** POST and PUT /rules/exceptions. */
export async function saveException(id: string | null, body: Record<string, unknown>, who: ReturnWho): Promise<Answer> {
  if (id?.startsWith('old:')) {
    // An old row can only be switched on and off: its values live in the table of the channels now.
    if (typeof body.on !== 'boolean') return no('OLD_ROW', 'This row comes from the old page Policies. Switch it off, and make an exception.')
    const on = body.on
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.returnPolicy.updateMany({ where: { id: id.slice(4) }, data: { isActive: on } })
      if (!count) return no('NOT_FOUND', 'This exception is not here.', 404)
      await audit(tx, who, id.slice(4), 'old-rule', { on: !on }, { on })
      return { ok: true, body: { id, undo: { on: !on } } } as Answer
    })
  }
  const old = id ? await prisma.returnException.findFirst({ where: { id } }) : null
  if (id && !old) return no('NOT_FOUND', 'This exception is not here.', 404)
  const has = (key: string) => key in body
  const day = (key: 'boughtFrom' | 'boughtTo' | 'backUntil') => (has(key) ? dateOf(body[key]) : old?.[key] ?? null)
  const number = (key: 'windowDays' | 'feePercent', min: number, max: number) => { const v = has(key) ? body[key] : old?.[key] ?? null; return v === null || v === '' ? null : Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : undefined }
  const name = has('name') ? (typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '') : old?.name ?? ''
  const data = {
    name, isActive: typeof body.on === 'boolean' ? body.on : old?.isActive ?? true, channels: has('channels') ? list(body.channels).map((c) => c.toUpperCase()).filter((c) => c !== 'AMAZON') : old?.channels ?? [], countries: has('countries') ? list(body.countries).map((c) => (c.toUpperCase() === 'GB' ? 'UK' : c.toUpperCase())) : old?.countries ?? [], productTypes: has('productTypes') ? list(body.productTypes) : old?.productTypes ?? [],
    boughtFrom: day('boughtFrom'), boughtTo: day('boughtTo'), backUntil: day('backUntil'), companies: typeof body.companies === 'boolean' ? body.companies : old?.companies ?? false, askFirst: typeof body.askFirst === 'boolean' ? body.askFirst : old?.askFirst ?? false, notTaken: typeof body.notTaken === 'boolean' ? body.notTaken : old?.notTaken ?? false,
    windowDays: number('windowDays', LAW_DAYS, 400), feePercent: number('feePercent', 0, 50),
  }
  if (!name) return no('BAD_INPUT', 'Give the exception a name.', 400)
  if (data.windowDays === undefined) return no('BAD_VALUE', 'Give a number of days from 14 (the law) to 400.', 400)
  if (data.feePercent === undefined) return no('BAD_VALUE', 'A fee is a whole number from 0 to 50 percent.', 400)
  if (data.boughtFrom === undefined || data.boughtTo === undefined || data.backUntil === undefined) return no('BAD_VALUE', 'One of the days cannot be read.', 400)
  if (data.boughtFrom && data.boughtTo && data.boughtFrom > data.boughtTo) return no('BAD_VALUE', 'The first day is after the last day.', 400)
  if (data.windowDays === null && data.feePercent === null && !data.backUntil && !data.askFirst && !data.notTaken) return no('BAD_INPUT', 'Say what is different: the days, the fee, a person looks first, or not taken back.', 400)
  return prisma.$transaction(async (tx) => {
    const row = old ? await tx.returnException.update({ where: { id: old.id }, data: data as Prisma.ReturnExceptionUncheckedUpdateInput }) : await tx.returnException.create({ data: data as Prisma.ReturnExceptionUncheckedCreateInput })
    await audit(tx, who, row.id, old ? 'exception-change' : 'exception-new', old && viewOf(old), viewOf(row))
    return { ok: true, body: { id: row.id, exception: viewOf(row), undo: old ? viewOf(old) : null } } as Answer
  })
}
/** The answer holds the row: `undo` is the body of a new one. */
export async function dropException(id: string, who: ReturnWho): Promise<Answer> {
  return prisma.$transaction(async (tx) => {
    const old = await tx.returnException.findFirst({ where: { id } })
    if (!old) return no('NOT_FOUND', 'This exception is not here.', 404)
    await tx.returnException.delete({ where: { id } })
    await audit(tx, who, id, 'exception-drop', viewOf(old), {})
    return { ok: true, body: { id, undo: viewOf(old) } } as Answer
  })
}

type Settings = { grades: Prisma.JsonValue; reasonWords: Prisma.JsonValue; texts: Prisma.JsonValue; addresses: Prisma.JsonValue }
/** One change of the one settings row, under its version. `make` gets the stored values and gives the new one, or a refusal. */
async function change(who: ReturnWho, action: string, version: unknown, make: (now: Settings) => { data: Partial<Record<keyof Settings, unknown>>; undo: unknown } | Answer): Promise<Answer> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('return-settings'))`
    const row = await tx.returnSettings.findFirst()
    if (version !== undefined && version !== (row?.version ?? 0)) return changed()
    const made = make(row ?? { grades: {}, reasonWords: {}, texts: {}, addresses: [] })
    if ('ok' in made) return made
    const data = made.data as Prisma.ReturnSettingsUncheckedUpdateInput
    const next = row ? await tx.returnSettings.update({ where: { id: row.id }, data: { ...data, version: { increment: 1 }, updatedBy: who.userId } }) : await tx.returnSettings.create({ data: { ...(data as Prisma.ReturnSettingsUncheckedCreateInput), version: 1, updatedBy: who.userId } })
    await audit(tx, who, next.id, action, { undo: made.undo ?? null }, made.data)
    return { ok: true, body: { version: next.version, undo: made.undo } } as Answer
  })
}
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {})

/** PUT /rules/grades { grade, place?, offPercent? } */
export function saveGrade(body: { grade?: string; place?: string; offPercent?: number; version?: number }, who: ReturnWho): Promise<Answer> {
  return change(who, 'grade', body.version, (now) => {
    const grade = GRADES.find((g) => g.id === body.grade)?.id
    if (!grade) return no('BAD_INPUT', 'This grade is not here.', 400)
    const old = gradeRules(now.grades).find((g) => g.grade === grade)!
    const place = body.place === undefined ? old.place : PLACES.find((p) => p.id === body.place)?.id
    const offPercent = body.offPercent === undefined ? old.offPercent : body.offPercent
    if (!place || !Number.isInteger(offPercent) || offPercent < 0 || offPercent > 100) return no('BAD_VALUE', 'Say where it goes, and 0 to 100 percent off.', 400)
    if (place === 'SELLABLE' && (grade === 'DAMAGED' || grade === 'UNUSABLE')) return no('NOT_FOR_STOCK', 'Damaged goods never go into the stock that is sold.')
    return { data: { grades: { ...bag(now.grades), [grade]: { place, offPercent } } }, undo: { grade, place: old.place, offPercent: old.offPercent } }
  })
}
/** PUT /rules/words { channel, word, reason } — reason null = our rule reads it again. */
export function saveWord(body: { channel?: string; word?: string; reason?: string | null; version?: number }, who: ReturnWho): Promise<Answer> {
  return change(who, 'word', body.version, (now) => {
    const [channel, word] = [typeof body.channel === 'string' ? body.channel.trim() : '', reasonWord(body.word)]
    if (!channel || !word || word.length > 200) return no('BAD_INPUT', 'Say the channel and its word.', 400)
    if (body.reason !== null && !(typeof body.reason === 'string' && body.reason in REASONS)) return no('BAD_INPUT', 'Choose a reason of our list.', 400)
    const words = bag(now.reasonWords)
    const key = reasonKey(channel, word)
    const old = (words[key] as string | undefined) ?? null
    if (body.reason === null) delete words[key]; else words[key] = body.reason
    return { data: { reasonWords: words }, undo: { channel, word, reason: old } }
  })
}
/** PUT /rules/addresses { address } or { country, address: null } */
export function saveAddress(body: { address?: unknown; country?: string; version?: number }, who: ReturnWho): Promise<Answer> {
  return change(who, 'address', body.version, (now) => {
    const own = storedAddresses(now.addresses)
    const drop = body.address === null
    const address = drop ? null : readAddress(body.address)
    if (!drop && !address) return no('BAD_INPUT', 'Write the name, street, postal code, city and country (two letters).', 400)
    const country = drop ? body.country ?? '' : address!.country
    const old = own.find((a) => a.country === country) ?? null
    if (drop && !old) return no('NOT_FOUND', 'This address is not here.', 404)
    return { data: { addresses: [...own.filter((a) => a.country !== country), ...(address ? [address] : [])].sort((a, b) => a.country.localeCompare(b.country)) }, undo: old ? { address: old } : { country, address: null } }
  })
}

const isKind = (v: unknown): v is ReturnTextKind => typeof v === 'string' && v in TEXT_KINDS
export async function ruleText(kind: string): Promise<RuleText | null> {
  if (!isKind(kind)) return null
  const book = await ruleBook()
  const own = textBag(book, kind)
  return { kind, version: book.version, fields: TEXT_FIELDS[kind], languages: TEXT_LANGUAGES.map((id) => ({ id, name: languageName(id), text: own[id]?.trim() || START_TEXTS[kind][id as NoteLanguage], start: START_TEXTS[kind][id as NoteLanguage], own: !!own[id]?.trim() })) }
}
/** PUT /rules/texts { kind, language, text } — text null = the text Nexus starts with. */
export function saveText(body: { kind?: string; language?: string; text?: string | null; version?: number }, who: ReturnWho, now = new Date()): Promise<Answer> {
  return change(who, 'text', body.version, (stored) => {
    if (!isKind(body.kind) || !TEXT_LANGUAGES.some((l) => l === body.language)) return no('BAD_INPUT', 'This text is not here.', 400)
    const [kind, language] = [body.kind, body.language!]
    const text = body.text === null ? null : typeof body.text === 'string' ? body.text.trim() : ''
    if (text === '') return no('BAD_INPUT', 'Write the text first.', 400)
    if (text && text.length > 1_500) return no('TOO_LONG', 'The text is too long: 1,500 signs at most.', 400)
    const strange = text && [...text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).find((f) => !TEXT_FIELDS[kind].includes(f))
    // The buyer would read "{…}".
    if (strange) return no('UNKNOWN_FIELD', `“{${strange}}” is not a field of this text. Use ${TEXT_FIELDS[kind].map((f) => `{${f}}`).join(', ')}.`, 400)
    const texts = bag(stored.texts)
    const own = bag(texts[kind])
    const at = bag(own.at)
    const old = typeof own[language] === 'string' ? own[language] as string : null
    if (text === null) { delete own[language]; delete at[language] } else { own[language] = text; at[language] = now.toISOString() }
    texts[kind] = { ...own, at }
    return { data: { texts }, undo: { kind, language, text: old } }
  })
}

// ── Try it ──────────────────────────────────────────────────────────

/** POST /rules/try { productId?, channel, country?, day, reason }: what would happen, by the rules of now. Changes nothing. */
export async function tryRules(body: { productId?: string; channel?: string; country?: string; day?: number; reason?: string; company?: boolean }, now = new Date()): Promise<TryAnswer | Answer> {
  const channel = typeof body.channel === 'string' ? body.channel.toUpperCase() : ''
  const reason = typeof body.reason === 'string' && body.reason in REASONS ? body.reason as ReasonId : null
  const day = Number(body.day)
  if (!channel || !reason || !Number.isInteger(day) || day < 0 || day > 1_000) return no('BAD_INPUT', 'Choose where it was sold, the day and the reason.', 400)
  const can = canOf(channel)
  const lines: TryAnswer['lines'] = []
  const say = (tone: 'ok' | 'ask' | 'no', words: string, sub: string) => lines.push({ tone, words, sub })
  if (channel === 'AMAZON') {
    say(day <= 30 ? 'ok' : 'ask', day <= 30 ? 'Amazon says yes and sends its label' : 'Amazon asks you: it is later than its 30 days', day <= 30 ? 'You see it in “On the way”' : 'You have 24 hours to answer in Seller Central')
    say('ask', 'You check it, then you pay in Seller Central', 'Amazon pays by itself 4 days after the parcel came')
    return { lines }
  }
  const { book } = await deskContext(now)
  const product = body.productId ? await prisma.product.findFirst({ where: { id: body.productId, deletedAt: null }, select: { id: true, basePrice: true, productType: true, parent: { select: { productType: true, basePrice: true } } } }) : null
  const info = product ? (await readProducts([product.id])).get(product.id) : null
  const priceCents = product ? Math.round(Number(product.basePrice ?? product.parent?.basePrice ?? 0) * 100) || null : null
  const deliveredAt = new Date(now.getTime() - day * DAY - 60_000)
  const company = body.company === true
  const rule = book.for({ channel, marketplace: body.country ?? null, country: body.country ?? null, productTypes: [product?.productType, product?.parent?.productType].filter((t): t is string => !!t), boughtAt: new Date(deliveredAt.getTime() - 3 * DAY), company })
  const days = daysOfRequest({ deliveredAt, askedAt: now, rule })
  const ours = OUR_FAULT.includes(reason)
  if (rule.notTaken) say('no', 'It is not taken back by a rule', rule.exceptions.join(', '))
  const byHand = whyNotByItself({ rule, days, reason, paidCents: priceCents, canTell: can.yes === true ? (returnActionsOn(channel) ? true : `Nexus may not talk to ${can.page} about returns yet`) : can.yes })
  if (byHand) say('ask', 'It waits for you in “Answer”', byHand.replace(/\.$/, '')); else say('ok', 'Nexus says yes at once', `Day ${day} of ${rule.windowDays}`)
  const size = ['small', 'large', 'fit'].includes(reason)
  const payer = ours ? 'US' : rule.whoPaysBack
  if (size && can.swap === true) say('ok', `The buyer can swap the size${rule.swapFree ? ' for free' : ''}`, `The new one leaves ${SWAP_LEAVES[rule.swapLeaves].toLowerCase()}`)
  if (can.label === true) say(rule.autoLabel && !returnLabelsHeld() && labelsAreReal() && !byHand ? 'ok' : 'ask', rule.autoLabel && !byHand ? 'A label goes out with the yes' : 'The label goes out when you say yes', payer === 'US' ? 'we pay it' : 'the buyer pays it')
  else say('ask', payer === 'US' ? 'We pay the way back' : 'The buyer pays the way back', (can.label as string).replace(/\.$/, ''))
  const fee = feeOf(rule, days, company)
  const amount = priceCents === null ? 'the money' : cash({ cents: Math.round((priceCents * (100 - fee)) / 100), currency: 'EUR' })
  say(can.pay === true && rule.payAfterCheck === 'SELF' ? 'ok' : 'ask', can.pay === true ? `After the check you pay ${amount} back` : `You pay ${amount} back in ${can.page}`, [can.pay !== true ? 'Nexus cannot pay there' : rule.payAfterCheck === 'SELF' ? 'It is picked already: Enter pays it' : '“Pay after the check” is on “Ask me”', fee ? `${fee} % fee` : null].filter(Boolean).join(' · '))
  if (info && rule.exceptions.length) say('ask', 'An exception counts here', rule.exceptions.join(', '))
  return { lines }
}
