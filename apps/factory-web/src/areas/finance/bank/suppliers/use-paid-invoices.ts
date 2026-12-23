'use client'

import { useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { getToPay } from '../../money/to-pay/api'
import { chooseMatch, type Accepted, type BankLine, type BankMatch } from '../api'
import { readProblem, softLocked, writeProblem } from '../model'
import { besideSum, sumOf, type PaidInvoicesModel } from './model'

/**
 * "Which invoices did it pay?" of a line of money that went out: the suppliers' invoices that are open, ticked one or several of one supplier, and
 * their sum beside the line's. One press matches the line with all of them and pays them on the bank's day. Fetches when it opens.
 */
export function usePaidInvoices(api: ApiClient, companyId: string | null, onDone: (line: BankLine, answer: Accepted) => Promise<void>) {
  const [model, setModel] = useState<PaidInvoicesModel | null>(null)
  const change = (next: (state: PaidInvoicesModel) => PaidInvoicesModel) => setModel((state) => (state ? next(state) : state))

  const read = async () => {
    if (!companyId) return
    try {
      const { rows } = await getToPay(api, companyId)
      change((state) => ({ ...state, rows: rows.map((row) => ({ id: row.id, supplier: row.supplier, number: row.number, issueDate: row.issueDate, dueDate: row.dueDate, asks: row.transfer, currency: row.currency, yes: row.state === 'RIGHT' })), problem: null }))
    } catch (error) {
      change((state) => ({ ...state, rows: [], problem: readProblem(error) }))
    }
  }

  return {
    model,
    open: (line: BankLine, picked: BankMatch | null) => {
      setModel({ line, rows: null, problem: null, q: picked ? '' : (line.counterpartyName ?? ''), ticked: picked?.supplierInvoices.map((invoice) => invoice.id) ?? [], allTheSame: false, busy: false, problems: null, lockAsked: false, lockReason: '' })
      void read()
    },
    actions: {
      onSearch: (q: string) => change((state) => ({ ...state, q })),
      onTick: (id: string) => change((state) => ({ ...state, ticked: state.ticked.includes(id) ? state.ticked.filter((entry) => entry !== id) : [...state.ticked, id], allTheSame: false, problems: null })),
      onAllTheSame: (on: boolean) => change((state) => ({ ...state, allTheSame: on })),
      onLockReason: (text: string) => change((state) => ({ ...state, lockReason: text })),
      onRetry: () => void read(),
      onClose: () => setModel(null),
      onSubmit: async () => {
        if (!model?.rows || model.busy) return
        const picked = model.rows.filter((row) => model.ticked.includes(row.id))
        const supplier = picked[0]?.supplier.id
        if (!supplier) return
        change((state) => ({ ...state, busy: true, problems: null }))
        try {
          const answer = await chooseMatch(api, model.line.id, {
            partyId: supplier,
            supplierInvoiceIds: picked.map((row) => row.id),
            ...(model.allTheSame && besideSum(model.line, sumOf(picked)) !== 'FITS' ? { allTheSame: true } : {}),
            ...(model.lockAsked && model.lockReason.trim() ? { periodLockOverride: { reason: model.lockReason.trim() } } : {}),
          })
          setModel(null)
          await onDone(model.line, answer)
        } catch (error) {
          change((state) => ({ ...state, busy: false, problems: writeProblem(error), lockAsked: state.lockAsked || softLocked(error) }))
        }
      },
    },
  }
}
