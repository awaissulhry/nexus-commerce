'use client'

import { useEffect, useRef, useState } from 'react'
import { CustomerChips, type CustomerChoice } from '../../../lib/agreed-grid/view/CustomerChips'
import { useListFilterHost } from '../../../list-frame/filters/host' // N33
import { valuesIn, type ListFilter } from '../../../list-frame/filters/model'
import { pressedCustomer, withCustomer } from './model'

/**
 * N33 — the customer buttons of the Owner's prototype (sheet.js `brandChips`) above Agreed prices and Prices by customer: a fast way into
 * the bar's own Customer field. One press puts that one customer in the field, "All customers" takes the field out; which button is
 * pressed is read from the bar's term (no state of its own). The customers are the field's own choices, read through the same wall, so
 * a press never makes the other buttons go.
 */
export function BarCustomers({ filter }: { filter: ListFilter }) {
  const host = useListFilterHost()
  const { list } = filter.spec
  const [customers, setCustomers] = useState<readonly CustomerChoice[]>([])
  const read = useRef(false)
  const picked = valuesIn(filter.spec, filter.term, 'customer')
  // Read once, and again only for a picked customer that has no button yet (a link to one after the first hundred).
  const unnamed = picked.some((id) => !customers.some((customer) => customer.id === id)) ? picked.join(',') : ''
  useEffect(() => {
    if (!host || (read.current && unnamed === '')) return
    let gone = false
    host
      .choices(list, 'customer', { q: '', picked: unnamed === '' ? [] : unnamed.split(',') })
      .then((answer) => {
        if (gone) return
        read.current = true
        setCustomers(answer.choices.map((choice) => ({ id: choice.value, name: choice.label })))
      })
      .catch(() => undefined) // the buttons stay as they were; the bar's own Customer field says when it cannot be read
    return () => {
      gone = true
    }
  }, [host, list, unnamed])
  if (customers.length === 0) return null
  return <CustomerChips customers={customers} chosen={pressedCustomer(filter)} onChoose={(id) => filter.onTerm(withCustomer(filter.term, id))} />
}
