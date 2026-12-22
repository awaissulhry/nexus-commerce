import { useCallback } from 'react'
import { useT } from '../../lib/i18n/provider'

/** The catalogues `useRecordTypeWord` reads: name them in the page's `WithMessages`. */
export const RECORD_TYPE_NAMESPACES = ['search', 'list-filters'] as const

/** N33 — a kind of record in words, as the search says it ("Purchase order"); the ones no search finds (a chat group, a team) have their word beside the bars'. */
export function useRecordTypeWord(): (type: string) => string | undefined {
  const search = useT('search')
  const own = useT('list-filters')
  return useCallback(
    (type) => {
      for (const [t, key] of [[search, `type.${type}`], [own, `record.${type}`]] as const) {
        const word = t(key)
        if (word !== key) return word
      }
      return undefined
    },
    [search, own],
  )
}
