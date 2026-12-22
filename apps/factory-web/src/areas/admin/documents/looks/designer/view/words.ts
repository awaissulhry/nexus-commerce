'use client'

import { useMemo } from 'react'
import type { ThingKind } from '@nexus/factory-domain/documents/look/design'
import { isOwnColumn, type Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { useT } from '../../../../../../lib/i18n/provider'

/** The names of what stands on a paper, as people say them: a thing, a value words may name, a column. */
export function useThingWords() {
  const t = useT('admin-looks')
  return useMemo(
    () => ({
      kind: (kind: ThingKind): string => t(`kind.${kind}`),
      value: (name: string): string => t(`value.${name}`),
      column: (column: { readonly key: string; readonly label?: { readonly it: string; readonly en: string } | undefined }, _paper: Paper, language: DocumentLanguage): string => {
        const own = column.label?.[language].trim() || column.label?.[language === 'it' ? 'en' : 'it'].trim()
        return isOwnColumn(column.key) ? own || t('column.unnamed') : t(`column.${column.key}`)
      },
    }),
    [t],
  )
}
