'use client'
import { useCallback, useEffect, useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import { CREDIT_NS } from './view/CreditYes'

/**
 * Pieces that were put on a shipment after a yes need a new one: said with the press, not only at the top of the window.
 * `reading` is what the window read last (each reading a new object), `added` the count in it. The caller names the count of before the
 * press, just before it reads again; whichever reading arrives next answers it, its own or a live one that overtook it.
 */
export function useAddedWord(reading: object | null, added: number | null): (before: number) => void {
  const { toast } = useToast()
  const t = useT(CREDIT_NS)
  const before = useRef<number | null>(null)
  useEffect(() => {
    if (before.current === null || reading === null) return
    const more = (added ?? 0) > before.current
    before.current = null
    if (more) toast(t('added', { count: added ?? 0 }), 'warning')
    // Only a new reading answers.
  }, [reading])
  return useCallback((count) => {
    before.current = count
  }, [])
}
