'use client'

import { FloorWords } from '../../../lib/floor-words/FloorWords'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { stepWordsOf } from '../model'

/**
 * owr-s5-f2 (FLOOR finish audit row 5; P floor.js:28 `myOp.ur`, lines.js:30-31 FL(op)) — a chain step's name in the floor's language:
 * in Urdu its Urdu name over its small English name (the floor's two-line words), elsewhere its own name. `oneLine`: a small chip that
 * cuts its text (the homes' chain chips) shows the floor's word alone.
 */
export function ChainStepName({ step, oneLine = false }: { readonly step: { readonly name: string; readonly nameI18n?: Readonly<Record<string, string>> }; readonly oneLine?: boolean }) {
  const words = stepWordsOf(step, useFloorLanguage())
  return oneLine ? <>{words.words}</> : <FloorWords words={words.words} english={words.english} />
}
