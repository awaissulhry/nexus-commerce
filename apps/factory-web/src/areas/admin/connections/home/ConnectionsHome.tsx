'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import type { MailboxProblem, MailboxService } from '@nexus/factory-domain/email/mailbox'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { proveCode } from '../../../sales/customers/new-brand/prove-code'
import { listCompanies } from '../../shared/api'
import { stepUpProblem } from '../../shared/model'
import { listAccounts, setPaused, type IntegrationAccount } from '../api'
import { listBlocked, unblockAddress, type BlockedAddress } from '../delivery/api'
import { blockAddress, checkAccount, connectMailbox, disconnectMailbox, readMailbox, readNotGone, readWaited, sendAgain, sendPaper, sendPerson, setDailyLimit, setReturned, stopMail, testMailbox, type MailboxState, type NotGoneMail, type Tried, type Waited } from './api'
import { canAskReturned, checkable, draftProblems, EMPTY_DRAFT, linesOf, NS, refusalKey, serviceWord, tickedAtFirst, waitedCount, type CompanyRow, type DraftProblems, type Line, type LineAct, type MailboxDraft, type View } from './model'
import { ConnectionsHomeView } from './view/ConnectionsHomeView'
import { MailCard } from './view/MailCard'
import { BlockedList, HowToWindow, LetWindow, MovedWindow, NotSentList, StopWindow, TwiceWindow } from './view/MailLists'
import { DisconnectWindow, MailboxWindow, PauseWindow, ReturnedWindow } from './view/MailboxWindow'
import { CodesWindow, WaitedWindow, type CodeToTell } from './view/WaitedWindow'

/**
 * `/w/<company>/admin/connections`: the lines, the mailbox's windows, the mails that did not go and the blocked addresses (`?view=`).
 * The page of before stands behind "For a technician" (`?view=technician`, ConnectionsPage.tsx). The app password lives in the window's
 * draft only: it is cleared with the window, and never kept in the address, the browser's storage or a message.
 */

const NAMESPACES = [NS, 'admin-connections', 'admin']
const LIVE = new Set(['email.mailbox_changed', 'integration.account_tested', 'email.status_changed'])

export function ConnectionsHome({ view }: { readonly view: View }) {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <Home view={view} />
    </WithMessages>
  )
}

type Open = { readonly kind: 'connect'; readonly again: boolean; readonly only?: 'KEY'; /** The mailbox that was connected when the window opened. */ readonly was: string | null } | { readonly kind: 'disconnect' } | { readonly kind: 'pause' } | { readonly kind: 'returned' } | { readonly kind: 'stop' | 'moved'; readonly mail: NotGoneMail } | { readonly kind: 'waited' } | { readonly kind: 'codes'; readonly codes: readonly CodeToTell[] } | { readonly kind: 'tax' | 'carrier' } | { readonly kind: 'twice'; readonly mail: NotGoneMail } | { readonly kind: 'let'; readonly row: BlockedAddress }

