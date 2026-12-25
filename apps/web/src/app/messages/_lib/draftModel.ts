/** Messages — the state of one write box, and what a fresh read of its chat does to it. Pure. */
import type { ComposerDraft, MessageAction, SizeCardView } from '@nexus/shared/messages'
import type { SizeStepId } from '@nexus/shared/size-steps'
import { EMPTY_BOX, isEmpty, type Box } from './composerModel'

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
  /** The step of the size card these words belong to, the one the server has, and what an undone message would have done. */
  step: SizeStepId | null
  savedStep: SizeStepId | null
  action: MessageAction | null
  /** Why the last send was refused. */
  problem: string | null
  /** Why the words could not be kept. */
  saveProblem: string | null
}
export const wordsOf = (box: Box): string => `${box.text}\u0000${box.textEn}`
/** Words the server does not have yet, or a kept draft whose step changed. */
export const unsaved = (state: Pick<BoxState, 'box' | 'saved' | 'draftId' | 'step' | 'savedStep'>): boolean => wordsOf(state.box) !== state.saved || (state.draftId !== null && state.step !== state.savedStep)

/** The step that stands picked before anybody touched the card: the best one, or none. Never "the first that is free": that could be "keep the old size". */
export const firstStep = (card: Pick<SizeCardView, 'picked' | 'steps'>): SizeStepId | null => card.picked ?? card.steps.find((step) => step.best && !step.held)?.id ?? null
/**
 * The step that stands picked now: the one a person asked for on this page, else the one kept with the draft. Kept words
 * without a step pick NONE: they may say something else than the best step does.
 */
export function pickedOf(card: Pick<SizeCardView, 'picked' | 'steps'>, asked: SizeStepId | null, state: Pick<BoxState, 'box' | 'draftId' | 'step' | 'action'> | null): SizeStepId | null {
  if (asked && card.steps.some((step) => step.id === asked)) return asked
  if (!state?.draftId || isEmpty(state.box)) return firstStep(card)
  const kept = card.steps.filter((step) => !step.held && (state.step ? step.id === state.step : !!state.action && step.action === state.action))
  return kept.length === 1 ? kept[0].id : null
}
const same = (a: Box, b: Box): boolean => a.text.trim() === b.text.trim() && a.textEn.trim() === b.textEn.trim()
/**
 * The ready answer of a step on the size card. It goes into an empty box, or in place of another step's ready answer; words
 * a person wrote or changed are never touched. `null` = leave the box as it is.
 */
export function readyWords(box: Box, ready: readonly Box[], next: Box | null): Box | null {
  const free = isEmpty(box) || ready.some((one) => same(one, box))
  if (!free || same(box, next ?? EMPTY_BOX)) return null
  return next ?? EMPTY_BOX
}

/** Seconds until the next try, when the words could not be kept. */
export const TRY_AGAIN = [5, 15, 30] as const

/** A chat read that started before our own save may not know the draft yet. */
export const STALE_FOR = 4_000

export function fromDraft(draft: ComposerDraft | null, language: string): BoxState {
  const box = draft ? { text: draft.text, textEn: draft.textEn ?? '' } : EMPTY_BOX
  return { box, draftId: draft?.messageId ?? null, updatedAt: draft?.updatedAt ?? null, saved: wordsOf(box), savedAt: 0, language, prepared: null, templateId: null, step: draft?.step ?? null, savedStep: draft?.step ?? null, action: draft?.action ?? null, problem: null, saveProblem: null }
}
/** Words that are being typed here always stay; words nobody touched follow the server. */
export function adoptDraft(state: BoxState | undefined, draft: ComposerDraft | null, language: string, now: number): BoxState {
  if (!state) return fromDraft(draft, language)
  if (unsaved(state)) return state
  const settled = now - state.savedAt > STALE_FOR
  if (draft) return (draft.messageId !== state.draftId && settled) || (draft.messageId === state.draftId && state.updatedAt !== null && draft.updatedAt > state.updatedAt) ? { ...fromDraft(draft, language), prepared: state.prepared } : state
  return state.draftId && settled ? fromDraft(null, language) : state
}
