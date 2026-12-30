'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { formatDate, plainBlanks } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { isStepUpCancelled, useCoalesced, useLive, useStepUp } from '../../_shared/hooks'
import { dayInstant, money, readProblem, companyToday } from '../../_shared/model'
import { acceptDifference, approveInvoice, disputeInvoice, getInvoice, pickUpNow, withdrawApproval, type SupplierInvoice } from '../../payables/api'
import { invoiceHref, payablesCanOf, writeProblem } from '../../payables/model'
import { useFromFile } from '../from-file/use-from-file'
import { MoneyTop } from '../top/MoneyTop'
import { addNewSupplier, getNewSuppliers, getToPay, payFromBank, sayPaid, takeBackPaid, wholeAccount, type NewSupplierRow, type NewSuppliers, type PaidRow, type ToPay, type ToPayRow, sayKeptDone, type KeptRow } from './api'
import { bankAsks, bankWords, keepsOf, creditsAsk, creditsWaiting, goesOut, payable, refusalCode, refusedOf, sumsOf } from './model'
import { ToPayPanel } from './view/ToPayPanel'
import { Alone } from '../../../../lib/alone/Alone'
import { ToPayView, type ToPayModel } from './view/ToPayView'

/** No link to the tax office, in whatever way that is said. */
const NO_LINK: readonly string[] = ['NOT_CONNECTED', 'NO_SDI_ACCOUNT', 'NO_INTERMEDIARY']

/**
 * Finance › Money › We must pay (`/finance/payables`): what waits, this week first. Tick what is right, pay it in the bank's own page (its
 * data is copied here), and say so: one press for all. What is not right yet opens beside the list, next to its order: take the difference,
 * say yes, or say no. A wrong "paid" is taken back. The list of all supplier invoices stands behind the menu.
 */