function Home({ view }: { readonly view: View }) {
  const t = useT(NS)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const search = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const readsMail = held.has('email.delivery.view')

  const [now, setNow] = useState(() => new Date().toISOString())
  const [mail, setMail] = useState<MailboxState | null>(null)
  const [accounts, setAccounts] = useState<readonly IntegrationAccount[] | null>(null)
  const [companies, setCompanies] = useState<readonly CompanyRow[]>([])
  const [waited, setWaited] = useState<Waited | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notSent, setNotSent] = useState<{ mails: readonly NotGoneMail[] | null; next: string | null; count: number | null; problem: string | null }>({ mails: null, next: null, count: null, problem: null })
  const [blocked, setBlocked] = useState<{ rows: readonly BlockedAddress[] | null; canLet: boolean; problem: string | null }>({ rows: null, canLet: false, problem: null })
  const [open, setOpen] = useState<Open | null>(null)
  const [busy, setBusy] = useState(false)
  const [busyMail, setBusyMail] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  const [draft, setDraft] = useState<MailboxDraft>(EMPTY_DRAFT)
  const [wrong, setWrong] = useState<DraftProblems>({})
  const [help, setHelp] = useState(false)
  const [said, setSaid] = useState<MailboxProblem | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [done, setDone] = useState<Tried | null>(null)
  const [asksReturned, setAsksReturned] = useState(false)
  const [asksCode, setAsksCode] = useState(false)
  const [code, setCode] = useState('')
  const [codeProblem, setCodeProblem] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [gone, setGone] = useState<number | null>(null)

  /** Why the app said no, in words of this page. */
  const words = useCallback(
    (error: unknown): string => {
      if (!isApiError(error)) return t('failed')
      if (error.kind === 'forbidden') return t('noRight')
      const known = refusalKey(error.issues.map(issuePath))
      if (known) return t(known)
      if (error.kind === 'conflict' || error.kind === 'invalid') return t('refused', { why: error.message })
      return t('failed')
    },
    [t],
  )

  const loadHome = useCallback(async () => {
    setNow(new Date().toISOString())
    try {
      const [state, rows, all] = await Promise.all([readMailbox(api), listAccounts(api), held.has('companies.view') ? listCompanies(api).catch(() => []) : Promise.resolve([])])
      setMail(state)
      setAccounts(rows)
      setCompanies(all.length > 0 ? all.filter((row) => row.status === 'ACTIVE').map((row) => ({ id: row.id, name: row.tradeName ?? row.legalName, country: row.country })) : session.companies.map((row) => ({ id: row.id, name: row.name, country: null })))
      setProblem(null)
      setWaited(state.status === 'NOT_CONNECTED' && !state.otherSender ? null : await readWaited(api).catch(() => null))
    } catch (error) {
      setProblem(words(error))
    }
  }, [api, held, session.companies, words])

  const loadNotSent = useCallback(
    async (before: string | null = null) => {
      if (!readsMail) return
      try {
        const page = await readNotGone(api, before)
        setNotSent((current) => ({ mails: before ? [...(current.mails ?? []), ...page.mails] : page.mails, next: page.nextBefore, count: page.notGone, problem: null }))
      } catch (error) {
        setNotSent((current) => ({ ...current, problem: words(error) }))
      }
    },
    [api, readsMail, words],
  )

  const loadBlocked = useCallback(async () => {
    if (!readsMail) return
    try {
      const page = await listBlocked(api, { state: 'BLOCKED', limit: 100 })
      setBlocked({ rows: page.addresses, canLet: page.canUnblock, problem: null })
    } catch (error) {
      setBlocked({ rows: null, canLet: false, problem: words(error) })
    }
  }, [api, readsMail, words])

  useEffect(() => void loadHome(), [loadHome])
  useEffect(() => void loadNotSent(), [loadNotSent])
  useEffect(() => {
    if (view === 'blocked') void loadBlocked()
  }, [view, loadBlocked])
  const late = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (late.current && clearTimeout(late.current)), [])
  const soon = () => {
    // Many mails move at once: one read a moment later.
    if (late.current) clearTimeout(late.current)
    late.current = setTimeout(() => {
      void loadHome()
      void loadNotSent()
    }, 800)
  }
  useLiveBus({ onChange: (change) => LIVE.has(change.type) && soon(), onReconnect: soon })

  const hrefOf = (next: View) => {
    const params = new URLSearchParams(search?.toString() ?? '')
    if (next === 'connections') params.delete('view')
    else params.set('view', next)
    const query = params.toString()
    return query ? `${pathname}?${query}` : (pathname ?? '')
  }

  const close = () => {
    setOpen(null)
    setDraft(EMPTY_DRAFT) // the password goes with the window
    setWrong({})
    setHelp(false)
    setSaid(null)
    setRefused(null)
    setDone(null)
    setAsksCode(false)
    setCode('')
    setCodeProblem(null)
    setGone(null)
  }

  /** Runs an act that may ask for a fresh code: the code is asked inside the open window, and one press does both. */
  const proved = async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setRefused(null)
    setCodeProblem(null)
    if (asksCode && code.length === 6) {
      try {
        await proveCode(api, code)
        setAsksCode(false)
      } catch (error) {
        setCode('')
        setCodeProblem(t2(stepUpProblem(error)))
        return null
      }
    }
    try {
      return await work()
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') {
        setAsksCode(true)
        setCode('')
        return null
      }
      setRefused(words(error))
      return null
    }
  }
  const t2 = useT('admin')

  /** `only`: a new password for the mailbox that is connected; `other`: the field for another address waits empty. */
  const openConnect = (again: boolean, how: { readonly only?: 'KEY'; readonly other?: boolean } = {}) => {
    const known = how.other ? null : mail?.mailbox
    setDraft(known ? { ...EMPTY_DRAFT, service: known.service, address: known.address, returned: known.returned.on, ...(known.service === 'OTHER' ? { host: known.host, port: known.port === 587 ? 587 : 465 } : {}) } : EMPTY_DRAFT)
    setSaid(again ? (known?.problem?.code ?? null) : null)
    setOpen({ kind: 'connect', again, was: mail?.mailbox?.address ?? null, ...(how.only ? { only: how.only } : {}) })
  }

  // Asked for from another page (Today, the bell: `?connect=1`): the window stands open at once, when there is something to repair.
  const connectAsked = search?.get('connect') === '1'
  useEffect(() => {
    if (!connectAsked || !mail) return
    const params = new URLSearchParams(search?.toString() ?? '')
    params.delete('connect')
    router.replace(params.size > 0 ? `${pathname}?${params.toString()}` : (pathname ?? ''))
    if (mail.canManage && (mail.status === 'STOPPED' || mail.status === 'NOT_CONNECTED')) openConnect(mail.status === 'STOPPED')
    // Once, when the mailbox was read.
  }, [connectAsked, mail])

  const submitConnect = async () => {
    const missing = draftProblems(draft)
    setWrong(missing)
    if (Object.keys(missing).length > 0) return
    setBusy(true)
    setSaid(null)
    const answer = await proved(() => connectMailbox(api, { ...(open?.kind === 'connect' ? { was: open.was } : {}), service: draft.service, address: draft.address.trim(), password: draft.password, ...(draft.service === 'OTHER' ? { host: draft.host.trim(), port: draft.port } : {}), ...(!(open?.kind === 'connect' && open.only) && canAskReturned(draft, mail?.mode ?? 'LIVE') ? { returned: draft.returned } : {}) }))
    setBusy(false)
    if (!answer) return
    setMail(answer.state)
    if (answer.problem) return setSaid(answer.problem)
    setDraft((current) => ({ ...current, password: '' }))
    setDone(answer)
    // Asked once, of a mailbox that is new here: whoever kept the same one has answered already.
    const { mailbox } = answer.state
    setAsksReturned(open?.kind === 'connect' && !open.only && mailbox?.address !== open.was && mailbox?.returned.possible === true && !mailbox.returned.on)
    void loadHome()
    void loadNotSent()
  }

  const submitDisconnect = async () => {
    if (!mail?.mailbox) return
    setBusy(true)
    const { version } = mail.mailbox
    const answer = await proved(() => disconnectMailbox(api, version))
    setBusy(false)
    if (!answer) return
    close()
    setMail(answer.state)
    toast(t('said.disconnected'), 'success')
    void loadHome()
    void loadNotSent()
  }

  const openWaited = () => {
    if (!waited) return
    close()
    setTicked(new Set(tickedAtFirst(waited)))
    setOpen({ kind: 'waited' })
  }

  const submitWaited = async () => {
    if (!waited) return
    const people = waited.people.filter((person) => ticked.has(person.invitationId))
    const papers = waited.papers.filter((paper) => ticked.has(paper.id))
    const codes: CodeToTell[] = []
    const all = [...people.map((person) => () => sendPerson(api, person, (told) => codes.push({ name: person.name, code: told }))), ...papers.map((paper) => () => sendPaper(api, paper))]
    setBusy(true)
    let went = 0
    let first = true
    for (const send of all) {
      // The first one may ask for the code; the rest go under it. One that does not go stays in the list.
      const outcome = first ? await proved(send) : await send().catch(() => false)
      if (first && outcome === null) {
        setBusy(false)
        return
      }
      first = false
      if (outcome) went++
      setGone(went)
    }
    setBusy(false)
    close()
    if (codes.length > 0) setOpen({ kind: 'codes', codes })
    toast(went === all.length ? t('said.sent', { count: went }) : t('said.sentSome', { gone: went, count: all.length }), went === all.length ? 'success' : 'warning')
    void loadHome()
    void loadNotSent()
  }

  const saidOf = (service: MailboxService, code: MailboxProblem) => t('said.testBad', { service: t(`service.${serviceWord(service)}`), why: t(`problem.${code}.short`) })

  const onTest = async () => {
    setBusy(true)
    try {
      const answer = await testMailbox(api)
      setMail(answer.state)
      if (answer.problem) toast(saidOf(answer.state.mailbox?.service ?? 'OTHER', answer.problem), 'danger')
      else toast(t('said.tested', { to: answer.test?.to ?? '' }), 'success')
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusy(false)
      void loadHome()
    }
  }

  /** Paused: said, with "Undo" (go on needs no code). */
  const paused = (accountId: string, version: number) =>
    doneWithUndo({
      message: t('said.paused'),
      undone: t('said.goesOn'),
      undo: async () => {
        await setPaused(api, accountId, false, { version })
      },
      onAnswer: () => void loadHome(),
    })

  const onPause = async (pause: boolean) => {
    const known = mail?.mailbox
    if (!known) return
    setBusy(true)
    try {
      const after = await setPaused(api, known.accountId, pause, { version: known.version })
      if (pause) paused(known.accountId, after.version)
      else toast(t('said.goesOn'), 'success')
    } catch (error) {
      // Every mail of the factory stops: a fresh code first, asked in a window that says it.
      if (isApiError(error) && error.kind === 'step_up') {
        setAsksCode(true)
        setOpen({ kind: 'pause' })
      } else toast(words(error), 'danger')
    } finally {
      setBusy(false)
      void loadHome()
    }
  }

  const submitPause = async () => {
    const known = mail?.mailbox
    if (!known) return
    setBusy(true)
    const after = await proved(() => setPaused(api, known.accountId, true, { version: known.version }))
    setBusy(false)
    if (!after) return
    close()
    paused(known.accountId, after.version)
    void loadHome()
  }

  const stop = async (row: NotGoneMail) => {
    setBusyMail(row.id)
    setRefused(null)
    try {
      await stopMail(api, row.id)
      setOpen(null)
      toast(t('said.stopped'), 'success')
    } catch (error) {
      setRefused(words(error))
    } finally {
      setBusyMail(null)
      void loadNotSent()
      void loadHome()
    }
  }

  const onAct = (act: LineAct, _line: Line) => {
    if (act === 'connect') return openConnect(false)
    if (act === 'reconnect') return openConnect(true)
    if (act === 'pause' || act === 'goOn') return void onPause(act === 'pause')
    if (act === 'howTax' || act === 'howCarrier') return setOpen({ kind: act === 'howTax' ? 'tax' : 'carrier' })
    router.push(hrefOf('technician'))
  }

  const onCheckAll = async () => {
    setChecking(true)
    const rows = checkable(accounts ?? [])
    const answers = await Promise.all(rows.map((row) => checkAccount(api, row.id).catch(() => false)))
    const bad = answers.filter((good) => !good).length
    toast(bad > 0 ? t('checkedBad', { count: bad }) : t('checked', { count: rows.length }), bad > 0 ? 'warning' : 'success')
    setChecking(false)
    void loadHome()
  }

  const again = async (row: NotGoneMail, said: { twice?: boolean; newAddresses?: readonly string[] } = {}) => {
    setBusyMail(row.id)
    try {
      const answer = await sendAgain(api, row.id, said)
      toast(t('said.again', { from: answer.from }), 'success')
      setOpen(null)
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusyMail(null)
      void loadNotSent()
      void loadHome()
    }
  }

  const block = async (row: NotGoneMail) => {
    setBusyMail(row.id)
    try {
      await blockAddress(api, row.id)
      toast(t('said.blocked'), 'success')
    } catch (error) {
      toast(words(error), 'danger')
    } finally {
      setBusyMail(null)
      void loadNotSent()
      void loadBlocked()
    }
  }

  const let_ = async (row: BlockedAddress) => {
    setBusy(true)
    setRefused(null)
    try {
      await unblockAddress(api, row.id, { version: row.version, reason: t('let.reason') })
      setOpen(null)
      toast(t('said.let', { address: row.address }), 'success')
    } catch (error) {
      setRefused(words(error))
    } finally {
      setBusy(false)
      void loadBlocked()
    }
  }

  const lines = mail && accounts ? linesOf(mail, accounts, companies) : null
  const asked = { asksCode, code, codeProblem, refused, busy }
  let window: ReactNode = null
  if (open?.kind === 'connect') {
    window = (
      <MailboxWindow
        model={{ ...asked, draft, again: open.again, only: open.only ?? null, connected: mail?.mailbox?.address ?? null, works: mail?.status === 'WORKS' || mail?.status === 'RESTS', waiting: mail?.queue?.waiting?.count ?? 0, mode: mail?.mode ?? 'LIVE', wrong, help, problem: said, done, now, waited: waitedCount(waited), asksReturned }}
        actions={{ onReturned: () => void yesReturned(), onDraft: (next) => (setDraft(next), setWrong({})), onHelp: setHelp, onCode: setCode, onSubmit: () => void submitConnect(), onWaited: openWaited, onClose: close }}
      />
    )
  } else if (open?.kind === 'disconnect' && mail?.mailbox) {
    window = <DisconnectWindow model={{ ...asked, address: mail.mailbox.address, waiting: mail.queue?.waiting?.count ?? 0 }} actions={{ onCode: setCode, onSubmit: () => void submitDisconnect(), onClose: close }} />
  } else if (open?.kind === 'pause' && mail?.mailbox) {
    window = <PauseWindow model={{ ...asked, address: mail.mailbox.address }} actions={{ onCode: setCode, onSubmit: () => void submitPause(), onClose: close }} />
  } else if (open?.kind === 'returned' && mail?.mailbox) {
    window = <ReturnedWindow model={{ ...asked, address: mail.mailbox.address }} actions={{ onCode: setCode, onSubmit: () => void submitReturned(), onClose: close }} />
  } else if (open?.kind === 'codes') {
    window = <CodesWindow codes={open.codes} onClose={close} />
  } else if (open?.kind === 'waited' && waited) {
    window = (
      <WaitedWindow
        model={{ ...asked, waited, ticked, gone: busy ? gone : null }}
        actions={{
          onTick: (id, on) =>
            setTicked((current) => {
              const next = new Set(current)
              if (on) next.add(id)
              else next.delete(id)
              return next
            }),
          onCode: setCode,
          onSubmit: () => void submitWaited(),
          onClose: close,
        }}
      />
    )
  } else if (open?.kind === 'tax' || open?.kind === 'carrier') window = <HowToWindow kind={open.kind} onClose={close} />
  else if (open?.kind === 'twice') window = <TwiceWindow mail={open.mail} busy={busyMail === open.mail.id} onGo={() => void again(open.mail, { twice: true })} onClose={close} />
  else if (open?.kind === 'stop') window = <StopWindow mail={open.mail} busy={busyMail === open.mail.id} refused={refused} onGo={() => void stop(open.mail)} onClose={close} />
  else if (open?.kind === 'moved') window = <MovedWindow mail={open.mail} busy={busyMail === open.mail.id} onGo={() => void again(open.mail, { newAddresses: open.mail.moved.map((entry) => entry.to), twice: true })} onClose={close} />
  else if (open?.kind === 'let') window = <LetWindow row={open.row} busy={busy} refused={refused} onGo={() => void let_(open.row)} onClose={close} />

  return (
    <>
      <ConnectionsHomeView
        model={{ view, now, lines, mail, problem, notSent: readsMail ? (notSent.count ?? 0) : null, notSentRead: notSent.count !== null, checking, busy, hrefOf }}
        actions={{ onAct, onTest: () => void onTest(), onDisconnect: () => setOpen({ kind: 'disconnect' }), onNewKey: () => openConnect(true, { only: 'KEY' }), onOther: () => openConnect(false, { other: true }), onCheckAll: () => void onCheckAll(), onRetry: () => void loadHome() }}
        below={mail?.mailbox ? <MailCard model={{ state: mail, waited, now, busy }} actions={{ onTest: () => void onTest(), onWaited: openWaited, onDisconnect: () => setOpen({ kind: 'disconnect' }), onLimit: (dailyLimit) => void onLimit(dailyLimit), onReturned: (on) => (on ? (setRefused(null), setOpen({ kind: 'returned' })) : void switchOffReturned()) }} /> : undefined}
      >
        {view === 'not-sent' && (
          <NotSentList
            model={{ mails: notSent.mails, more: notSent.next !== null, problem: notSent.problem, prefix, blockedHref: hrefOf('blocked'), now, busy: busyMail }}
            actions={{ onAgain: (row) => (row.moved.length > 0 ? setOpen({ kind: 'moved', mail: row }) : row.code === 'NOT_SURE' ? setOpen({ kind: 'twice', mail: row }) : void again(row)), onStop: (row) => (setRefused(null), setOpen({ kind: 'stop', mail: row })), onNewLink: openPeople, onBlock: (row) => void block(row), onMore: () => void loadNotSent(notSent.next), onRetry: () => void loadNotSent() }}
          />
        )}
        {view === 'blocked' && <BlockedList model={{ addresses: blocked.rows, canLet: blocked.canLet, problem: blocked.problem, now }} actions={{ onLet: (row) => (setRefused(null), setOpen({ kind: 'let', row })), onRetry: () => void loadBlocked() }} />}
      </ConnectionsHomeView>
      {window}
    </>
  )

  /** "Yes" right after connecting: the code is fresh, so it is one press; when it is no longer, the window asks for it. */
  async function yesReturned() {
    const known = done?.state.mailbox
    if (!known) return
    setBusy(true)
    try {
      const state = await setReturned(api, { version: known.version, on: true })
      setMail(state)
      setDone((current) => (current ? { ...current, state } : current))
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') {
        setAsksCode(true)
        setRefused(null)
        setOpen({ kind: 'returned' })
      } else {
        toast(words(error), 'danger')
        void loadHome()
      }
    } finally {
      setBusy(false)
    }
  }

  /** On: said in its window first, with a fresh code. */
  async function submitReturned() {
    const known = mail?.mailbox
    if (!known) return
    setBusy(true)
    const state = await proved(() => setReturned(api, { version: known.version, on: true }))
    setBusy(false)
    if (!state) return
    close()
    setMail(state)
    toast(t('returned.on'), 'success')
  }

  async function switchOffReturned() {
    const known = mail?.mailbox
    if (!known) return
    setBusy(true)
    try {
      setMail(await setReturned(api, { version: known.version, on: false }))
      toast(t('returned.off'), 'success')
    } catch (error) {
      toast(words(error), 'danger')
      void loadHome()
    } finally {
      setBusy(false)
    }
  }

  async function onLimit(dailyLimit: number) {
    const known = mail?.mailbox
    if (!known) return
    setBusy(true)
    try {
      setMail(await setDailyLimit(api, { version: known.version, dailyLimit }))
      toast(t('technician.saved', { limit: dailyLimit }), 'success')
    } catch (error) {
      toast(words(error), 'danger')
      void loadHome()
    } finally {
      setBusy(false)
    }
  }

  /** A link that did not go: its person stands in the list of what waited (a new link is made there). */
  function openPeople() {
    if (waited && waited.people.length > 0) openWaited()
    else router.push(`${prefix}/admin/users`)
  }
}
