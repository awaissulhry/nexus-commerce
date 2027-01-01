'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserApi } from '../../lib/api/browser'
import { useLiveChanges } from '../../record-panels/live'
import { NO_NOTICES, readShellNotices, type ShellNotices } from './notices'
import type { SaidOnTop } from './said-on-top'
import { TEST_MODE_EVENTS, testModeBanner, type TestModeRights } from './test-mode'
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
 */
export function useShellNotices(company: string, companyId: string | null, rights: TestModeRights, first: ShellNotices | null = null): { testMode: SystemBanner | null; saidOnTop: SaidOnTop | null; localMailbox: boolean; mail: ShellNotices['mail'] } {
  const api = useMemo(() => browserApi({ company }), [company])
  const [notices, setNotices] = useState<ShellNotices>(first ?? NO_NOTICES)
  const seq = useRef(0)
  const read = useCallback(async () => {
    const mine = ++seq.current
    const answer = await readShellNotices(api, companyId).catch(() => NO_NOTICES)
    if (mine === seq.current) setNotices(answer)
  }, [api, companyId])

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
    setNotices(first)
  }, [read, first])
  useLiveChanges({ onChange: (change) => (TEST_MODE_EVENTS.includes(change.type) || change.type === 'email.mailbox_changed') && soon(), onReconnect: soon })

  // What the pages under the strip need not say again (said-on-top.ts).
  const saidOnTop = useMemo(() => (notices === NO_NOTICES || notices.testModes.bannerHidden ? null : { companyId }), [notices, companyId])
  // A local test server keeps its mails; everywhere else a mail that can go does reach the customer.
  return { saidOnTop, testMode: testModeBanner({ notices: notices.testModes, rights, mailIsReal: notices.mail?.ready === true && !notices.localMailbox }), localMailbox: notices.localMailbox, mail: notices.mail }
}