export function ToPayPage() {
  return (
    <WithMessages namespaces={['finance-money', 'finance-desk', 'finance', 'finance-payables', 'stock']}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT('finance-money')
  const p = useT('finance-payables')
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const prefix = pathname.replace(/\/finance\/payables\/?$/, '')
  const companyId = session.company?.id ?? null
  const can = useMemo(() => ({ ...payablesCanOf(session.permissions), account: session.permissions.includes('purchasing.bank.reveal'), closeMonth: session.permissions.includes('accounting.lock') }), [session.permissions])
  const today = companyToday()
  const pick = params?.get('pick') ?? null

  const [list, setList] = useState<{ value: ToPay | null; problem: string | null }>({ value: null, problem: null })
  const [newcomers, setNewcomers] = useState<NewSuppliers | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [day, setDay] = useState(today)
  const [words, setWords] = useState('')
  // Paid as they are although a credit note is still open: the person's own word, asked again for every press.
  const [whole, setWhole] = useState(false)
  // The bank has a payment for one of the picked already, and this is another one.
  const [bankOther, setBankOther] = useState(false)
  /** Kept back now for claims of broken goods the supplier said yes to. */
  const [lessClaims, setLessClaims] = useState(false)
  // "It is this one" in a month that is closed: it goes in with a reason.
  const [bankLock, setBankLock] = useState<{ id: string; reason: string } | null>(null)
  const [lock, setLock] = useState<{ asked: boolean; reason: string }>({ asked: false, reason: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<ToPayModel['refused']>(null)
  const [back, setBack] = useState<{ row: PaidRow; lock: boolean } | null>(null)
  const [detail, setDetail] = useState<{ id: string; value: SupplierInvoice | null; problem: string | null } | null>(null)
  const [detailProblem, setDetailProblem] = useState<readonly { key: string; params?: Record<string, string | number> }[] | null>(null)
  const key = useRef(newIdempotencyKey())

  const read = useCallback(async () => {
    if (!companyId || !can.view) return
    try {
      const value = await getToPay(api, companyId)
      setList({ value, problem: null })
      // A tick stays only on what may still be paid.
      setTicked((current) => new Set([...current].filter((id) => value.rows.some((row) => row.id === id && payable(row)))))
    } catch (error) {
      setList((current) => ({ value: current.value, problem: readProblem(error) }))
    }
  }, [api, companyId, can.view])
  useEffect(() => {
    void read()
  }, [read])
  /** Beside the list: it never holds it up, and a failure keeps what was there. */
  const readNew = useCallback(async () => {
    if (!companyId || !can.view) return
    try {
      setNewcomers(await getNewSuppliers(api, companyId))
    } catch {
      setNewcomers((current) => current)
    }
  }, [api, companyId, can.view])
  useEffect(() => {
    void readNew()
  }, [readNew])
  const readDetail = useCallback(
    async (id: string) => {
      setDetail((current) => (current?.id === id ? current : { id, value: null, problem: null }))
      try {
        const value = await getInvoice(api, id)
        setDetail((current) => (current?.id === id ? { id, value, problem: null } : current))
      } catch (error) {
        setDetail((current) => (current?.id === id ? { id, value: null, problem: readProblem(error) } : current))
      }
    },
    [api],
  )
  useEffect(() => {
    setDetailProblem(null)
    if (pick) void readDetail(pick)
    else setDetail(null)
  }, [pick, readDetail])
  const fromFile = useFromFile({ api, companyId, today, may: can.manage, onTaken: () => { void read(); void readNew() } })
  /** Asked for from the list of all invoices. */
  const askedFile = params?.get('file') === '1'
  const openFile = useRef(fromFile.open)
  openFile.current = fromFile.open
  useEffect(() => {
    if (!askedFile) return
    openFile.current()
    router.replace(pathname, { scroll: false })
  }, [askedFile, pathname, router])
  const again = useCoalesced(() => {
    void read()
    if (pick) void readDetail(pick)
  }, 800)
  useLive((change) => {
    if (change.type.startsWith('supplier_invoice.') || change.type.startsWith('payment_proposal.')) again()
    if (change.type.startsWith('sdi_inbox_item.')) again()
    if (change.type === 'supplier_invoice.sdi_picked_up' || change.type.startsWith('sdi_inbox_item.')) void readNew()
  }, () => again(), can.view)

  const go = (id: string | null) => router.replace(id ? `${pathname}?pick=${encodeURIComponent(id)}` : pathname, { scroll: false })
  const rows = list.value?.rows ?? []
  const picked = rows.filter((row) => ticked.has(row.id))
  const change = () => {
    key.current = newIdempotencyKey()
    setLock({ asked: false, reason: '' })
    setRefused(null)
  }
  const keeps = keepsOf(picked, whole)
  const keptFrom = (row: ToPayRow) => (lessClaims ? (keeps.get(row.id) ?? []) : [])
  const out = (of: readonly ToPayRow[]) => of.map((row) => ({ currency: row.currency, amount: goesOut(row, whole, keptFrom(row)) }))
  const total = (of: readonly ToPayRow[]) => sumsOf(out(of))?.map((sum) => money(sum.amount, sum.currency, locale)).join(' + ') ?? ''

  /** What suppliers sent us through the tax office comes in now, and the page says how many. */
  const fetchNew = async () => {
    if (busy || !companyId) return
    setBusy('fetch')
    try {
      const { recorded, waiting } = await pickUpNow(api, companyId)
      await Promise.all([read(), readNew()])
      const others = waiting.length
      toast([t(recorded.length > 0 ? 'add.got' : 'add.nothing', { count: recorded.length }), ...(others > 0 ? [t('add.wait', { count: others })] : [])].join(' '), recorded.length > 0 ? 'success' : 'info')
    } catch (error) {
      // Nobody hands them over yet: their files are the way.
      if (NO_LINK.includes(refusalCode(error))) return fromFile.open(true)
      const phrase = writeProblem(error).phrases[0]
      toast(phrase ? p(phrase.key, phrase.params) : t('add.failed'), 'danger')
    } finally {
      setBusy(null)
    }
  }

  /** The sender of a first invoice becomes a supplier, and the invoice comes in with the same press. */
  const addSupplier = async (row: NewSupplierRow, ours?: string | null) => {
    if (busy) return
    setBusy(`new:${row.itemId}`)
    setRefused(null)
    try {
      const { supplier, invoices, waits } = await addNewSupplier(api, row, ours, newIdempotencyKey())
      if (ours) toast(t(waits ? 'ours.addedWaits' : 'ours.added', { name: supplier.name, number: invoices.map((invoice) => invoice.number).join(', ') }), waits ? 'info' : 'success')
      else toast(waits ? t('new.addedWaits', { name: supplier.name }) : t('new.added', { name: supplier.name, number: invoices.map((invoice) => invoice.number).join(', ') }), waits ? 'info' : 'success')
      await Promise.all([read(), readNew()])
      if (invoices[0]) go(invoices[0].id)
    } catch (error) {
      setRefused([{ number: row.invoices[0]?.number ?? '—', supplier: row.sender?.name ?? '—', code: `NEW_${refusalCode(error)}` }])
      await readNew()
    } finally {
      setBusy(null)
    }
  }

  /** The money is not to go twice: what the bank has already is asked before it is copied for the bank, and before it is said paid. */
  const askBank = (): boolean => {
    const twice = bankOther ? [] : picked.filter(bankAsks)
    if (twice.length > 0) setRefused(twice.map((row) => ({ number: row.number, supplier: row.supplier.name, code: 'BANK_SAYS_PAID' })))
    return twice.length > 0
  }
  const pay = async () => {
    if (busy || picked.length === 0 || askBank()) return
    setBusy('pay')
    setRefused(null)
    try {
      const answer = await sayPaid(api, { items: picked.map((row) => ({ id: row.id, version: row.version, ...(keptFrom(row).length > 0 ? { lessClaims: keptFrom(row).map((claim) => claim.id) } : {}) })), paidOn: day, ...(words.trim() ? { paymentRef: words.trim() } : {}), ...(whole ? { whole } : {}), ...(bankOther ? { bankOther } : {}), ...(lock.asked ? { periodLockOverride: { reason: lock.reason.trim() } } : {}) }, key.current)
      const no = refusedOf(answer, picked)
      const went = answer.results.filter((entry) => entry.paid)
      const softly = no.length > 0 && no.every((entry) => entry.code === 'SOFT_LOCKED')
      if (softly) setLock({ asked: true, reason: '' })
      setRefused(no.length > 0 && !softly ? no : null)
      key.current = newIdempotencyKey()
      if (went.length > 0) {
        setWords('')
        setWhole(false)
        setLessClaims(false)
        setBankOther(false)
        setTicked(new Set(answer.results.filter((entry) => !entry.paid).map((entry) => entry.id)))
        const paidRows = picked.filter((row) => went.some((entry) => entry.id === row.id))
        doneWithUndo({
          message: t('pay.done', { count: went.length, amount: total(paidRows) }),
          undo: async (undoKey) => {
            const undone = await takeBackPaid(api, { items: went.map((entry) => ({ id: entry.id, version: entry.version! })), reason: t('back.undone') }, undoKey)
            if (undone.takenBack === 0) throw new Error('refused')
            if (undone.refused > 0) {
              toast(t('pay.partBack', { count: undone.refused }), 'danger')
              return 'said'
            }
          },
          undone: t('pay.undone'),
          refusal: () => t('pay.no.OTHER'),
          onAnswer: () => void read(),
        })
      }
      await read()
    } catch (error) {
      toast(t(readProblem(error) === 'problem.read.forbidden' ? 'pay.no.FORBIDDEN' : 'pay.no.OTHER'), 'danger')
    } finally {
      setBusy(null)
    }
  }

  /** "Yes, it is this one": the bank's line and the invoice in one press. */
  const fromBank = async (row: ToPayRow, lockReason = '') => {
    if (busy || !row.bankSays) return
    setBusy(`bank:${row.id}`)
    setRefused(null)
    try {
      const paid = await payFromBank(api, { id: row.id, version: row.version }, row.bankSays.matchId, row.bankSays.fits ? [] : row.bankSays.less, lockReason, newIdempotencyKey())
      setBankLock(null)
      doneWithUndo({
        message: t('bank.done', { number: row.number, day: formatDate(dayInstant(row.bankSays.day), { locale }) }),
        undo: async (undoKey) => {
          const undone = await takeBackPaid(api, { items: [{ id: paid.id, version: paid.version }], reason: t('back.undone'), bankLine: true }, undoKey)
          if (undone.takenBack === 0) throw new Error('refused')
        },
        undone: t('pay.undone'),
        refusal: () => t('pay.no.OTHER'),
        onAnswer: () => void read(),
      })
      await read()
    } catch (error) {
      const code = refusalCode(error)
      if (code === 'SOFT_LOCKED' && !lockReason) setBankLock({ id: row.id, reason: '' })
      else {
        setRefused([{ number: row.number, supplier: row.supplier.name, code }])
        await read()
      }
    } finally {
      setBusy(null)
    }
  }

  /** What was kept back is settled today: we paid it after all, or theirs came in. */
  const keptDone = async (row: KeptRow) => {
    if (busy) return
    setBusy(`kept:${row.claim.id}`)
    setRefused(null)
    try {
      const said = await sayKeptDone(api, row.claim.id, { invoiceVersion: row.invoice.version, done: true, paidOn: today }, newIdempotencyKey())
      doneWithUndo({
        message: t(row.state === 'MORE' ? 'kept.doneIn' : 'kept.donePaid', { number: row.claim.number, supplier: row.supplier.name }),
        undo: async (undoKey) => {
          await sayKeptDone(api, row.claim.id, { invoiceVersion: said.invoiceVersion, done: false }, undoKey)
        },
        undone: t('kept.undone'),
        refusal: () => t('pay.no.KEPT_CHANGED'),
        onAnswer: () => void read(),
      })
    } catch (error) {
      setRefused([{ number: row.invoice.number, supplier: row.supplier.name, code: refusalCode(error) }])
    } finally {
      await read()
      setBusy(null)
    }
  }

  const copy = async () => {
    // The money goes at the bank, before anybody says "paid" here: what would be refused then is asked now.
    const ask = whole ? [] : picked.flatMap((row) => (creditsAsk(row) ? [{ number: row.number, supplier: row.supplier.name, code: creditsAsk(row)! }] : []))
    if (ask.length > 0) return setRefused(ask)
    if (askBank()) return
    setRefused(null)
    setBusy('copy')
    try {
      const accounts = new Map<string, string>()
      if (can.account) for (const row of picked) if (row.account && !accounts.has(row.account.id)) accounts.set(row.account.id, await guard('stepUp.sentence.account', () => wholeAccount(api, row.supplier.id, row.account!.id)))
      await navigator.clipboard.writeText(plainBlanks(bankWords(picked.map((row) => ({ ...row, amount: goesOut(row, whole, keptFrom(row)) })), accounts, { to: t('copy.to'), account: t('copy.account'), amount: t('copy.amount'), words: t('copy.words'), unknown: t('copy.unknown'), money: (amount, currency) => money(amount, currency, locale) })))
      const missing = picked.filter((row) => !row.account).length
      toast(t(missing > 0 ? 'copy.doneMissing' : can.account ? 'copy.done' : 'copy.doneCovered', { count: missing }), missing > 0 ? 'warning' : 'success')
    } catch (error) {
      if (!isStepUpCancelled(error)) toast(t('copy.failed'), 'danger')
    } finally {
      setBusy(null)
    }
  }

  const takeBack = async (row: PaidRow, reason: string, lockReason: string) => {
    setBusy('back')
    try {
      const answer = await takeBackPaid(api, { items: [{ id: row.id, version: row.version }], reason, ...(row.byBank ? { bankLine: true } : {}), ...(lockReason ? { periodLockOverride: { reason: lockReason } } : {}) })
      const [no] = refusedOf(answer, [row])
      if (no?.code === 'SOFT_LOCKED' && !lockReason) setBack({ row, lock: true })
      else {
        setBack(null)
        if (no) setRefused([no])
        else toast(t('pay.backDone', { number: row.number }), 'success')
        await read()
      }
    } catch {
      toast(t('pay.no.OTHER'), 'danger')
    } finally {
      setBusy(null)
    }
  }

  // ---- beside the list: the invoice next to its order ----
  const write = async (name: string, run: (invoice: SupplierInvoice, writeKey: string) => Promise<SupplierInvoice>, done: (next: SupplierInvoice, before: SupplierInvoice) => void) => {
    const before = detail?.value
    if (!before || busy) return
    setBusy(name)
    setDetailProblem(null)
    try {
      const next = await run(before, newIdempotencyKey())
      setDetail({ id: next.id, value: next, problem: null })
      done(next, before)
      await read()
    } catch (error) {
      const said = writeProblem(error)
      setDetailProblem(said.phrases)
      if (said.reload) void readDetail(before.id)
    } finally {
      setBusy(null)
    }
  }
  const row = pick ? (rows.find((entry) => entry.id === pick) ?? null) : null
  const asked = picked.flatMap((row) => (keeps.get(row.id) ?? []).map((claim) => ({ number: claim.number, currency: row.currency, amount: claim.gross ?? undefined })))
  const model: ToPayModel = { newcomers, prefix, can, today, list, pick, ticked, day, words, lock, busy, refused, sums: sumsOf(out(picked)), whole: creditsWaiting(picked) ? whole : null, lessClaims: asked.length > 0 ? { on: lessClaims, sums: sumsOf(asked) ?? [], numbers: asked.map((claim) => claim.number) } : null, bankOther: picked.some(bankAsks) ? bankOther : null, bankLock, back, stepUp }
  return (
    <ToPayView
      model={model}
      top={<MoneyTop tab="pay" />}
      drop={fromFile.drop}
      over={fromFile.over}
      above={fromFile.element}
      side={
        pick ? (
          <ToPayPanel
            prefix={prefix}
            can={can}
            row={row}
            detail={detail?.id === pick ? detail : { value: null, problem: null }}
            problem={detailProblem}
            busy={busy}
            me={session.user.id}
            alone={detail?.id === pick && detail.value?.approval.alone ? <Alone says={detail.value.approval.alone} companyId={detail.value.company.id} onSwitched={() => void Promise.all([readDetail(pick), read()])} /> : null}
            actions={{
              onClose: () => go(null),
              onRetry: () => void readDetail(pick),
              onYes: (knows) =>
                void write('yes', (invoice, writeKey) => approveInvoice(api, invoice.id, invoice.version, null, writeKey, knows), (next) => {
                  if (next.status !== 'APPROVED') return void toast(t('yes.first', { number: next.number }), 'success')
                  doneWithUndo({ message: t('yes.done', { number: next.number }), undo: async (undoKey) => void (await withdrawApproval(api, next.id, next.version, t('back.undone'), undoKey)), onAnswer: () => { void read(); void readDetail(next.id) } })
                }),
              onTake: (matchId, note) => void write(`take:${matchId}`, (invoice, writeKey) => acceptDifference(api, invoice.id, matchId, invoice.version, note, writeKey), () => toast(t('look.taken'), 'success')),
              onNo: (reason) => void write('no', (invoice, writeKey) => disputeInvoice(api, invoice.id, invoice.version, reason, writeKey), (next) => toast(t('look.saidNo', { number: next.number }), 'success')),
            }}
          />
        ) : null
      }
      actions={{
        onPick: go,
        onAddSupplier: (row, ours) => void addSupplier(row, ours),
        onFetch: () => void fetchNew(),
        onFromFile: fromFile.pick,
        onOpen: (id) => router.push(invoiceHref(prefix, id)),
        onTick: (id) => {
          change()
          setTicked((current) => {
            const next = new Set(current)
            if (!next.delete(id)) next.add(id)
            return next
          })
        },
        onTickAll: (ids, on) => {
          change()
          setTicked((current) => new Set(on ? [...current, ...ids] : [...current].filter((id) => !ids.includes(id))))
        },
        onClear: () => {
          change()
          setTicked(new Set())
        },
        onDay: (value) => {
          change()
          setDay(value)
        },
        onWhole: (value) => {
          change()
          setWhole(value)
        },
        onLessClaims: (on) => {
          change()
          setLessClaims(on)
        },
        onKeptDone: (row) => void keptDone(row),
        onBankOther: (value) => {
          change()
          setBankOther(value)
        },
        onFromBank: (row, reason) => void fromBank(row, reason),
        onBankLock: (next) => setBankLock(next),
        onWords: (value) => {
          key.current = newIdempotencyKey()
          setWords(value)
        },
        onLockReason: (reason) => setLock({ asked: true, reason }),
        onPay: () => void pay(),
        onCopy: () => void copy(),
        onBack: (next) => setBack(next ? { row: next, lock: false } : null),
        onTakeBack: (next, reason, lockReason) => void takeBack(next, reason, lockReason),
        onRetry: () => void read(),
        onDismiss: () => setRefused(null),
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
      }}
    />
  )
}
