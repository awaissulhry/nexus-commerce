'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { RULE_TABS, type RuleId, type RuleTab } from '@nexus/factory-domain/org/rules'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix, permissionCheck, usesPart } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { navPages, officeNavFor } from '../../../shell/nav/office-nav'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { readRules, type RuleFact } from './api'
import { cardOf, isRuleId } from './cards'
import { NS, rowsOf, tabOfRule, type Show } from './model'
import { RuleWindow } from './RuleWindow'
import { RulesListView } from './view/RulesListView'

const isTab = (value: string | null | undefined): value is RuleTab => (RULE_TABS as readonly string[]).includes(value ?? '')

/**
 * `/w/<company>/admin/rules` — Settings › Rules: every rule this person may read, in one read. `?in=<tab>`, `?show=changed` and
 * `?rule=<id>` (its window) open it there. The site is the one of the top bar, else `?site=`, else the first. The list is read again when
 * a window closes and when the person comes back to the tab.
 */
export function RulesListPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const companyId = session.company?.id ?? null
  const wanted = params?.get('rule')
  const [open, setOpen] = useState<RuleId | null>(isRuleId(wanted) ? wanted : null)
  const [tab, setTab] = useState<RuleTab>(() => (isRuleId(wanted) ? tabOfRule(wanted) : isTab(params?.get('in')) ? (params!.get('in') as RuleTab) : 'selling'))
  const [show, setShow] = useState<Show>(params?.get('show') === 'changed' ? 'changed' : 'all')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(params?.get('site') ?? null)
  const siteId = (scope.site ?? scope.sites.find((site) => site.id === picked) ?? scope.sites[0])?.id ?? null
  const [facts, setFacts] = useState<readonly RuleFact[] | null>(null)
  const [failed, setFailed] = useState(false)

  const read = useCallback(() => {
    if (!companyId) return
    readRules(api, { companyId, siteId }).then(
      (answer) => {
        setFacts(answer.rules)
        setFailed(false)
      },
      () => setFailed(true),
    )
  }, [api, companyId, siteId])
  useEffect(read, [read])
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && read()
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [read])

  /** The address says what is shown; with a window it also says the tab and the site its settings page reads there. */
  const write = useCallback(
    (next: { tab: RuleTab; show: Show; rule: RuleId | null }) => {
      const terms = new URLSearchParams()
      if (next.show === 'changed') terms.set('show', 'changed')
      else terms.set('in', next.tab)
      if (next.rule) {
        terms.set('rule', next.rule)
        const card = cardOf(next.rule)
        if (card.tab) terms.set('tab', card.tab)
        if (siteId) terms.set('site', siteId)
      }
      router.replace(`${pathname}?${terms.toString()}`, { scroll: false })
    },
    [pathname, router, siteId],
  )
  // A rule asked for by the address (the search, a link) gets the terms its page needs.
  useEffect(() => {
    if (open) write({ tab, show, rule: open })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page opens on a rule, or its site is known
  }, [siteId])

  const maySettings = useMemo(() => navPages(officeNavFor(permissionCheck(session.permissions))).some((page) => page.href === '/admin'), [session.permissions])
  const rows = useMemo(() => rowsOf(facts ?? [], (part) => usesPart(session, part)), [facts, session])
  const row = open ? (rows.find((entry) => entry.id === open) ?? null) : null
  return (
    <WithMessages namespaces={[NS, 'find']}>
      <RulesListView
        model={{
          state: failed ? 'failed' : facts === null ? 'loading' : 'ready',
          prefix: companyPrefix(session.company?.code ?? ''),
          rows,
          tab,
          show,
          query,
          sites: scope.site ? [] : scope.sites,
          siteId,
          mayAudit: session.permissions.includes('audit.view'),
          maySettings,
        }}
        actions={{
          onTab: (next) => {
            setTab(next)
            setShow('all')
            setQuery('')
            write({ tab: next, show: 'all', rule: null })
          },
          onShow: (next) => {
            setShow(next)
            write({ tab, show: next, rule: null })
          },
          onQuery: setQuery,
          onSite: setPicked,
          onChange: (next) => {
            setOpen(next.id)
            write({ tab, show, rule: next.id })
          },
          onRetry: read,
        }}
      />
      {row && (
        <RuleWindow
          key={row.id}
          row={row}
          siteId={siteId}
          onClose={() => {
            setOpen(null)
            write({ tab, show, rule: null })
            read()
          }}
        />
      )}
    </WithMessages>
  )
}
