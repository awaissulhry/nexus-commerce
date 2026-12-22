'use client'

import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { readPapers, type Papers } from './api'
import { customsRows, PAPERS_NS } from './model'
import { useAskForPaper } from './use-ask'
import { PapersList } from './view/PapersList'

/**
 * The customs papers of goods that leave our warehouse over a border, before "Send on" is pressed: from where to where, who makes them, and
 * each with its one act. Reads the shipment's own papers; nothing of it stops the press.
 */
export function BorderPapers(props: { readonly shipmentId: string; readonly prefix: string }): ReactElement {
  return (
    <WithMessages namespaces={[PAPERS_NS]}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ shipmentId, prefix }: { readonly shipmentId: string; readonly prefix: string }): ReactElement | null {
  const api = useOfficeApi()
  const t = useT(PAPERS_NS)
  const [papers, setPapers] = useState<Papers | 'failed' | null>(null)
  const read = useCallback(() => void readPapers(api, shipmentId).then(setPapers, () => setPapers('failed')), [api, shipmentId])
  useEffect(read, [read])
  const asking = useAskForPaper({ shipmentId }, read)
  if (papers === null) return null
  if (papers === 'failed') return <p role="alert">{t('border.unread')}</p>
  return <PapersList papers={papers} rows={customsRows(papers)} prefix={prefix} shipmentId={shipmentId} busy={asking.busy} onAsk={asking.ask} />
}
