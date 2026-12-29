'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { recordHref, SIDES } from '../../../parties/_shared/model'
import { NS as NEW_BRAND_NS } from '../new-brand/model'
import { NewBrand } from '../new-brand/NewBrand'
import { filterCounts, FILTERS, NS, rowActs, shownBrands, type Filter } from './model'
import { useLogins } from './use-logins'
import { LoginsCardView, LoginsListView } from './view/LoginsView'

/**
 * The containers of the logins: the list of every brand (Customers › Logins, `?tab=logins`; the filter stands in the address, `show=`, so
 * a door can open it on "Asks for a link") and the card of one organisation (a customer's People, a supplier's portal). Both draw the
 * same rows and mount the same windows (use-logins.tsx).
 */

const NAMESPACES = [NS, NEW_BRAND_NS, 'portal-access']
/** Brands drawn at first, and with each "Show more". */
const PAGE = 40

export function LoginsList() {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <List />
    </WithMessages>
  )
}

const filterOf = (value: string | null | undefined): Filter => FILTERS.find((filter) => filter === value?.toUpperCase()) ?? 'ALL'

function List() {
  const access = useT('portal-access')
  const session = useOfficeSession()
  const search = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const { answer, problem, retry, open, preview, rules, askRules, windows } = useLogins(null)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [making, setMaking] = useState(false)
  const prefix = companyPrefix(session.company?.code ?? '')
  const all = useMemo(() => answer?.brands ?? [], [answer])
  const filters = useMemo(() => filterCounts(all), [all])
  const asked = filterOf(search?.get('show'))
  // A filter that emptied itself (the last link was used) falls back to everybody.
  const filter = filters.some((entry) => entry.filter === asked) ? asked : 'ALL'
  const brands = useMemo(() => shownBrands(all, filter, query), [all, filter, query])
  const pick = (next: Filter) => {
    const params = new URLSearchParams(search?.toString() ?? '')
    if (next === 'ALL') params.delete('show')
    else params.set('show', next.toLowerCase())
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    setShown(PAGE)
  }
  return (
    <>
      <LoginsListView
        model={{ answer, problem: problem ? access(problem) : null, now: new Date().toISOString(), filter, filters, query, brands, shown, hrefOf: (brand) => recordHref(prefix, SIDES[brand.customer ? 'customers' : 'suppliers'], brand.party.id, brand.customer ? 'people' : 'portal'), newBrand: session.permissions.includes('parties.manage'), rules }}
        actions={{ onAskRules: askRules, onFilter: pick, onQuery: setQuery, onMore: () => setShown((now) => now + PAGE), onNewBrand: () => setMaking(true), onOpen: open, onPreview: preview, onRetry: retry }}
      />
      {windows}
      <NewBrand open={making} onClose={() => setMaking(false)} onChanged={retry} />
    </>
  )
}

/**
 * Who of ONE organisation can sign in. The host draws it only for a reader who may see logins (partners.view). `invites`: the card also
 * answers `?invite=<e-mail>&inviteName=` (a contact's "Invite to the portal"): its window opens once with that person, then the address
 * drops it.
 */
export function LoginsCard({ partyId, invites = false }: { readonly partyId: string; readonly invites?: boolean }) {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <One partyId={partyId} invites={invites} />
    </WithMessages>
  )
}

function One({ partyId, invites }: { readonly partyId: string; readonly invites: boolean }) {
  const access = useT('portal-access')
  const { answer, problem, retry, open, preview, rules, askRules, windows } = useLogins(partyId)
  const search = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const brand = answer?.brands[0] ?? null
  const answered = useRef(false)
  const asked = useRef(false)
  // `?login=<e-mail>`: what this person may do opens once (from a window that sends a paper with prices), then the address drops it.
  useEffect(() => {
    const email = search?.get('login')?.trim().toLowerCase()
    if (!email || !brand || asked.current) return
    asked.current = true
    const person = brand.people.find((entry) => entry.email.toLowerCase() === email)
    if (person && rowActs(person, brand.may).menu.includes('change')) open({ kind: 'change', brand, person })
    const left = new URLSearchParams(search?.toString() ?? '')
    left.delete('login')
    router.replace(`${pathname}?${left.toString()}`, { scroll: false })
    // Once, when the organisation is read.
  }, [brand])
  useEffect(() => {
    const email = search?.get('invite')?.trim()
    if (!invites || !email || !brand || answered.current) return
    answered.current = true
    if (brand.may.invite && !brand.closed) open({ kind: 'invite', brand, person: null, start: { name: search?.get('inviteName')?.trim() ?? '', email } })
    const left = new URLSearchParams(search?.toString() ?? '')
    left.delete('invite')
    left.delete('inviteName')
    router.replace(`${pathname}?${left.toString()}`, { scroll: false })
    // Once, when the organisation is read.
  }, [brand, invites])
  return (
    <>
      <LoginsCardView model={{ brand, rules: rules.find((entry) => entry.companyId === brand?.rulesMissingAt) ?? null, problem: problem ? access(problem) : null, now: new Date().toISOString() }} actions={{ onAskRules: askRules, onOpen: open, onPreview: preview, onRetry: retry }} />
      {windows}
    </>
  )
}
