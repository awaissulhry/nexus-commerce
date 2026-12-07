'use client'

import { useEffect, useState } from 'react'
import { addOrderCharge, type Order } from '../api'
import type { OrderAbilities, Phrase } from '../model'
import { CHARGE_ROUTE_ON, chargeBodyOf, mayAddChargeOf, type AddChargeActions, type AddChargeModel, type ChargeDraft } from './lines-charge'
import type { RecordActsBase } from './record-model'

/**
 * owr-s2-9w G3 (walk 42) — "Add a charge", the container's part (OrderRecord.tsx mounts it; a view never imports it): what is typed in
 * the row, its own check (the design's words), the add through the page's ONE write (busy, the refusal in the page's words, the order
 * read again: the new charge line, the totals, the next revision). The row empties once the charge is added; a refusal keeps what was
 * typed. No notice on success: the design's charge simply appears in the list (rec.js:356) — gh-s1-lines (glitch hunt 12-07, B7): unless
 * the charge made the order wait for the customer's yes (the total went up): that is said, with where to ask. Another order: empty row.
 * While POST …/charges is not live (CHARGE_ROUTE_ON false: owr-s2-9b), the model is null and the Charges card stays as today.
 */
export function useAddCharge(input: { readonly base: RecordActsBase; readonly order: Order | null; readonly can: OrderAbilities; readonly busy: boolean }): { readonly model: AddChargeModel | null; readonly actions: AddChargeActions } {
  const { base, order, can, busy } = input
  const [draft, setDraft] = useState<ChargeDraft>({ label: '', amount: '' })
  const [problem, setProblem] = useState<Phrase | null>(null)
  const orderId = order?.id ?? null
  useEffect(() => {
    setDraft({ label: '', amount: '' })
    setProblem(null)
  }, [orderId])
  const may = order ? mayAddChargeOf(order, can) : false
  const actions: AddChargeActions = {
    onDraft: (patch) => {
      setDraft((now) => ({ ...now, ...patch }))
      setProblem(null)
    },
    onAdd: () => {
      if (!may || busy) return
      const body = chargeBodyOf(draft)
      if ('problem' in body) return setProblem(body.problem)
      const waitedBefore = !!base.current.current?.reapprovalNeededAt
      void base
        .write(async () => {
          await addOrderCharge(base.api, base.orderId, { version: base.version(), label: body.label, amount: body.amount })
          setDraft({ label: '', amount: '' })
          return null
        }, null)
        .then(() => {
          // B7: the server marks a raised total as waiting for the customer's yes, and nobody is asked by the charge itself.
          const value = base.current.current
          if (value?.reapprovalNeededAt && !waitedBefore) base.setNotice({ tone: 'warning', words: { key: 'changesTab.saved.chargeWaitsYes', params: { customer: value.party?.legalName ?? '' } } })
        })
    },
  }
  return { model: CHARGE_ROUTE_ON && order ? { may, draft, problem, saving: busy } : null, actions }
}
