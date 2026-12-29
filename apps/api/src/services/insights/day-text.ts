/**
 * "The day in short": how yesterday went, in three sentences.
 *
 * The plain sentences come from the numbers and cost nothing; they are always there. One text of the AI for each day and
 * language stands above them when the AI is on: the first person of the day asks for it, everybody else reads the same one.
 * "Write again" makes a new one in its place. With the AI switched off, without a key or without budget no text is asked and
 * nothing is paid; the page shows the plain sentences and the reason.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { checkBudget, estimateCallCostUSD } from '../ai/budget.service.js'
import { getProviderForFeature, resolveModelForFeature } from '../ai/model-resolver.service.js'
import { isAiKillSwitchOn } from '../ai/providers/index.js'
import { logUsage } from '../ai/usage-logger.service.js'
import { change, readBook, total, type Totals } from '../numbers/numbers.js'
import { addDays, businessPlace, dayOf, rangeOfDays } from '../numbers/period.js'
import { readingContext } from '../numbers/sales.js'

export const LANGUAGES = ['en', 'it'] as const
export type Language = (typeof LANGUAGES)[number]
const FEATURE = 'insights-brief'
const MAX_TOKENS = 600
/** A text that is being written holds its place for this long; then the next person may try. */
const WRITING_MS = 90_000

export interface DayText { day: string; language: Language; sentences: string[]; text: string | null; writtenAt: string | null; state: 'READY' | 'NONE' | 'WRITING' | 'AI_OFF'; why: string | null }

export interface DayFacts { day: string; sales: number; orders: number; profit: number | null; usualSales: number; month: { sales: number; before: number; margin: number | null } }

const money = (cents: number, language: Language) => new Intl.NumberFormat(language === 'it' ? 'it-IT' : 'en-IE', { style: 'currency', currency: 'EUR' }).format(cents / 100)

/** Pure: the three plain sentences. */
export function plainSentences(f: DayFacts, language: Language): string[] {
  const [en, m] = [language === 'en', (cents: number) => money(cents, language)]
  const out: string[] = []
  if (!f.orders) out.push(en ? 'Yesterday there was no order.' : 'Ieri non è arrivato nessun ordine.')
  else out.push(en ? `Yesterday: ${m(f.sales)} from ${f.orders} ${f.orders === 1 ? 'order' : 'orders'}${f.profit === null ? '' : `, about ${m(f.profit)} profit`}.` : `Ieri: ${m(f.sales)} da ${f.orders} ${f.orders === 1 ? 'ordine' : 'ordini'}${f.profit === null ? '' : `, circa ${m(f.profit)} di utile`}.`)
  out.push(en ? `A usual day of the last 28 brings ${m(f.usualSales)}.` : `Un giorno normale degli ultimi 28 porta ${m(f.usualSales)}.`)
  const more = f.month.before > 0 ? change(f.month.sales, f.month.before) : null
  if (more !== null) {
    const pct = Math.abs(more).toLocaleString(en ? 'en-IE' : 'it-IT')
    out.push(en ? `The last 28 days sold ${pct} % ${more < 0 ? 'less' : 'more'} than the 28 before.${f.month.margin === null ? '' : ` You keep ${f.month.margin} %.`}` : `Gli ultimi 28 giorni hanno venduto il ${pct} % in ${more < 0 ? 'meno' : 'più'} dei 28 precedenti.${f.month.margin === null ? '' : ` Resta il ${f.month.margin.toLocaleString('it-IT')} %.`}`)
  }
  return out
}

async function factsOf(today: string, timeZone: string, now: Date, money: boolean): Promise<DayFacts> {
  const ctx = await readingContext()
  const yesterday = addDays(today, -1)
  const all = { channels: [], markets: [] }
  const read = (first: string, last: string) => readBook(rangeOfDays(first, last, timeZone), all, { ctx, now, costs: money })
  const [day, month, before] = await Promise.all([read(yesterday, yesterday), read(addDays(today, -28), yesterday), read(addDays(today, -56), addDays(today, -29))])
  const [d, m, b]: Totals[] = [total(day), total(month), total(before)]
  return { day: yesterday, sales: d.sales, orders: d.orders, profit: d.profit, usualSales: Math.round(m.sales / 28), month: { sales: m.sales, before: b.sales, margin: m.margin } }
}

async function aiProblem(): Promise<string | null> {
  if (isAiKillSwitchOn()) return 'The AI is switched off.'
  return (await getProviderForFeature(FEATURE)) ? null : 'No AI is set up.'
}
const asDate = (day: string) => new Date(`${day}T00:00:00Z`)
const keyOf = (day: string, language: Language) => ({ day: asDate(day), language })

