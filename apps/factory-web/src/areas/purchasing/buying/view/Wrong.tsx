'use client'

import type { Phrase } from '../../../_shared/buying/model'
import { useBuyingWords } from '../words'

/** Under a field: what is wrong with the number in it, where the eye is. */
export function Wrong({ said }: { readonly said: Phrase | null }) {
  const t = useBuyingWords()
  return said ? (
    <span className="fw-bn-wrong" role="status">
      {t(said.key, said.params)}
    </span>
  ) : null
}
