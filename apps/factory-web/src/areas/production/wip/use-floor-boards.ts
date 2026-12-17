'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { useCoalesced } from '../_shared/hooks'
import { readProblem } from '../_shared/model'
import { callCounts } from '../calls/api'
import { getBundleTiles, getHeatCell, getHeatmap, getHourly, getStuck, getTargets, giveReason, setTargets, type BundleTiles, type HeatmapAnswer, type Hour, type HourlyAnswer, type LineTargets, type TrackedBundle } from './api'
import { boardRefusal, boardsLiveTouches, type FloorBoardsCan } from './model'

/** A section's read: its value, or why it failed; neither while the first read runs. */
export interface Read<T> {
  readonly value: T | null
  readonly problem: string | null
}

export interface BoardsState {
  readonly hourly: Read<readonly HourlyAnswer[]>
  readonly heat: Read<readonly HeatmapAnswer[]>
  readonly stuck: Read<readonly TrackedBundle[]>
  /** N33: the stuck list's rows with its filter bar on (absent: the bar is off, the list shows them all). */
  readonly stuckFound?: Read<readonly TrackedBundle[]>
  /** More open bundles than one read follows. */
  readonly stuckCapped: boolean
  readonly tiles: BundleTiles | null
  readonly openCalls: number | null
}

const NOTHING = { value: null, problem: null }

/**
 * Floor now's W2b reads (B-W2b-66): per site of the top bar's scope, hour by hour and the heat map (GET /production/boards/…),
 * the stuck bundles and their tile (production/bundles), the open help calls. A person without a section's permission
 * never reads it. Live: a burst of scans is one read at most every 10 seconds (the design's aggregation), a help call or a
 * reason reads its own part at once. Each write's refusal comes back in our words.
 */
export function useFloorBoards(api: ApiClient, can: FloorBoardsCan, partyId?: string, /** N33: the stuck list's filter bar */ f = '') {
  const scope = useOfficeScope()
  const siteIds = useMemo(() => (scope.siteId ? [scope.siteId] : scope.sites.map((site) => site.id)), [scope.siteId, scope.sites])
  const key = siteIds.join(',')
  const [hourly, setHourly] = useState<Read<readonly HourlyAnswer[]>>(NOTHING)
  const [heat, setHeat] = useState<Read<readonly HeatmapAnswer[]>>(NOTHING)
  const [stuck, setStuck] = useState<Read<readonly TrackedBundle[]> & { capped: boolean }>({ ...NOTHING, capped: false })
  const [stuckFound, setStuckFound] = useState<Read<readonly TrackedBundle[]>>(NOTHING)
  const [tiles, setTiles] = useState<BundleTiles | null>(null)
  const [openCalls, setOpenCalls] = useState<number | null>(null)

  const loadHours = useCallback(() => {
    if (!can.boards) return
    Promise.all(siteIds.map((siteId) => getHourly(api, siteId)))
      .then((value) => setHourly({ value, problem: null }))
      .catch((error: unknown) => setHourly({ value: null, problem: readProblem(error) }))
  }, [api, can.boards, siteIds])

  const loadCalls = useCallback(() => {
    if (!can.calls) return
    callCounts(api, scope.siteId, undefined, partyId)
      .then((value) => setOpenCalls(value.tiles.OPEN))
      .catch(() => setOpenCalls(null))
  }, [api, can.calls, scope.siteId, partyId])

  // N33: the tile keeps counting every stuck bundle, so the filtered list is a read of its own.
  const foundId = useRef(0)
  const loadFound = useCallback(() => {
    const id = ++foundId.current
    if (!can.bundles || !f) return
    getStuck(api, scope.siteId, partyId, f)
      .then((answer) => id === foundId.current && setStuckFound({ value: answer.bundles, problem: null }))
      .catch((error: unknown) => id === foundId.current && setStuckFound({ value: null, problem: readProblem(error) }))
  }, [api, can.bundles, scope.siteId, partyId, f])
  useEffect(() => loadFound(), [loadFound])

  const loadScanFed = useCallback(() => {
    loadHours()
    if (can.boards) {
      Promise.all(siteIds.map((siteId) => getHeatmap(api, siteId)))
        .then((value) => setHeat({ value, problem: null }))
        .catch((error: unknown) => setHeat({ value: null, problem: readProblem(error) }))
    }
    if (can.bundles) {
      getStuck(api, scope.siteId, partyId)
        .then((answer) => setStuck({ value: answer.bundles, problem: null, capped: answer.capped }))
        .catch((error: unknown) => setStuck({ value: null, problem: readProblem(error), capped: false }))
      getBundleTiles(api, scope.siteId, partyId)
        .then(setTiles)
        .catch(() => setTiles(null))
    }
  }, [api, can.boards, can.bundles, loadHours, scope.siteId, siteIds, partyId])

  const load = useCallback(() => {
    loadScanFed()
    loadCalls()
  }, [loadCalls, loadScanFed])
  const loadAll = useCallback(() => {
    load()
    loadFound()
  }, [load, loadFound])

  useEffect(() => {
    load()
    // `key`: the same sites in a new array read nothing again. F-PR-17: and again for another customer.
  }, [key, can.boards, can.bundles, can.calls, partyId])

  const rereadScans = useCoalesced(() => {
    loadScanFed()
    loadFound()
  }, 10_000)
  const onLive = useCallback(
    (change: { type: string }) => {
      const touched = boardsLiveTouches(change)
      if (touched === 'scan') rereadScans()
      if (touched === 'calls') loadCalls()
      if (touched === 'hours') loadHours()
    },
    [loadCalls, loadHours, rereadScans],
  )

  const saveReason = useCallback(
    async (hour: Hour, draft: { code: string; note: string }): Promise<{ key: string; fix: string | null } | null> => {
      if (!hour.target) return null
      try {
        await giveReason(api, hour.target.id, { reasonCode: draft.code, version: hour.target.version, ...(draft.note.trim() ? { note: draft.note.trim() } : {}) })
        loadHours()
        return null
      } catch (error) {
        loadHours()
        return boardRefusal(error)
      }
    },
    [api, loadHours],
  )

  const readTargets = useCallback((lineId: string): Promise<LineTargets> => getTargets(api, lineId), [api])
  const saveTargets = useCallback(
    async (body: Parameters<typeof setTargets>[1]): Promise<{ key: string; fix: string | null } | null> => {
      try {
        await setTargets(api, body)
        loadHours()
        return null
      } catch (error) {
        return boardRefusal(error)
      }
    },
    [api, loadHours],
  )

  const readCell = useCallback((query: { siteId: string; lineId: string | null; code: string }) => getHeatCell(api, query), [api])

  const state: BoardsState = { hourly, heat, stuck, ...(f ? { stuckFound } : {}), stuckCapped: stuck.capped, tiles, openCalls }
  return { state, load: loadAll, onLive, saveReason, readTargets, saveTargets, readCell }
}
