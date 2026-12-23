'use client'

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { readPapers, type Papers } from './api'
import { customsRows, lawRows, PAPERS_NS } from './model'
import { useAskForPaper } from './use-ask'
import { PapersList } from './view/PapersList'

/**
 * The customs papers of goods that leave our warehouse over a border, before "Send on" is pressed: from where to where, who makes them, and
 * each with its one act. `law`: the papers of the law that are missing instead, each with "Ask Quality…", where a press was refused for them.
 * Reads the shipment's own papers; nothing of it stops the press.
 */
export interface BorderPapersProps {
  readonly shipmentId: string
  readonly prefix: string
  readonly law?: boolean
  /** `law` of some goods of the shipment only: the papers of these products. */
  readonly styleIds?: readonly string[] | undefined
  /** How many of the shown papers are missing, after every read: a page that waits for them goes on by itself. */
  readonly onRead?: (missing: number) => void
}

export function BorderPapers(props: BorderPapersProps): ReactElement {
  return (
    <WithMessages namespaces={[PAPERS_NS]}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ shipmentId, prefix, law = false, styleIds, onRead }: BorderPapersProps): ReactElement | null {
  const api = useOfficeApi()
  const t = useT(PAPERS_NS)
  const [papers, setPapers] = useState<Papers | 'failed' | null>(null)
  const tell = useRef(onRead)
  tell.current = onRead
  const products = styleIds?.join()
  const shownOf = useCallback((found: Papers) => (law ? lawRows(found).filter((row) => products === undefined || !row.product || products.split(',').includes(row.product.styleId)) : customsRows(found)), [law, products])
  const read = useCallback(
    () =>
      void readPapers(api, shipmentId).then(
        (found) => {
          setPapers(found)
          tell.current?.(shownOf(found).filter((row) => row.state === 'MISSING').length)
        },
        () => setPapers('failed'),
      ),
    [api, shipmentId, shownOf],
  )
  useEffect(read, [read])
  // A paper made in another tab is here when the person comes back.
  useEffect(() => {
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [read])
  const asking = useAskForPaper({ shipmentId }, read)
  if (papers === null) return null
  if (papers === 'failed') return <p role="alert">{t('border.unread')}</p>
  return <PapersList papers={papers} rows={shownOf(papers)} prefix={prefix} shipmentId={shipmentId} busy={asking.busy} onAsk={asking.ask} />
}
