'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { phonesLineOf, readPhones } from './model'
import { useMine } from './use-mine'
import { CallPhonesView, type CallPhonesModel } from './view/CallPhonesView'

/**
 * Which phones ring when somebody needs help, and which do not, for the people who keep the help calls (production.calls.manage; nobody else
 * sees the card): on Production › Help calls for its site, and above the people of the floor (Admin › Users) for every site (`siteId` null).
 */
export function CallPhones(props: { siteId: string | null; siteName: string | null; prefix: string }) {
  if (!useOfficeSession().permissions.includes('production.calls.manage')) return null
  return (
    <WithMessages namespaces={['production-call-phones', 'ds-words']}>
      <Container {...props} />
    </WithMessages>
  )
}

function Container({ siteId, siteName, prefix }: { siteId: string | null; siteName: string | null; prefix: string }) {
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  const mine = useMine()
  const [phones, setPhones] = useState<CallPhonesModel['phones']>({ status: 'loading' })
  const [open, setOpen] = useState(false)
  const read = useCallback(async () => {
    try {
      const answer = await readPhones(api, siteId)
      setPhones({ status: 'ready', switchedOn: answer.ready, line: phonesLineOf(answer) })
    } catch {
      setPhones({ status: 'error' })
    }
  }, [api, siteId])
  useEffect(() => {
    void read()
    // A phone changes its state on the floor, not here: read again when the page is looked at again.
    const look = () => (document.visibilityState === 'visible' ? void read() : undefined)
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [read])
  return <CallPhonesView model={{ phones, siteName, open, mine: mine.state, devicesHref: permissions.includes('devices.view') ? `${prefix}/admin/devices` : null }} actions={{ onOpen: setOpen, onRetry: () => void read(), onMine: mine.press }} />
}
