import { useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { askForPaper, type PaperRow } from './api'
import { PAPERS_NS } from './model'

/** "Ask Quality…": one press, one task; the message says whom. `of`: the shipment, or the order the window packs. */
export function useAskForPaper(of: { readonly shipmentId?: string; readonly salesOrderId?: string }, onAsked: () => void): { readonly ask: (row: PaperRow) => void; readonly busy: boolean } {
  const api = useOfficeApi()
  const t = useT(PAPERS_NS)
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (row: PaperRow) => {
    setBusy(true)
    try {
      const { name } = await askForPaper(api, { paper: row.paper, ...(row.product ? { styleId: row.product.styleId } : {}), ...of })
      toast(name ? t('asked.now', { name }) : t('asked.nobody'), name ? 'success' : 'warning')
      onAsked()
    } catch (error) {
      toast(isApiError(error) && ['conflict', 'invalid', 'forbidden'].includes(error.kind) && error.message ? error.message : t('asked.failed'), 'danger')
    } finally {
      setBusy(false)
    }
  }
  return { ask: (row) => (busy ? undefined : void run(row)), busy }
}
