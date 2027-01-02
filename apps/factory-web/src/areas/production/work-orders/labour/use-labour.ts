'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { getWorkOrderCost, type WorkOrderCost } from '../../../finance/costing/api'
import { costingCanOf, readProblem } from '../../../finance/costing/model'
import { useReadsWith } from '../../_shared/hooks'
import { getOffStandardMinutes, type OffStandardMinutes } from './api'
import type { LabourModel } from './model'
// B-W2b-GB02 (G053): the scrap and rework cost (F-PR-06: its totals, the tab's one scrap value line).
import { getScrapRework, type ScrapRework } from './scrap-rework/api'

/** A reading that did not come: what was read before stays; the first one says why. */
const keptOr = <T>(current: { readonly value: T | null } | null, error: unknown): { value: T | null; problem: string | null } => (current?.value ? { value: current.value, problem: null } : { value: null, problem: readProblem(error) })

/**
 * B-W2a-72 — the work order's Labour & cost tab reads its cost (`GET /costing/work-orders/:id`, costing.view) when the tab
 * is open, again with the work order (useReadsWith) and on Try again; nothing without costing.view or before the
 * release (a draft collects no cost) or without the cost grain (the whole section needs it). The record's container calls it and hands the model to the view.
 * B-W2b-81: its off-standard minutes likewise (production.offstandard.view; no cost grain), each read failing on its own.
 */
export function useLabourCost(api: ApiClient, workOrderId: string, open: boolean, permissions: readonly string[], workOrder: { status: string; version: number } | null): { model: LabourModel; retry: () => void } {
  const can = useMemo(() => costingCanOf(permissions), [permissions])
  const [part, setPart] = useState<{ value: WorkOrderCost | null; problem: string | null } | null>(null)
  const seq = useRef(0)
  const [off, setOff] = useState<{ value: OffStandardMinutes | null; problem: string | null } | null>(null)
  const offSeq = useRef(0)
  const started = workOrder !== null && workOrder.status !== 'DRAFT'
  const asks = open && can.view && can.cost && started
  const mayOff = permissions.includes('production.offstandard.view')
  const asksOff = open && mayOff && started
  // ---- B-W2b-GB02 (G053): the scrap and rework cost, read with the cost (the same gate), failing on its own.
  const [scrap, setScrap] = useState<{ value: ScrapRework | null; problem: string | null } | null>(null)
  const scrapSeq = useRef(0)
  // ---- end B-W2b-GB02
  const read = useCallback(() => {
    const mine = ++seq.current
    setPart((current) => ({ value: current?.value ?? null, problem: null }))
    getWorkOrderCost(api, workOrderId)
      .then((value) => mine === seq.current && setPart({ value, problem: null }))
      .catch((error: unknown) => mine === seq.current && setPart((current) => keptOr(current, error)))
    // B-W2b-GB02 (G053)
    const mineScrap = ++scrapSeq.current
    setScrap((current) => ({ value: current?.value ?? null, problem: null }))
    getScrapRework(api, workOrderId)
      .then((value) => mineScrap === scrapSeq.current && setScrap({ value, problem: null }))
      .catch((error: unknown) => mineScrap === scrapSeq.current && setScrap((current) => keptOr(current, error)))
  }, [api, workOrderId])
  const readOff = useCallback(() => {
    const mine = ++offSeq.current
    setOff((current) => ({ value: current?.value ?? null, problem: null }))
    getOffStandardMinutes(api, workOrderId)
      .then((value) => mine === offSeq.current && setOff({ value, problem: null }))
      .catch((error: unknown) => mine === offSeq.current && setOff((current) => keptOr(current, error)))
  }, [api, workOrderId])
  useReadsWith(workOrder, asks, read)
  useReadsWith(workOrder, asksOff, readOff)
  const retry = useCallback(() => {
    if (asks) read()
    if (asksOff) readOff()
  }, [asks, asksOff, read, readOff])
  const offStandard = !open || !started ? null : mayOff ? (off ?? { value: null, problem: null }) : { value: null, problem: null, held: true }
  return { model: { can, part: asks ? (part ?? { value: null, problem: null }) : null, offStandard, scrapRework: asks ? { part: scrap ?? { value: null, problem: null } } : null }, retry }
}
