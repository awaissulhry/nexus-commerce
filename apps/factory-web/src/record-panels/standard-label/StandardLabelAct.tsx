'use client'

import { useRef, useState } from 'react'
import { newIdempotencyKey } from '../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { WithMessages } from '../i18n'
import { makeStandardLabel } from './api'
import { labelProblems, labelsHref, mayMakeLabel, STANDARD_LABEL_NS } from './model'
import { StandardLabelView } from './view/StandardLabelView'

/**
 * "Make the standard label" for ONE product, on the page that stopped for it: one press makes the label from the product's own facts
 * (maker, fibres, languages; size, class and number come at each print), and the page goes on (`onMade`: it reads again). What a label
 * may not go without is named, with the way to the label's own page.
 */
export function StandardLabelAct({ styleId, onMade }: { readonly styleId: string; readonly onMade: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<readonly string[]>([])
  const key = useRef<string | null>(null)
  const companyId = session.company?.id
  const make = async () => {
    if (busy) return
    setBusy(true)
    setProblems([])
    key.current ??= newIdempotencyKey()
    try {
      await makeStandardLabel(api, { styleId, ...(companyId ? { companyId } : {}) }, key.current)
      onMade()
    } catch (error) {
      setProblems(labelProblems(error))
    } finally {
      key.current = null
      setBusy(false)
    }
  }
  return (
    <WithMessages namespaces={[STANDARD_LABEL_NS]}>
      <StandardLabelView model={{ may: mayMakeLabel(session.permissions), busy, problems, href: labelsHref(companyPrefix(session.company?.code ?? ''), styleId) }} onMake={() => void make()} />
    </WithMessages>
  )
}
