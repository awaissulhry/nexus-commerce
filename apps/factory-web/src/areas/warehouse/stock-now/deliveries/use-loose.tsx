'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { listSites } from '../../../_shared/buying/api'
import { useStockWords } from '../words'
import { readLoose, takeInLoose } from './api'
import { numberOf } from './model'
import { LooseWindow, type LooseLine, type LooseState } from './view/LooseWindow'

/** "Goods without an order…": reads the suppliers and materials to pick, keeps what is typed, takes the goods in with one command. */
export function useLooseWindow({ api, companyId, onChanged }: { readonly api: ApiClient; readonly companyId: string | null; readonly onChanged: () => void }) {
  const t = useStockWords()
  const { toast } = useToast()
  const [state, setState] = useState<LooseState | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)

  const find = useCallback(
    async (siteId: string, q: string) => {
      const id = ++read.current
      try {
        const choices = await readLoose(api, siteId, q)
        if (id === read.current) setState((current) => (current ? { ...current, choices } : current))
      } catch {
        if (id === read.current) setState((current) => (current ? { ...current, problem: t('readFailed') } : current))
      }
    },
    [api, t],
  )
  const open = useCallback(async () => {
    key.current = newIdempotencyKey()
    setState({ sites: [], siteId: '', choices: null, supplier: null, supplierQ: '', itemQ: '', asking: null, lines: [], paper: '', note: '', busy: false, problem: null })
    try {
      const sites = await listSites(api, companyId)
      const siteId = sites[0]?.id ?? ''
      setState((current) => (current ? { ...current, sites, siteId } : current))
      if (siteId) await find(siteId, '')
    } catch {
      setState((current) => (current ? { ...current, problem: t('readFailed') } : current))
    }
  }, [api, companyId, find, t])

  const heldOf = (current: LooseState): string | null => {
    if (!current.supplier) return t('loose.held.who')
    if (current.lines.length === 0) return t('loose.held.what')
    for (const line of current.lines) {
      const quantity = numberOf(line.quantity)
      if (quantity === null || quantity === '0') return t('came.held.number', { thing: line.item.name })
      if (line.item.colours.length > 0 && !line.colourId) return t('loose.held.colour', { thing: line.item.name })
      if (line.item.tracking === 'HIDE' && !/^[1-9]\d{0,2}$/.test(line.hides.trim())) return t('came.held.hides', { thing: line.item.name })
    }
    return null
  }
  const press = async () => {
    if (!state || state.busy || heldOf(state)) return
    setState({ ...state, busy: true, problem: null })
    try {
      const done = await takeInLoose(
        api,
        {
          siteId: state.siteId,
          supplierId: state.supplier!.id,
          supplierDdtNumber: state.paper.trim() || null,
          note: state.note.trim() || null,
          lines: state.lines.map((line) => ({ itemId: line.item.id, itemColourId: line.colourId || null, quantity: numberOf(line.quantity)!, uom: line.uom, hideCount: line.item.tracking === 'HIDE' ? Number(line.hides) : null })),
        },
        key.current,
      )
      setState(null)
      toast(done.buyer ? t('loose.done', { place: done.waitsAt, name: done.buyer }) : t('loose.doneNobody', { place: done.waitsAt }), 'success')
      onChanged()
    } catch (error) {
      key.current = newIdempotencyKey()
      const problem = t(isApiError(error) ? (error.kind === 'forbidden' ? 'came.problem.forbidden' : 'loose.problem') : 'came.problem.lost')
      setState((current) => (current ? { ...current, busy: false, problem } : current))
    }
  }

  const element: ReactNode = state ? (
    <LooseWindow
      state={state}
      held={heldOf(state)}
      actions={{
        onSite: (siteId) => {
          setState({ ...state, siteId, supplier: null, lines: [], choices: null })
          void find(siteId, '')
        },
        onFindSupplier: (q) => {
          setState({ ...state, supplier: null, supplierQ: q ?? '', asking: q === null ? null : 'supplier' })
          if (q !== null) void find(state.siteId, q)
        },
        onSupplier: (supplier) => setState({ ...state, supplier, supplierQ: '', asking: null }),
        onFindItem: (q) => {
          setState({ ...state, itemQ: q ?? '', asking: q === null ? null : 'item' })
          if (q !== null) void find(state.siteId, q)
        },
        onItem: (item) => {
          const line: LooseLine = { key: `${item.id}-${state.lines.length}`, item, colourId: item.colours.length === 1 ? item.colours[0]!.id : '', quantity: '', uom: item.baseUom, hides: '' }
          setState({ ...state, itemQ: '', asking: null, lines: [...state.lines, line] })
        },
        onLine: (lineKey, next) => setState({ ...state, problem: null, lines: next === null ? state.lines.filter((line) => line.key !== lineKey) : state.lines.map((line) => (line.key === lineKey ? { ...line, ...next } : line)) }),
        onText: (next) => setState({ ...state, ...next }),
        onPress: () => void press(),
        onClose: () => (state.busy ? undefined : setState(null)),
      }}
    />
  ) : null
  return { open, element }
}
