'use client'

import { useEffect, useRef } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useAskToBuy } from './AskToBuy'

/** "Ask to buy…" from every page (the search): the same window as on Requests to buy; it opens at once and tells when it is closed. */
export function AskAnywhere({ onClose, onChanged }: { readonly open: boolean; readonly onClose: () => void; readonly onChanged?: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { open, model, element } = useAskToBuy({ api, prefix: companyPrefix(session.company?.code ?? ''), permissions: session.permissions, onAsked: onChanged })
  const shown = useRef(false)
  const start = useRef(open)
  useEffect(() => start.current(null), [])
  useEffect(() => {
    if (model) shown.current = true
    else if (shown.current) onClose()
  }, [model, onClose])
  return <>{element}</>
}
