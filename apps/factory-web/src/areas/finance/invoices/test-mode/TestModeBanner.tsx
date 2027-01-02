'use client'

import { useCallback, useContext, useEffect, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { FirstRead } from '../../../../lib/stand-still/FirstRead'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { eInvoicingTouched, getEInvoicing, type CompanyEInvoicing } from './api'
import { bannerOf } from './model'
import { TestModeBannerView, TestModeLine } from './view/TestModeBannerView'
import { allSaidOnTop, EInvoicingSaidOnTop } from '../../../../shell/office/said-on-top'

/**
 * The test-mode banner's container (B-W2b-417): reads the e-invoicing settings of the companies the person sees (GET
 * /invoicing/e-invoicing/settings, invoices.view) and reads them again when someone goes live or back to test mode. A
 * failed read shows nothing (the banner is a reminder; Finance settings › E-invoicing says the state in full). `companyId`
 * narrows it to the one company a record belongs to. The strip over every page of the office says the same, with the way to the settings: under it this one
 * draws nothing and asks nothing (it came a second later and pushed the list down), unless a company is shown that the strip does not speak for. The strip
 * comes once in a while: while it rests, one quiet line stands here, from what the strip knows, so nobody waits for it and nothing is pushed.
 */
export function TestModeBanner({ companyId = null, always = false }: { companyId?: string | null; /** Also where the strip over every page says it: Finance settings, which say who answers. */ always?: boolean }) {
  const api = useOfficeApi()
  // owr-gh-s2-held-reads (glitch hunt, BASE sweep P3): the settings ask invoices.view; without it nothing is asked (it was a 403).
  const may = useOfficeSession().permissions.includes('invoices.view')
  const mine = useOfficeSession().companies
  const top = useContext(EInvoicingSaidOnTop)
  const saidOnTop = !always && allSaidOnTop(top, companyId ? [companyId] : mine.map((company) => company.id))
  const [companies, setCompanies] = useState<CompanyEInvoicing[] | null>(null)
  const read = useCallback(async () => {
    if (!may) return
    if (saidOnTop) return
    try {
      setCompanies(await getEInvoicing(api))
    } catch {
      setCompanies([])
    }
  }, [api, may, saidOnTop])
  useEffect(() => {
    void read()
  }, [read])
  const reread = useCoalesced(() => void read(), 800)
  useLive(
    (change) => {
      if (eInvoicingTouched(change)) reread()
    },
    () => reread(),
  )
  if (saidOnTop) {
    const resting = (top?.resting ?? []).filter((company) => !companyId || company.companyId === companyId)
    return resting.length === 0 ? null : <TestModeLine companies={companyId || mine.length < 2 ? [] : resting.map((company) => company.name)} />
  }
  // It stands over the whole page.
  if (!companies) return may ? <FirstRead page /> : null
  const model = bannerOf(always || !top || top.resting ? companies : companies.filter((company) => company.companyId !== top.companyId), companyId)
  // While the strip rests, the quiet line for all of them, also for a company it does not know.
  if (top?.resting && !always) return model.testing.length === 0 ? null : <TestModeLine companies={model.named ? model.testing.map((company) => company.legalName) : []} />
  // Of several companies, only those that the strip does not speak for.
  return <TestModeBannerView model={model} />
}
