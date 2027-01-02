'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserApi } from '../../lib/api/browser'
import { readCookie, writeCookie } from '../../lib/cookies'
import type { Person } from '../../lib/session/scope-memory'
import { useLiveChanges } from '../../record-panels/live'
import { NO_NOTICES, readShellNotices, type ShellNotices } from './notices'
import type { SaidOnTop } from './said-on-top'
import { TEST_MODE_EVENTS, testModeBanner, type TestModeRights } from './test-mode'
import { rememberSeen, RESTS_DAYS, restsNow, SEEN_AFTER_MS, TEST_MODE_COOKIE, whatIsSaid } from './test-mode-rest'
import type { SystemBanner } from './view/OfficeShellView'

/** A burst of changes (several sites switched) is one read. */
const SETTLE_MS = 800

/**
 * B-W2b-437: the shell's TEST MODE banner, live (test-mode.ts says what it shows). B-W2b-F49: ONE read for every office
 * person (`GET /shell/notices`) when the shell mounts (a page load) or the company changes — never on every page — then again
 * on a test-mode event and after a reconnect. The live layer sends shipping.test_mode_changed only to shipping.view and
 * e_invoicing.settings_changed only to invoices.view (their definitions' live permission): a person without them sees a
 * change at the next page load or reconnect. A failed read shows nothing (the banner is a reminder; each settings page says
 * the state in full).
 * B-W2b-F58: the same read says when the Owner's local test server hides the bar, and whether the API keeps a local mailbox
 * (the person menu then offers its page).
 * `first`: the answer the server had when it made the page (app/(office)/w/[company]/layout.tsx). The strip then stands there from the first moment;
 * asked by the browser alone it came after the page and pushed all of it down, 89 px on a desktop and 106 px on a phone.
 * The strip comes once in a while (test-mode-rest.ts): `firstRests` is what the server read of it in the cookie, `hide` is its cross.
 */
export function useShellNotices({ company, companyId, person, rights, first = null, firstRests = false }: { company: string; companyId: string | null; person: Person; rights: TestModeRights; first?: ShellNotices | null; firstRests?: boolean }): { testMode: SystemBanner | null; hide: () => void; saidOnTop: SaidOnTop | null; localMailbox: boolean; mail: ShellNotices['mail'] } {
  const api = useMemo(() => browserApi({ company }), [company])
  // What was read, the mark of it, and whether it rests: one state, so the strip is never drawn for a moment and taken away.
  const [{ notices, what, rests, putAway }, setRead] = useState(() => ({ notices: first ?? NO_NOTICES, what: first ? whatIsSaid(person, companyId, first.testModes) : null, rests: firstRests, putAway: false }))
  const take = useCallback(
    (answer: ShellNotices) => {
      const now = whatIsSaid(person, companyId, answer.testModes)
      const resting = restsNow(readCookie(TEST_MODE_COOKIE), now, Date.now())
      // The same again: a strip that stands there stays, one that was put away stays away.
      setRead((current) => (now !== null && now === current.what ? { ...current, notices: answer } : { notices: answer, what: now, rests: resting, putAway: false }))
    },
    [person, companyId],
  )
  const seq = useRef(0)
  const read = useCallback(async () => {
    const mine = ++seq.current
    const answer = await readShellNotices(api, companyId).catch(() => NO_NOTICES)
    if (mine === seq.current) take(answer)
  }, [api, companyId, take])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void read()
    }, SETTLE_MS)
  }, [read])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])

  // What the server asked while it made the page is the first answer (a new one when the company changes); it is not asked twice.
  const taken = useRef<ShellNotices | null>(null)
  useEffect(() => {
    if (first === null || taken.current === first) return void read()
    taken.current = first
    seq.current += 1
    take(first)
  }, [read, take, first])
  useLiveChanges({ onChange: (change) => (TEST_MODE_EVENTS.includes(change.type) || change.type === 'email.mailbox_changed') && soon(), onReconnect: soon })

  // A local test server keeps its mails; everywhere else a mail that can go does reach the customer.
  const strip = testModeBanner({ notices: notices.testModes, rights, mailIsReal: notices.mail?.ready === true && !notices.localMailbox })
  const stands = strip !== null && !rests
  const seen = useCallback(() => {
    if (what !== null) writeCookie(TEST_MODE_COOKIE, rememberSeen(readCookie(TEST_MODE_COOKIE), what, Date.now()), RESTS_DAYS)
  }, [what])
  const hide = useCallback(() => {
    seen()
    setRead((current) => ({ ...current, rests: true, putAway: true }))
  }, [seen])
  // It was in sight long enough to be read: it stays where it stands, and the next page that is loaded comes without it.
  useEffect(() => {
    if (!stands) return
    let reading: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      clearTimeout(reading)
      reading = document.visibilityState === 'visible' ? setTimeout(seen, SEEN_AFTER_MS) : undefined
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(reading)
      document.removeEventListener('visibilitychange', look)
    }
  }, [stands, seen])

  // What the pages under the strip need not say again, and what they say while it rests (said-on-top.ts). Who has just put it away has read it: no other
  // line comes in its place on this page.
  const saidOnTop = useMemo<SaidOnTop | null>(
    () => (notices === NO_NOTICES || notices.testModes.bannerHidden ? null : { companyId, resting: rests && !putAway ? notices.testModes.eInvoicingCompanies : null }),
    [notices, companyId, rests, putAway],
  )
  return { saidOnTop, testMode: stands ? strip : null, hide, localMailbox: notices.localMailbox, mail: notices.mail }
}
