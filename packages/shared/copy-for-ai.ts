/**
 * Messages — "Copy chat for AI": the text for ChatGPT, Claude or Gemini, and the same facts for Nexus's own drafts. ONE
 * place takes the person out: `copyContext` runs every message and note through message-privacy.ts, and both the clipboard
 * text (`copyText`) and the prompt (services/messages/message-ai.service.ts) are written only from its answer. So a name,
 * an address, a phone or an e-mail cannot leave by one of the two doors and not by the other.
 *
 * The server makes the context with the chat (GET /threads/:id → `copy`), so the page needs no address and can write to the
 * clipboard inside the press. Pure.
 */
import { ROUTE_RULES } from './message-check.js'
import { languageName } from './message-language.js'
import { withoutPerson, type PersonInText } from './message-privacy.js'
import { channelName, type MessageRoute, type SizeStockView } from './messages.js'

export interface CopyParts { order: boolean; sizes: boolean; stock: boolean; rules: boolean }
export const ALL_PARTS: CopyParts = { order: true, sizes: true, stock: true, rules: true }

/** Everything that may leave, without the person. */
export interface CopyContext {
  rules: string
  messages: { id: string; who: 'Buyer' | 'Shop'; at: string; words: string }[]
  /** Lines; empty = the chat has no order. */
  order: string[]
  sizes: string[]
  /** "S 4 · M 0 · L 11"; null = not known. */
  stock: string | null
}

export interface CopyInput {
  channel: string
  /** "Italy"; null = not known. */
  place: string | null
  route: MessageRoute
  language: string | null
  /** The business's own time zone for the times in the text. */
  timeZone: string
  now: Date
  person: PersonInText
  messages: readonly { id: string; from: 'BUYER' | 'US'; at: Date; text: string }[]
  order: { number: string; ships: 'US' | 'AMAZON'; shipBy: Date | null; state: string; lines: readonly { name: string; colour: string | null; size: string | null; quantity: number }[] } | null
  sizes: SizeStockView | null
}

/** "09:05" today, else "Mon 4 Jan, 09:05". */
export function timeWords(at: Date, now: Date, timeZone: string): string {
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone })
  const time = at.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })
  if (day(at) === day(now)) return time
  return `${at.toLocaleDateString('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', ...(day(at).slice(0, 4) === day(now).slice(0, 4) ? {} : { year: 'numeric' }) }).replace(',', '')}, ${time}`
}

const span = (value: [number, number]) => (value[0] === value[1] ? `${value[0]}` : `${value[0]}–${value[1]}`)

/** The one door: what may be copied or sent to a model, with every message cleaned. */
export function copyContext(input: CopyInput): CopyContext {
  const rule = ROUTE_RULES[input.route]
  const language = input.language && input.language !== 'und' ? languageName(input.language) : 'the language of the buyer'
  const rules = [
    `You help a shop answer a buyer. Write the answer in ${language}: polite and short, ${rule.rule}, under ${rule.max.toLocaleString('en-GB')} signs.`,
    input.channel === 'AMAZON' ? 'The size in an Amazon order cannot be changed: the buyer must cancel it and order again.' : input.channel === 'EBAY' ? 'The size in an eBay order cannot be changed: the order is cancelled and the buyer orders again.' : '',
    'Promise nothing that is not written here.',
  ].filter(Boolean).join(' ')
  const clean = (text: string) => withoutPerson(text, { ...input.person, keep: [...(input.person.keep ?? []), input.order?.number] })
  const cells = input.sizes?.cells ?? []
  return {
    rules,
    messages: [...input.messages].sort((a, b) => a.at.getTime() - b.at.getTime()).map((m) => ({ id: m.id, who: m.from === 'BUYER' ? 'Buyer' : 'Shop', at: timeWords(m.at, input.now, input.timeZone), words: clean(m.text).trim() })),
    order: input.order ? [
      [`${channelName(input.channel)}${input.place ? ` ${input.place}` : ''}`, input.order.number, input.order.ships === 'US' ? 'we ship it' : 'Amazon ships it', input.order.state, input.order.shipBy ? `ship by ${timeWords(input.order.shipBy, input.now, input.timeZone)}` : ''].filter(Boolean).join(' · '),
      ...input.order.lines.map((line) => [`${line.quantity} × ${line.name}`, line.colour, line.size ? `size ${line.size}` : null].filter(Boolean).join(', ')),
    ] : [],
    sizes: (input.sizes?.measures ?? []).length === 0 ? [] : cells.map((cell, i) => ({ cell, values: input.sizes!.measures.map((m) => ({ label: m.label, value: m.values[i] })).filter((v): v is { label: string; value: [number, number] } => !!v.value) }))
      .filter(({ values }) => values.length > 0).map(({ cell, values }) => `${cell.size}: ${values.map((v) => `${v.label.replace(/ (cm|kg)$/, '').toLowerCase()} ${span(v.value)} ${/ kg$/.test(v.label) ? 'kg' : 'cm'}`).join(', ')}`),
    stock: cells.length ? cells.map((cell) => `${cell.size} ${cell.here}`).join(' · ') : null,
  }
}

/** The text on the clipboard. `ticked` = only these messages; empty = all of them. */
export function copyText(ctx: CopyContext, parts: CopyParts = ALL_PARTS, ticked: readonly string[] = []): string {
  const chosen = ctx.messages.filter((m) => ticked.length === 0 || ticked.includes(m.id))
  return [
    parts.rules ? ctx.rules : '',
    chosen.length ? ['CHAT', ...chosen.map((m) => `${m.who}, ${m.at}: ${m.words}`)].join('\n') : '',
    parts.order && ctx.order.length ? ['ORDER', ...ctx.order].join('\n') : '',
    parts.sizes && ctx.sizes.length ? ['SIZE TABLE', ...ctx.sizes].join('\n') : '',
    parts.stock && ctx.stock ? `STOCK HERE\n${ctx.stock}` : '',
  ].filter(Boolean).join('\n\n')
}

/** "Copied: 2 messages + order + size table + stock." without the full stop; only what is really in the text. */
export function copiedWords(ctx: CopyContext, parts: CopyParts = ALL_PARTS, ticked: readonly string[] = []): string {
  const count = ctx.messages.filter((m) => ticked.length === 0 || ticked.includes(m.id)).length
  return [`Copied: ${count} ${count === 1 ? 'message' : 'messages'}`, parts.order && ctx.order.length ? 'order' : '', parts.sizes && ctx.sizes.length ? 'size table' : '', parts.stock && ctx.stock ? 'stock' : ''].filter(Boolean).join(' + ')
}