/** What the page shows. It never asks the AI. The text of the AI can name the profit: only a person with the right for money gets it. */
export async function readDayText(language: Language, money: boolean, now: Date = new Date()): Promise<DayText> {
  const { timeZone } = await businessPlace()
  const today = dayOf(now, timeZone)
  const [facts, row, problem] = await Promise.all([factsOf(today, timeZone, now, money), prisma.insightsDayText.findFirst({ where: keyOf(today, language) }), aiProblem()])
  const writing = !!row && !row.text && now.getTime() - row.writtenAt.getTime() < WRITING_MS
  const text = money && row?.text ? row.text : null
  return {
    day: today, language, sentences: plainSentences(facts, language), text, writtenAt: text ? row!.writtenAt.toISOString() : null,
    state: text ? 'READY' : !money ? 'NONE' : problem ? 'AI_OFF' : writing ? 'WRITING' : 'NONE', why: text || !money ? null : problem,
  }
}

const prompt = (facts: DayFacts, language: Language) => [
  `Write how yesterday went for a small online shop, in ${language === 'it' ? 'Italian' : 'English'}. At most 3 short sentences, small words, no greeting, no advice you cannot found on these numbers.`,
  'All amounts are euro without VAT. "null" means not known: say nothing about it. Use only these numbers and invent none.',
  JSON.stringify({ yesterday: { sales: facts.sales / 100, orders: facts.orders, profit: facts.profit === null ? null : facts.profit / 100 }, usualDay: facts.usualSales / 100, last28Days: { sales: facts.month.sales / 100, the28Before: facts.month.before / 100, keptPercent: facts.month.margin } }),
  'Answer with JSON: {"text": "the sentences"}',
].join('\n\n')

/**
 * Asks the AI for the text of today, once. `again`: a person wants a new one. The row is made first and holds the place, so
 * two people who open the page at the same moment pay for one text.
 */
export async function writeDayText(language: Language, opts: { again: boolean; who: string | null; now?: Date }): Promise<DayText> {
  const now = opts.now ?? new Date()
  const { timeZone } = await businessPlace()
  const today = dayOf(now, timeZone)
  const provider = await getProviderForFeature(FEATURE)
  if (!provider) return readDayText(language, true, now)
  const held = await prisma.insightsDayText.findFirst({ where: keyOf(today, language) })
  if (held?.text && !opts.again) return readDayText(language, true, now)
  if (held) {
    // Free to write: the old text is replaced on demand, or an attempt died. One of two callers gets it.
    const taken = await prisma.insightsDayText.updateMany({ where: { id: held.id, writtenAt: held.writtenAt, ...(held.text ? {} : { writtenAt: { equals: held.writtenAt, lt: new Date(now.getTime() - WRITING_MS) } }) }, data: { writtenAt: now, writtenBy: opts.again ? opts.who : null } })
    if (!taken.count) return readDayText(language, true, now)
  } else {
    try { await prisma.insightsDayText.create({ data: { ...keyOf(today, language), text: '', writtenAt: now } }) } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return readDayText(language, true, now)
      throw error
    }
  }
  const text = await askAi(provider, prompt(await factsOf(today, timeZone, now, true), language))
  // No answer: the old text stays with its own time; an empty place is given free for the next try.
  if (text) await prisma.insightsDayText.updateMany({ where: keyOf(today, language), data: { text } })
  else if (held?.text) await prisma.insightsDayText.updateMany({ where: { id: held.id }, data: { writtenAt: held.writtenAt, writtenBy: held.writtenBy } })
  else await prisma.insightsDayText.deleteMany({ where: { ...keyOf(today, language), text: '' } })
  return readDayText(language, true, now)
}

async function askAi(provider: NonNullable<Awaited<ReturnType<typeof getProviderForFeature>>>, question: string): Promise<string | null> {
  const model = await resolveModelForFeature(FEATURE, provider)
  const budget = await checkBudget(estimateCallCostUSD({ prompt: question, maxOutputTokens: MAX_TOKENS, provider: provider.name, model }), { feature: FEATURE })
  if (!budget.allowed) return null
  try {
    const answer = await provider.generate({ prompt: question, model, jsonMode: true, maxOutputTokens: MAX_TOKENS, temperature: 0.3, feature: FEATURE })
    const raw = answer.text.slice(answer.text.indexOf('{'), answer.text.lastIndexOf('}') + 1)
    const text = String((JSON.parse(raw) as { text?: unknown }).text ?? '').trim()
    logUsage({ provider: provider.name, model, feature: FEATURE, inputTokens: answer.usage.inputTokens, outputTokens: answer.usage.outputTokens, costUSD: answer.usage.costUSD, ok: !!text })
    return text && text.length <= 900 ? text : null
  } catch (error) {
    logger.warn('[insights] the day text was not written', { error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    return null
  }
}
