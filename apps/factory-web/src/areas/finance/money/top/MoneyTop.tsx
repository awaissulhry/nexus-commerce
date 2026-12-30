'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { getMoneyNumbers, type MoneyNumbers } from '../../_shared/numbers/api'
import { MoneyTopView, type MoneyTab } from './MoneyTopView'

/**
 * The top of Finance › Money, the same on its three lists: how the money stands, and the tabs Came in · Bank · We must pay. Each tab is a page
 * with its own address, so an old link still opens. It reads its numbers itself and again when money moves. A tab the reader has no right to
 * is not there.
 */
export function MoneyTop({ tab }: { readonly tab: MoneyTab }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const prefix = usePathname().replace(/\/finance\/.*$/, '')
  const companyId = session.company?.id ?? null
  const held = new Set(session.permissions)
  const [numbers, setNumbers] = useState<MoneyNumbers | null>(null)
  const read = useCallback(async () => {
    if (!companyId) return
    // Numbers that cannot be read leave the page as it is: the lists below say their own trouble.
    setNumbers(await getMoneyNumbers(api, companyId).catch(() => null))
  }, [api, companyId])
  useEffect(() => {
    void read()
  }, [read])
  const again = useCoalesced(() => void read(), 1200)
  useLive((change) => {
    if (/^(payment|refund|old_invoice|bank_match|bank_statement|supplier_invoice|invoice)\./.test(change.type)) again()
  }, () => void read())
  return (
    <WithMessages namespaces={['finance-money', 'finance-desk', 'finance']}>
      <MoneyTopView prefix={prefix} tab={tab} numbers={numbers} tabs={{ in: held.has('payments.view'), bank: held.has('payments.bank.view'), pay: held.has('payables.view') }} onTab={(href) => router.push(href)} />
    </WithMessages>
  )
}
