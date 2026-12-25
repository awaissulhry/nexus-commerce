'use client'

import { FileWarning } from 'lucide-react'
import type { ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { PrintRefusal } from '../refused'

/** Why it did not go through, in the reader's language; beside a file that does not open here, the button that opens it. */
export function RefusalNote({ refusal, onOpenFile }: { readonly refusal: PrintRefusal; readonly onOpenFile?: () => void }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const locale = useLocale()
  const { words, own, key, detail, file } = refusal
  return (
    <Banner tone="danger" title={words ? words[locale === 'it' ? 'it' : 'en'] : own ? t(own.key, own.params) : s(key ?? 'problem.write.internal')}>
      {detail}
      {file && onOpenFile ? (
        <Button size="sm" onClick={onOpenFile}>
          <FileWarning size={14} aria-hidden /> {t('start.drawing.open')}
        </Button>
      ) : null}
    </Banner>
  )
}
