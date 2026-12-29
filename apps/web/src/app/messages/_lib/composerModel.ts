/**
 * Messages — the write box: the check line while a person types, what Send says and why it is grey, where a pasted answer
 * belongs, saved answers filled from the order, and the 10 seconds of Undo. The rules themselves are the server's own
 * (`@nexus/shared/message-check`). Pure.
 */
import { blockOf, checkMessage, cleanPaste, ROUTE_RULES, type CheckIssue } from '@nexus/shared/message-check'
import { guessLanguage, languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, type ComposerState, type MessageTopic, type SizeStockView, type TemplateView, type ThreadDetail } from '@nexus/shared/messages'
import { calledAs, calledFirst, firstName } from './chatModel'

export interface Box { text: string; textEn: string }
export const EMPTY_BOX: Box = { text: '', textEn: '' }
export const isEmpty = (box: Box): boolean => !box.text.trim() && !box.textEn.trim()

// ── The check line ──────────────────────────────────────────────────

export interface CheckLine {
  tone: 'empty' | 'ok' | 'warn' | 'bad'
  /** After "OK · Italian · 208 of 2,000 · …" or alone. */
  words: string
  /** Phone: the rule in two words. */
  short: string
  /** Why Send is grey because of the text; null = the text may go. */
  block: string | null
}
const thousands = (n: number) => n.toLocaleString('en-GB')
export function checkLine(box: Box, composer: ComposerState, proactive: boolean, aiReady: boolean): CheckLine {
  if (/^\s*\/[\p{L}\d-]*$/u.test(box.text)) return { tone: 'empty', words: 'Pick a saved answer from the list.', short: 'Pick a saved answer.', block: 'Pick a saved answer from the list.' }
  if (!box.text.trim()) {
    const words = box.textEn.trim() && !composer.english ? `Now the ${composer.languageName} words, at the right.` : aiReady ? 'Write an answer, or press “Draft with Claude”.' : 'Write an answer, or type / for a saved one.'
    return { tone: 'empty', words, short: words, block: words }
  }
  const issues: CheckIssue[] = checkMessage({ text: box.text, route: composer.route, language: composer.language === 'und' ? null : composer.language, proactive, keep: composer.keep })
  const block = blockOf(issues)
  if (block) return { tone: 'bad', words: block.words, short: block.words, block: block.words }
  const length = `${thousands(box.text.length)} of ${thousands(composer.max)}`
  const seen = guessLanguage(box.text) ?? (composer.language === 'und' ? null : composer.language)
  const warn = issues[0]
  if (warn) return { tone: 'warn', words: warn.words, short: warn.words, block: null }
  const parts = [seen ? languageName(seen) : null, length].filter(Boolean).join(' · ')
  return { tone: 'ok', words: `${parts} · ${composer.rule}`, short: `${parts} · rules OK`, block: null }
}

export interface SendButton {
  words: string
  /** Why it is grey; null = it may be pressed. */
  held: string | null
  /** The line above the buttons: sending is off, no address, no right … with "Copy" beside it. */
  reason: string | null
  /** Etsy, WhatsApp: the press copies the text and opens the channel. */
  copies: boolean
}
export function sendButton(composer: ComposerState, line: CheckLine, step: { send: string } | null, canSend: boolean): SendButton {
  const right = canSend ? null : 'You can read. Ask an owner for the right to send.'
  if (composer.copyOnly) return { words: `Copy and open ${ROUTE_RULES[composer.route].name}`, held: right ?? line.block, reason: right, copies: true }
  const reason = right ?? composer.held
  return { words: step?.send ?? 'Send', held: reason ?? line.block, reason, copies: false }
}
/** "Copy and answer on Amazon": the way out while Nexus itself may not send. */
export const answerThere = (channel: string): string => (channel === 'SHOPIFY' || channel === 'WOOCOMMERCE' || channel === 'MANUAL' ? 'Copy and open the order' : `Copy and answer on ${channelName(channel)}`)

// ── Paste ───────────────────────────────────────────────────────────

export interface Placed { box: Box; side: 'local' | 'en'; words: string }
/** An answer from ChatGPT, Claude or Gemini: cleaned, its language seen, put on the side where it belongs. */
export function placePaste(raw: string, box: Box, composer: Pick<ComposerState, 'language' | 'languageName' | 'english'>): Placed | null {
  const text = cleanPaste(raw)
  if (!text) return null
  const seen = guessLanguage(text)
  if (!composer.english && seen === 'en') return { box: { ...box, textEn: text }, side: 'en', words: `Pasted. This is English: ask for ${composer.languageName}, or write it at the right` }
  // The English of an older text beside new words would be wrong: it goes.
  return { box: { text, textEn: '' }, side: 'local', words: seen ? `Pasted. Nexus sees ${languageName(seen)}` : 'Pasted. Read it before you send' }
}
/** A paste into the box itself is taken over only when it fills the whole box; else it is an ordinary paste. */
export const pasteFillsBox = (value: string, from: number, to: number): boolean => !value.trim() || (from === 0 && to >= value.length)

// ── Saved answers ───────────────────────────────────────────────────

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
const isLanguage = (code: string): code is MessageLanguage => ['it', 'de', 'fr', 'es', 'en'].includes(code)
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
export function templateBox(template: TemplateView, detail: Pick<ThreadDetail, 'thread' | 'panel' | 'composer'>): Box | null {
  const { language, english } = detail.composer
  const own = isLanguage(language) ? template.texts[language]?.text : undefined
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
/** "/size" at the caret: a "/" at the start or after a space, and the word behind it. Never inside "24/12" or a link. */
export function slashAt(text: string, caret: number): { from: number; q: string } | null {
  const match = /(?:^|\s)\/([\p{L}\d-]{0,24})$/u.exec(text.slice(0, caret))
  return match ? { from: caret - match[1].length - 1, q: match[1] } : null
}
/** The text after a saved answer was picked in the middle of it: it goes where the "/" stood. */
export function putAt(text: string, from: number, to: number, words: string): string {
  return text.slice(0, from) + words + text.slice(to)
}

const wordList = (text: string): string[] => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []
/**
 * A saved answer (or an AI draft) fills both sides. A person who corrects a word keeps the English beside it; one who writes
 * something else would leave a wrong English line for the team, so it goes. `filled` = what was filled in; null = by hand.
 */
export function dropOldEnglish(next: Box, filled: Box | null): Box {
  if (!filled || !next.textEn || next.textEn !== filled.textEn || !next.text.trim()) return next
  const before = new Set(wordList(filled.text))
  const now = wordList(next.text)
  return now.filter((word) => before.has(word)).length * 2 >= now.length ? next : { ...next, textEn: '' }
}

// ── The 10 seconds ──────────────────────────────────────────────────

/** Whole seconds left to undo, on the server's clock (`skew` = server time − this computer's time, in ms). */
export const secondsLeft = (undoUntil: string, now: number, skew: number): number => Math.max(0, Math.ceil((new Date(undoUntil).getTime() - (now + skew)) / 1000))
export const goesTo = (buyer: string, seconds: number): string => (seconds > 0 ? `Goes to ${calledAs(buyer)} in ${seconds} s.` : `On its way to ${calledAs(buyer)}.`)

/** What the page may still tell when a send was refused. */
export function refusedWords(code: string | null, words: string, buyer: string): string {
  if (code === 'NEW_MESSAGE') return `${calledFirst(buyer)} wrote again. Read it, then send.`
  return words
}
