'use client'

import { useMemo } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import type { BankLineAside } from '@nexus/factory-domain/payments/bank/import'
import { newIdempotencyKey } from '../../../lib/api/client'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { downloadText, useCoalesced, useLive, useStepUp } from '../_shared/hooks'
import { dayInstant, companyToday } from '../_shared/model'
import { MoneyTop } from '../money/top/MoneyTop'
import { addressOf, amountText, bankCanOf, bankHref, bestOf, BANK_NAMESPACES, figuresTouched, linesCsv, linesTouched, mayUndoAccepted, type BankAddress, type Phrase } from './model'
import { putAway as backToMatch, reverseMatch, type Accepted, type BankLine } from './api'
import { useFigures } from './use-figures'
import { useImport } from './use-import'
import { useLines } from './use-lines'
import { BankView, type BankModel } from './view/BankView'

/**
 * `/w/<company>/finance/bank` (SCR-152; B-W2b-406 on B-W2b-393's API and its own `modules/receivables/their-figures`): the
 * tiles and the lines (`useLines`), the import (`useImport`), their figures vs ours (`useFigures`); the address keeps the
 * view (a tile = a saved filter), the open line, the statement, the import and the figures open. Live: a bank, payment,
 * invoice or deposit event counts behind "N updates · Show" (the tiles and the open line are read again at once); their
 * figures are read again on theirs or on our books moving. Without payments.bank.view it asks the API nothing (the view
 * says why).
 */
export function BankPage() {
  return (
    <WithMessages namespaces={[...BANK_NAMESPACES]}>
      <Bank />
    </WithMessages>
  )
}

