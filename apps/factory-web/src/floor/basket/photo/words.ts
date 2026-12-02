import { useMemo } from 'react'
import type { PhotoCaptureWords } from '@nexus/ui/components/PhotoCapture/index'
import { PHOTO_WORD_KEYS } from '../../../lib/ds-words/photo-capture'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { HELP2_NAMESPACE } from '../help/words'

/**
 * owr-s5-39 step 7 (look S5-8: the Photo window spoke the photo kit's English on an Urdu phone) — the DS camera's words in the FLOOR's
 * language. The kit takes its words from its host (PhotoCapture `words`); its own catalogue `photo-kit` has no Urdu (check-i18n allows Urdu
 * in the floor's catalogues only), so the floor keeps the same words in its own catalogue: `floor-help2` › `photoKit.<key>` — the kit's
 * exact English and Italian (messages/<en|it>/photo-kit.json `photo.*`) and Urdu drafts. Every key the kit takes (PHOTO_WORD_KEYS), with
 * the DS's own `{placeholders}`: `t(key)` with no params returns the text as written and the part fills them.
 */

export const FLOOR_PHOTO_KIT = 'photoKit'

/** The kit's words from the floor's catalogue (`floor-help2`'s translator). */
export function floorPhotoWordsOf(t: Translate): PhotoCaptureWords {
  return Object.fromEntries(PHOTO_WORD_KEYS.map((key) => [key, t(`${FLOOR_PHOTO_KIT}.${key}`)])) as unknown as PhotoCaptureWords
}

/** The floor's camera words now (the floor app loads `floor-help2` on every floor page). */
export function useFloorPhotoWords(): PhotoCaptureWords {
  const t = useT(HELP2_NAMESPACE)
  return useMemo(() => floorPhotoWordsOf(t), [t])
}
