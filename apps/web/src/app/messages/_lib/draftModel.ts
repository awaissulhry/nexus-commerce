/** Messages — the state of one write box, and what a fresh read of its chat does to it. Pure. */
import type { ComposerDraft } from '@nexus/shared/messages'
import { EMPTY_BOX, type Box } from './composerModel'

export interface BoxState {
  box: Box
  draftId: string | null
  updatedAt: string | null
  /** The words the server has. */
  saved: string
  savedAt: number
  language: string
  /** Who filled the box: "Template: Your parcel leaves today". */
  prepared: string | null
  templateId: string | null
  /** Why the last send was refused. */
  problem: string | null
  /** Why the words could not be kept. */
  saveProblem: string | null
}
export const wordsOf = (box: Box): string => `${box.text}\u0000${box.textEn}`
/** A chat read that started before our own save may not know the draft yet. */
export const STALE_FOR = 4_000

export function fromDraft(draft: ComposerDraft | null, language: string): BoxState {
  const box = draft ? { text: draft.text, textEn: draft.textEn ?? '' } : EMPTY_BOX
  return { box, draftId: draft?.messageId ?? null, updatedAt: draft?.updatedAt ?? null, saved: wordsOf(box), savedAt: 0, language, prepared: null, templateId: null, problem: null, saveProblem: null }
}
/** Words that are being typed here always stay; words nobody touched follow the server. */
export function adoptDraft(state: BoxState | undefined, draft: ComposerDraft | null, language: string, now: number): BoxState {
  if (!state) return fromDraft(draft, language)
  if (wordsOf(state.box) !== state.saved) return state
  const settled = now - state.savedAt > STALE_FOR
  if (draft) return (draft.messageId !== state.draftId && settled) || (draft.messageId === state.draftId && state.updatedAt !== null && draft.updatedAt > state.updatedAt) ? { ...fromDraft(draft, language), prepared: state.prepared } : state
  return state.draftId && settled ? fromDraft(null, language) : state
}
