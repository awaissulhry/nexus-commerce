/**
 * Messages › Templates — the saved answers as the list shows them: the topics with their number, what still needs a hand,
 * the short words under a name, and what the editor saves. Pure.
 */
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { TOPIC_WORDS, type MessageTopic, type SavedTexts, type TemplateView } from '@nexus/shared/messages'
import { gapsOfTexts, LANGUAGES } from '../../automatic/_parts/automaticModel'

/** The parts a chat fills by itself (`_lib/composerModel.ts`, fillText); every other one a person fills before Send. */
export const CHAT_PARTS = ['first name', 'product', 'colour', 'size', 'new size', 'size help', 'order number', 'tracking'] as const
export const partWords = (part: string) => part.charAt(0).toUpperCase() + part.slice(1)
export const partsOf = (text: string): string[] => [...new Set([...text.matchAll(/\{([a-z][a-z _]{1,30})\}/gi)].map((m) => m[1].toLowerCase()))]
export const fillsItself = (part: string): boolean => (CHAT_PARTS as readonly string[]).includes(part)

export type LanguageState = 'ok' | 'old' | 'missing'
export const stateOf = (row: Pick<TemplateView, 'texts' | 'old'>, language: MessageLanguage): LanguageState => (!row.texts[language]?.text ? 'missing' : row.old?.includes(language) ? 'old' : 'ok')
export const needsHand = (row: Pick<TemplateView, 'texts' | 'old'>): boolean => gapsOfTexts(row.texts, row.old).length > 0
/** The first words after the greeting: in English when it is there, else in the first language that is. */
export function firstWords(texts: SavedTexts): string {
  const text = texts.en?.text ?? LANGUAGES.map((l) => texts[l]?.text).find(Boolean) ?? ''
  return text.replace(/^(?:hello|hi|dear|buongiorno|ciao|guten tag|hallo|bonjour|hola)[^,!]{0,20}\{first name\}\s*[,!]\s*/i, '').replace(/\s+/g, ' ')
}

export interface TopicChip { id: MessageTopic | null; words: string; count: number }
export function topicChips(rows: readonly TemplateView[]): TopicChip[] {
  const topics = (Object.keys(TOPIC_WORDS) as MessageTopic[]).map((id) => ({ id, words: TOPIC_WORDS[id].words, count: rows.filter((r) => r.topic === id).length }))
  return topics.filter((t) => t.count > 0)
}
export interface Filter { topic: MessageTopic | null; todo: boolean; q: string }
export function filterRows(rows: readonly TemplateView[], filter: Filter): TemplateView[] {
  const q = filter.q.trim().toLowerCase().replace(/^\//, '')
  return rows.filter((row) => (!filter.topic || row.topic === filter.topic) && (!filter.todo || needsHand(row)) && (!q || [row.name, row.shortcut ?? '', ...Object.values(row.texts).map((t) => t?.text ?? '')].join(' ').toLowerCase().includes(q)))
}

/** What stands in the editor; `texts` holds only the words that were changed. */
export interface EditorDraft { name: string; shortcut: string; topic: MessageTopic | null; texts: Partial<Record<MessageLanguage, { text: string; by: 'AI' | 'PERSON'; fromLanguage: MessageLanguage | null; seen?: boolean }>> }
export const draftOf = (row: TemplateView | null): EditorDraft => ({ name: row?.name ?? '', shortcut: row?.shortcut ?? '', topic: row?.topic ?? null, texts: {} })
export const wordsAt = (row: TemplateView | null, draft: EditorDraft, language: MessageLanguage): string => draft.texts[language]?.text ?? row?.texts[language]?.text ?? ''
export function changesOf(row: TemplateView | null, draft: EditorDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (draft.name.trim() !== (row?.name ?? '')) out.name = draft.name.trim()
  if (draft.shortcut !== (row?.shortcut ?? '')) out.shortcut = draft.shortcut || null
  if (draft.topic !== (row?.topic ?? null)) out.topic = draft.topic
  const texts = Object.fromEntries(Object.entries(draft.texts).filter(([l, t]) => t.seen || t.text.trim() !== (row?.texts[l as MessageLanguage]?.text ?? '')).map(([l, t]) => [l, t.text.trim() ? t : null]))
  if (Object.keys(texts).length) out.texts = texts
  return out
}
/** Why it cannot be saved; null = it can. */
export function problemOf(row: TemplateView | null, draft: EditorDraft): string | null {
  if (!draft.name.trim()) return 'Give the answer a name.'
  if (!LANGUAGES.some((l) => wordsAt(row, draft, l).trim())) return 'Write the answer in one language first.'
  return Object.keys(changesOf(row, draft)).length ? null : 'Nothing is changed.'
}
/** Where a translation comes from: Italian when it has words, else the first language that has. */
export const translateFrom = (row: TemplateView | null, draft: EditorDraft, to: MessageLanguage): MessageLanguage | null => LANGUAGES.find((l) => l !== to && wordsAt(row, draft, l).trim()) ?? null
/** "German is old: the words it came from have changed." */
export const stateHelp = (state: LanguageState, language: MessageLanguage): string => `${languageName(language)} ${state === 'ok' ? 'is there' : state === 'old' ? 'is old: the words it was translated from have changed' : 'is missing'}`
