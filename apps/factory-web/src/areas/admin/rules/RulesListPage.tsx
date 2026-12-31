'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { businessDate, businessDayRange } from '@nexus/factory-domain/core/time'
import { RULE_TABS, type RuleId, type RuleTab } from '@nexus/factory-domain/org/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix, permissionCheck, usesPart } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { navPages, officeNavFor } from '../../../shell/nav/office-nav'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import { StepUp } from '../shared/view/parts'
import { goBack, readRules, type RuleFact } from './api'
import { cardOf, isRuleId, windowOpens } from './cards'
import { asksWords, NS, rowsOf, tabOfRule, type RuleRow, type Show } from './model'
import { RuleWindow } from './RuleWindow'
import { RulesListView, type RuleBack } from './view/RulesListView'
import { addressAsks, RULE_TERM } from '../../../lib/rule-address/rule-address'

const isTab = (value: string | null | undefined): value is RuleTab => (RULE_TABS as readonly string[]).includes(value ?? '')

const changedWord = (changed: boolean, mine: boolean, month: boolean): string | null => (changed ? `changed${mine ? ' by me' : ''}${month ? ' this month' : ''}` : null)

/**
 * `/w/<company>/admin/rules` — Settings › Rules: every rule this person may read, in one read. `?in=<tab>`, `?show=changed` and
 * `?question=<id>` (its window; lib/rule-address) open it there. The site is the one of the top bar, else `?site=`, else the first. The list is read again when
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
  // A link of before said `?rule=`: it is said anew with this list's own word before the window reads the address.
  const wanted = params?.get(RULE_TERM) ?? params?.get('rule') ?? null
  // What the address asks for: a rule, else the list of what was changed, with "By me" and "This month"; null: only the list.
  const asked = wanted ?? changedWord(params?.get('show') === 'changed', params?.get('by') === 'me', params?.get('when') === 'month')
  const [address] = useState(() => addressAsks(asked))
  const [open, setOpen] = useState<RuleId | null>(isRuleId(wanted) ? wanted : null)
  /** Asked for while the window of a rule is open: another rule, or what was changed. It is shown when that window is closed. */
  const [next, setNext] = useState<RuleId | { readonly mine: boolean; readonly month: boolean } | null>(null)
  const [tab, setTab] = useState<RuleTab>(() => (isRuleId(wanted) ? tabOfRule(wanted) : isTab(params?.get('in')) ? (params!.get('in') as RuleTab) : 'selling'))
  const [show, setShow] = useState<Show>(params?.get('show') === 'changed' ? 'changed' : 'all')
  const [only, setOnly] = useState({ mine: params?.get('by') === 'me', month: params?.get('when') === 'month' })
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(params?.get('site') ?? null)
  const siteId = (scope.site ?? scope.sites.find((site) => site.id === picked) ?? scope.sites[0])?.id ?? null
  const [facts, setFacts] = useState<readonly RuleFact[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const [back, setBack] = useState<RuleBack>({ undoable: new Set(), busy: null, problem: null, asks: null })
  const pressed = useRef<{ readonly of: string; readonly key: string } | null>(null)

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

  /** One press: the usual answer again, or the one before it. A lost answer and the same press again are one act (the same key). */
  const onBack = async (row: RuleRow, undo: boolean, reason?: string) => {
    if (!companyId || back.busy) return
    const of = `${row.id}|${undo}|${siteId ?? ''}|${reason ?? ''}`
    if (pressed.current?.of !== of) pressed.current = { of, key: newIdempotencyKey() }
    const { key } = pressed.current
    setBack((now) => ({ ...now, busy: row.id, problem: null, asks: reason ? now.asks : null }))
    try {
      const { rule } = await guard('stepUp.sentence.default', () => goBack(api, { rule: row.id, companyId, siteId, undo, seen: row.now, ...(reason ? { reason } : {}) }, key))
      pressed.current = null
      setFacts((now) => (now ?? []).map((fact) => (fact.id === rule.id ? rule : fact)))
      setBack((now) => ({ undoable: new Set([...now.undoable].filter((id) => id !== row.id).concat(undo ? [] : [row.id])), busy: null, problem: null, asks: null }))
    } catch (error) {
      if (!isStepUpCancelled(error) && isApiError(error) && error.kind !== 'unavailable') pressed.current = null
      // The rule gets softer: its own part asks the person's words. The row asks them, and the same press goes again with them.
      if (asksWords(error)) return setBack((now) => ({ ...now, busy: null, problem: null, asks: { id: row.id, undo } }))
      setBack((now) => ({ ...now, busy: null, problem: isStepUpCancelled(error) ? null : { id: row.id, key: isApiError(error) && error.kind === 'conflict' ? 'refused.changed' : isApiError(error) && error.kind === 'forbidden' ? 'refused.right' : 'refused.other' } }))
      if (isApiError(error) && error.kind === 'conflict') read()
    }
  }

  /** The address says what is shown; with a window it also says the tab and the site its settings page reads there. */
  const write = useCallback(
    (next: { tab: RuleTab; show: Show; rule: RuleId | null }) => {
      const terms = new URLSearchParams()
      if (next.show === 'changed') {
        terms.set('show', 'changed')
        if (only.mine) terms.set('by', 'me')
        if (only.month) terms.set('when', 'month')
      }
      else terms.set('in', next.tab)
      if (next.rule) {
        terms.set(RULE_TERM, next.rule)
        const card = cardOf(next.rule)
        if (card.tab) terms.set('tab', card.tab)
        if (siteId) terms.set('site', siteId)
      }
      address.wrote(next.rule ?? changedWord(next.show === 'changed', only.mine, only.month))
      router.replace(`${pathname}?${terms.toString()}`, { scroll: false })
    },
    [address, pathname, router, siteId, only],
  )
  // "By me" and "This month" stand in the address, so the list can be sent.
  useEffect(() => {
    if (show === 'changed' && !open) write({ tab, show, rule: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when one of the two was pressed
  }, [only])
  // A rule asked for by the address (the search, a link) gets the terms its page needs.
  useEffect(() => {
    if (open) write({ tab, show, rule: open })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page opens on a rule, or its site is known
  }, [siteId])
  const openRule = (rule: RuleId) => {
    setNext(null)
    setOpen(rule)
    setTab(tabOfRule(rule))
    write({ tab: tabOfRule(rule), show, rule })
  }
  const showChanged = (changed: { readonly mine: boolean; readonly month: boolean }) => {
    setNext(null)
    setOpen(null)
    setShow('changed')
    setOnly({ mine: changed.mine, month: changed.month })
  }
  /** The open window closes first, and says what is not saved. The page in it goes on reading its own terms. */
  const after = (what: NonNullable<typeof next>) => {
    setNext(what)
    if (open) write({ tab, show, rule: open })
  }
  // Asked for while the list stands open already (the search, the bell): the rule's window opens, or what was changed is shown.
  useEffect(() => {
    if (!address.asks(asked)) return
    if (isRuleId(wanted)) {
      if (open && open !== wanted) return after(wanted)
      openRule(wanted)
    } else if (params?.get('show') === 'changed') {
      const changed = { mine: params.get('by') === 'me', month: params.get('when') === 'month' }
      if (open) return after(changed)
      showChanged(changed)
      read()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the address asks for something else
  }, [asked])

  const maySettings = useMemo(() => navPages(officeNavFor(permissionCheck(session.permissions))).some((page) => page.href === '/admin'), [session.permissions])
  const can = useMemo(() => permissionCheck(session.permissions), [session.permissions])
  const rows = useMemo(() => rowsOf(facts ?? [], (part) => usesPart(session, part)), [facts, session])
  const row = open ? (rows.find((entry) => entry.id === open) ?? null) : null
  return (
    <WithMessages namespaces={[NS, 'find', 'admin']}>
      <StepUp model={stepUp} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} />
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
          ...only,
          monthStart: businessDayRange(`${businessDate(new Date()).slice(0, 7)}-01`).start.toISOString(),
          back,
          opens: (rule) => windowOpens(rule, can),
          mayAudit: session.permissions.includes('audit.read'),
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
          onStay: () => setBack((now) => ({ ...now, asks: null, problem: null })),
          onBack: (row, undo, reason) => void onBack(row, undo, reason),
          onOnly: (next) => setOnly((now) => ({ ...now, ...next })),
          onQuery: setQuery,
          onSite: setPicked,
          onChange: (next) => {
            setOpen(next.id)
            write({ tab, show, rule: next.id })
          },
          onRetry: read,
        }}
      />
      {row && windowOpens(row.id, can) && (
        <RuleWindow
          key={row.id}
          row={row}
          siteId={siteId}
          currency={rows.map((entry) => entry.cost?.currency ?? entry.price?.currency).find(Boolean) ?? null}
          leaving={next !== null}
          onClose={() => {
            if (next) {
              read()
              return typeof next === 'string' ? openRule(next) : showChanged(next)
            }
            setOpen(null)
            write({ tab, show, rule: null })
            read()
          }}
        />
      )}
    </WithMessages>
  )
}
