/**
 * Messages — a saved answer with the facts of one chat in it, and which saved answers help here. ONE filler for the write box of the
 * page and for Claude's answers (apps/api, agents/tools/buyer-answer.tools.ts). Pure.
 */
import { isMessageLanguage, type MessageLanguage } from './message-language.js'
import { NAME_DELETED, type MessageTopic, type SizeStockView, type TemplateView, type ThreadDetail } from './messages.js'

const NO_NAME: readonly string[] = ['Buyer', 'Amazon customer', NAME_DELETED]
/** "Marco" of "Marco F."; a shop name like "curva_veloce" stays whole; null = Nexus knows no name. */
export function firstName(buyer: string): string | null {
  const name = buyer.trim()
  if (!name || NO_NAME.includes(name)) return null
  const first = /^(\p{Lu}[\p{L}'’-]+)(?:\s|$)/u.exec(name)
  return first ? first[1] : null
}

const BODY_WORDS: Record<string, Record<MessageLanguage, string>> = {
  chest: { it: 'petto', de: 'Brust', fr: 'poitrine', es: 'pecho', en: 'chest' },
  waist: { it: 'vita', de: 'Taille', fr: 'tour de taille', es: 'cintura', en: 'waist' },
  hips: { it: 'fianchi', de: 'Hüfte', fr: 'hanches', es: 'cadera', en: 'hips' },
  height: { it: 'altezza', de: 'Körpergröße', fr: 'hauteur', es: 'altura', en: 'height' },
  hand: { it: 'mano', de: 'Hand', fr: 'main', es: 'mano', en: 'hand' },
  foot: { it: 'piede', de: 'Fuß', fr: 'pied', es: 'pie', en: 'foot' },
  head: { it: 'testa', de: 'Kopf', fr: 'tête', es: 'cabeza', en: 'head' },
  back: { it: 'schiena', de: 'Rücken', fr: 'dos', es: 'espalda', en: 'back' },
  weight: { it: 'peso', de: 'Gewicht', fr: 'poids', es: 'peso', en: 'weight' },
}
/** "S: petto 92–96 cm, M: petto 97–102 cm": the size table in the buyer's language; null = there is none. */
export function sizeHelp(sizes: SizeStockView | null, language: MessageLanguage): string | null {
  if (!sizes || sizes.measures.length === 0) return null
  const rows = sizes.cells.map((cell, i) => {
    const parts = sizes.measures.flatMap((measure) => {
      const span = measure.values[i]
      if (!span) return []
      const name = BODY_WORDS[measure.key]?.[language] ?? measure.label.replace(/ (cm|kg)$/, '').toLowerCase()
      return [`${name} ${span[0] === span[1] ? span[0] : `${span[0]}–${span[1]}`} ${measure.key === 'weight' ? 'kg' : 'cm'}`]
    })
    return parts.length ? `${cell.size}: ${parts.join(', ')}` : null
  }).filter(Boolean)
  return rows.length ? rows.join('; ') : null
}

/** The parts a chat fills by itself (`fillText`); every other {part} a person fills in before Send. */
export const CHAT_PARTS = ['first name', 'product', 'colour', 'size', 'new size', 'size help', 'order number', 'tracking'] as const
/** A saved text with the facts of this chat. A fact Nexus does not know stays as {gap}: the check then asks for it. */
export function fillText(text: string, detail: Pick<ThreadDetail, 'thread' | 'panel'>, language: MessageLanguage): string {
  const line = detail.panel.order?.lines[0]
  const sizes = detail.panel.sizes
  const facts: Record<string, string | null> = {
    product: line?.name ?? sizes?.name ?? detail.thread.productName, colour: line?.colour ?? sizes?.colour ?? null, size: line?.size ?? null, 'new size': sizes?.cells.find((cell) => cell.wanted)?.size ?? null,
    'size help': sizeHelp(sizes, language), 'order number': detail.panel.order?.buyerNumber ?? detail.panel.order?.number ?? null, tracking: detail.panel.order?.tracking?.number ?? null,
  }
  const name = firstName(detail.thread.buyer)
  // No name: "Buongiorno {first name}, il suo …" becomes "Buongiorno, il suo …"; at the start the comma goes too.
  const named = name ? text.replace(/\{first name\}/g, name) : text.replace(/^\{first name\}[,!]?\s*(\p{L})/u, (_, letter: string) => letter.toUpperCase()).replace(/\s*\{first name\}/g, '')
  return named.replace(/\{([a-z][a-z ]*)\}/g, (gap, key: string) => facts[key] ?? gap)
}
/** The two sides of the box from a saved answer; null = it has no text in the buyer's language. */
export function templateBox(template: TemplateView, detail: Pick<ThreadDetail, 'thread' | 'panel' | 'composer'>): { text: string; textEn: string } | null {
  const { language, english } = detail.composer
  const own = isMessageLanguage(language) ? template.texts[language]?.text : undefined
  const en = template.texts.en?.text
  if (!own?.trim()) return en && !english ? { text: '', textEn: fillText(en, detail, 'en') } : null
  return { text: fillText(own, detail, language as MessageLanguage), textEn: english || !en ? '' : fillText(en, detail, 'en') }
}
/** Saved answers in the order they help: the topic of this chat first, then what is used most. `q` = the word after "/". */
export function templatesFor(templates: readonly TemplateView[], topic: MessageTopic | null, channel: string, q = ''): TemplateView[] {
  const words = q.trim().toLowerCase()
  const rank = (t: TemplateView) => (words && t.shortcut?.toLowerCase().startsWith(words) ? 0 : words && t.name.toLowerCase().startsWith(words) ? 1 : t.topic && t.topic === topic ? 2 : 3)
  return templates
    .filter((t) => (t.channels.length === 0 || t.channels.includes(channel)) && !t.refusedBy.some((r) => r.channel === channel))
    .filter((t) => !words || `${t.shortcut ?? ''} ${t.name} ${t.topic ?? ''}`.toLowerCase().includes(words))
    .sort((a, b) => rank(a) - rank(b) || b.usedCount - a.usedCount || a.name.localeCompare(b.name))
}
