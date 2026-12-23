'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { permissionCheck } from '../../../lib/session/session'
import { officeNavFor } from '../../../shell/nav/office-nav'
import { areaReportPages } from '../../../shell/nav/short-menu'
import { getLibrary, type Library } from './api'
import { libraryAddressOf, libraryHref, readProblem, reportHref, reportsCanOf, type LibraryAddress } from './model'
import { LibraryView } from './view/LibraryView'
// B-W2b-435 (ANA-032): the owner daily digest, below the library (design home.reports `digest`).
import { DigestSection } from './digest/DigestSection'

/**
 * `/w/<company>/home/reports?q=&area=&outside=1` (SCR-104, the library): reads the pack once (GET /reports: every report
 * with what the person may do with it, and when they last ran it: B-W2b-24) and keeps the search and the chips in the address. Without home.reports.view the
 * page says so and asks the API nothing.
 */
export function ReportsPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/home\/reports\/?$/, '')
  const can = useMemo(() => reportsCanOf(session.permissions), [session.permissions])
  // The search and the chips answer at once (state here) and are kept in the address; an address that changes from
  // outside (back, a link) is taken over, never one this page just wrote (its replace may land after the next keystroke).
  const [address, setAddress] = useState<LibraryAddress>(() => libraryAddressOf(params))
  const written = useRef<Set<string>>(new Set())
  useEffect(() => {
    const fromUrl = libraryAddressOf(params)
    const href = libraryHref('', fromUrl)
    if (written.current.has(href)) {
      written.current.delete(href)
      return
    }
    setAddress(fromUrl)
  }, [params])
  const pages = useMemo(() => areaReportPages(officeNavFor(permissionCheck(session.permissions))), [session.permissions])
  const [library, setLibrary] = useState<{ value: Library | null; problem: string | null }>({ value: null, problem: null })

  const load = useCallback(async () => {
    if (!can.view) return
    try {
      setLibrary({ value: await getLibrary(api), problem: null })
    } catch (error) {
      setLibrary((current) => ({ value: current.value, problem: readProblem(error) }))
    }
  }, [api, can.view])

  useEffect(() => {
    void load()
  }, [load])

  const view = (
    <LibraryView
      model={{ can, prefix, address, library, pages }}
      actions={{
        onAddress: (next: LibraryAddress) => {
          setAddress(next)
          written.current.add(libraryHref('', next))
          router.replace(libraryHref(prefix, next), { scroll: false })
        },
        onRetry: () => void load(),
        onOpen: (key) => router.push(reportHref(prefix, key)),
      }}
    />
  )
  if (!can.view) return view
  return (
    <div className="fw-rep">
      {view}
      <DigestSection />
    </div>
  )
}
