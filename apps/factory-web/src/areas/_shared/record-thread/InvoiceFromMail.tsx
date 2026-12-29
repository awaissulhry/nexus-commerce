'use client'

import { useEffect, useRef } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { WithMessages } from '../../../record-panels/i18n'
import { companyToday } from '../../finance/_shared/model'
import { useFromFile } from '../../finance/money/from-file/use-from-file'

/**
 * The e-invoices that came with a mail, in the window of Finance that reads them in ("From a file…": what each one is, one press, its own Undo). It opens over
 * "They wrote a mail" and gives the place back when it closes: the mail itself is put into the chat or not, as before.
 */
export function InvoiceFromMail(props: { readonly api: ApiClient; readonly companyId: string; readonly files: readonly File[] }) {
  return (
    <WithMessages namespaces={['finance-money', 'finance-desk', 'finance', 'finance-payables']}>
      <Reading {...props} />
    </WithMessages>
  )
}

function Reading({ api, companyId, files }: { readonly api: ApiClient; readonly companyId: string; readonly files: readonly File[] }) {
  const { element, read } = useFromFile({ api, companyId, today: companyToday(), may: true, onTaken: () => undefined })
  const latest = useRef(read)
  latest.current = read
  useEffect(() => latest.current(files), [files])
  return element
}
