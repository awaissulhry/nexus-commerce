'use client'

import { Printer } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
import { readsLists } from '../../../lib/i18n/program-lists'
import { printPdf } from '../../../lib/print-pdf'
import { useOfficeApi } from '../../../lib/session/context'
import { papersOf } from '../pack-window/api'
import { LEAVING_NS } from './model'

readsLists(LEAVING_NS)

/** The delivery note of these goods never came out of the paper printer: said in red wherever the person is by now, with the one button that prints it from here. */
export function useNoteLate(): (goods: { readonly id: string; readonly number: string }) => void {
  const api = useOfficeApi()
  const locale = useLocale()
  const { toast } = useToast()
  const t = createTranslator(locale, catalogueFor(locale, LEAVING_NS, 'office'))
  return ({ id, number }) =>
    toast(
      <>
        {t('door.note.notOut', { number })}{' '}
        <Button size="sm" onClick={() => void papersOf(api, [id], { labels: false }).then(printPdf).catch(() => toast(t('door.note.notPrinted'), 'danger'))}>
          <Printer size={14} aria-hidden /> {t('door.note.print')}
        </Button>
      </>,
      'danger',
      { duration: 20_000 },
    )
}