function Bank() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT('finance-bank')
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const prefix = pathname.replace(/\/finance\/bank\/?$/, '')
  const can = useMemo(() => bankCanOf(session.permissions), [session.permissions])
  const address = useMemo(() => addressOf(params), [params])
  const companyId = session.company?.id ?? null
  const today = companyToday()
  const go = (next: Partial<BankAddress>) => router.replace(bankHref(prefix, { ...address, ...next }), { scroll: false })

  /** Lines accepted, and one way back for all of them: a customer's payment is voided, a supplier's invoice is to pay again. */
  const accepted = (answers: readonly Accepted[], said: readonly Phrase[]): boolean => {
    if (!mayUndoAccepted(answers, can)) return false
    doneWithUndo({
      message: said.map((phrase) => t(phrase.key, phrase.params)).join(' '),
      undo: async (key) => {
        for (const [index, answer] of answers.entries()) await reverseMatch(api, { id: answer.matchId, version: answer.version }, t('acceptedNow.why'), undefined, `${key}:${index}`)
      },
      undone: t('acceptedNow.undone', { count: answers.length }),
      refusal: () => t('acceptedNow.failed'),
      onAnswer: () => void lines.reload(),
    })
    return true
  }
  const lines = useLines(api, can, companyId, address, go, (day) => formatDate(dayInstant(day), { locale }), accepted)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const importing = useImport(api, can, companyId, address.importing, () => void lines.reload(), guard)
  const figures = useFigures(api, can, companyId, address, go, today, locale)

  /** Put away with one press, and the same press backwards: the lines are to match again. */
  const putAway = async (rows: readonly BankLine[], as: BankLineAside | null) => {
    if (!companyId || !(await lines.away(rows, as, newIdempotencyKey()))) return
    if (as === null) return void toast(t('aside.isBack', { count: rows.length }), 'success')
    doneWithUndo({
      message: t(`aside.done.${as}`, { count: rows.length }),
      undo: async (key) => void (await backToMatch(api, companyId, rows.map((row) => row.id), null, key)),
      undone: t('aside.isBack', { count: rows.length }),
      refusal: () => t('aside.failed'),
      onAnswer: () => void lines.reload(),
    })
  }

  const again = useCoalesced(() => {
    void lines.loadCounts()
    if (address.line) void lines.loadAlone()
  }, 800)
  const figuresAgain = useCoalesced(() => {
    void figures.loadList()
    if (address.figures && address.figures !== 'new') void figures.loadOpen()
  }, 1500)
  const live = useLive(
    (change) => {
      if (linesTouched(change)) {
        lines.bump(change)
        again()
      }
      if (can.receivables && figuresTouched(change)) figuresAgain()
    },
    () => {
      void lines.reload()
      void figures.loadList()
    },
    can.view || can.receivables,
  )

  const words = {
    header: (key: string) => t(`csv.${key}`),
    state: (line: BankLine) => t(line.state === 'MATCHED' ? 'lines.matched' : line.state === 'ASIDE' ? 'aside.away' : 'view.TO_MATCH'),
    confidence: (line: BankLine) => {
      const match = line.accepted ?? bestOf(line)
      return match ? t(`confidence.${match.confidence}`) : ''
    },
    amount: (minor: number) => amountText(minor, locale),
  }

  const model: BankModel = {
    prefix,
    can,
    today,
    address,
    ...lines.model,
    notice: lines.model.notice ?? figures.notice,
    live,
    importing: address.importing ? importing.model : null,
    stepUp,
    figures: figures.model,
  }

  return (
    <BankView
      model={model}
      top={<MoneyTop tab="bank" />}
      actions={{
        onAddress: go,
        onRetry: (part) => void (part === 'counts' ? lines.loadCounts() : part === 'lines' ? lines.loadLines() : lines.loadAlone()),
        onMore: () => void lines.more(),
        onShowUpdates: () => void lines.reload(),
        onOpenLine: (lineId) => go({ line: lineId }),
        onRefresh: () => void lines.refresh(),
        onExport: (rows) => downloadText(`${t('csv.file')}-${today}.csv`, linesCsv(rows, can.price, words)),
        onReview: (rows) => void lines.openReview(rows),
        onPutAway: (rows, as) => void putAway(rows, as),
        onDismissNotice: () => {
          lines.setNotice(null)
          figures.setNotice(null)
        },
        match: {
          onPick: (matchId) => lines.setMatch((state) => ({ ...state, allTheSame: false, picked: matchId, writeOff: { ...state.writeOff, on: false }, problems: null })),
          onWriteOff: (next) => lines.setMatch((state) => ({ ...state, writeOff: next })),
          onAllTheSame: (on) => lines.setMatch((state) => ({ ...state, allTheSame: on })),
          onLockReason: (text) => lines.setMatch((state) => ({ ...state, lockReason: text })),
          onAccept: () => void lines.accept(),
          onAcceptAhead: () => void lines.acceptAhead(),
          onChoose: () => lines.openChoose(),
          onReverse: () => lines.openReverse(),
          onPutAway: (as) => lines.model.current.value && void putAway([lines.model.current.value], as),
          onStep: (by) => lines.step(by),
        },
        review: { onSave: () => void lines.saveReview(), onClose: () => lines.closeReview() },
        paidInvoices: { ...lines.paidInvoices, onSubmit: () => void lines.paidInvoices.onSubmit() },
        choose: {
          onSearch: (q) => void lines.searchCustomers(q),
          onCustomer: (customer) => {
            lines.setChoose((state) => (state ? { ...state, customer, items: null, orders: [], order: null, itemsProblem: null, typed: {}, problems: null } : state))
            if (customer) void lines.loadItems(customer.id)
            else void lines.searchCustomers('')
          },
          onTyped: (typed) => lines.setChoose((state) => (state ? { ...state, typed, problems: null } : state)),
          onOrder: (order) => lines.setChoose((state) => (state ? { ...state, order, problems: null } : state)),
          onWriteOff: (next) => lines.setChoose((state) => (state ? { ...state, writeOff: next } : state)),
          onLockReason: (text) => lines.setChoose((state) => (state ? { ...state, lockReason: text } : state)),
          onRetryItems: () => {
            const partyId = lines.model.choose?.customer?.id
            if (partyId) void lines.loadItems(partyId)
          },
          onSubmit: () => void lines.submitChoose(),
          onClose: () => lines.setChoose(null),
        },
        reverse: {
          onReason: (text) => lines.setReverse((state) => (state ? { ...state, reason: text } : state)),
          onLockReason: (text) => lines.setReverse((state) => (state ? { ...state, lockReason: text } : state)),
          onSubmit: () => void lines.submitReverse(),
          onClose: () => lines.setReverse(null),
        },
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
        importing: {
          ...importing.actions,
          onClose: () => {
            importing.reset()
            go({ importing: false })
          },
        },
        figures: {
          ...figures.actions,
          onExport: (rows) =>
            downloadText(
              `${t('csv.figuresFile')}-${today}.csv`,
              `﻿${[
                [t('figures.col.customer'), t('figures.col.asOf'), ...(can.price ? [t('figures.theirBalance'), t('figures.ourBalance'), t('figures.col.difference')] : []), t('figures.col.state')],
                ...rows.map((row) => [
                  `${row.customer.name} (${row.customer.code})`,
                  row.asOf,
                  ...(can.price ? [amountText(row.theirs.balance ?? 0, locale), amountText(row.summary.ours ?? 0, locale), amountText(row.summary.difference ?? 0, locale)] : []),
                  row.summary.state === 'AGREES' ? t('figures.agrees') : t('figures.differs', { count: row.summary.differences }),
                ]),
              ]
                .map((row) => row.map((cell) => (/[;"\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(';'))
                .join('\r\n')}\r\n`,
            ),
        },
      }}
    />
  )
}
