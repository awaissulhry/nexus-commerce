'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveChanges } from '../../record-panels/live'
import { fetchBasketHome } from '../basket/api'
import { StepsWindowOf, type StepsTarget } from '../basket/steps/StepsWindow'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { phoneHead, usePhoneHead } from '../frame/phone-head'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import { readFloorBoard, type BoardScope, type FloorBoard } from './api'
import { basketPath, boardTabShown, chipsOf, firstChip, problemsOf } from './model'
import { FloorBoardView, type FloorBoardAction } from './view/BoardView'

/**
 * owb-fl9 step 2 — the live `/floor/board` (the team leader's tab "Board"): reads the board of My team (or the Whole floor), on opening,
 * when the network is back, and on a live change of the floor; a tap opens the basket's page. A worker's phone has no tab: the page
 * says so in words (never a dead tab). owb-fl-lm3a: it opens on the department this phone stands in (the basket home's read names it),
 * a row's step opens the Steps window (as on the leader's home), a PC draws the columns.
 * owb-fl-lm7 (P/floor.js floorBoard): it opens on the phone's department even with no basket there (and keeps it on Whole floor);
 * "My team" wears the team's badge (the one the phone's head shows).
 * owb-fl-lm10 row 27 (P/floor.js floorBoard: `UI.floor.mine` only after a tap): it opens on the Whole floor; "My team" is one tap.
 */

let keptBoard: { readonly scope: BoardScope; readonly board: FloorBoard; readonly at: number } | null = null
const LIVE = (type: string) => type.startsWith('production.') || type.startsWith('help_call.')

export function FloorBoardPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const { frame, onFrame } = store.frame('tile.board', { showHome: true })
  const { api, me, online, sessionEnded } = store
  const leader = boardTabShown(me?.permissions ?? [])
  const [scope, setScope] = useState<BoardScope>(keptBoard?.scope ?? 'floor')
  const [board, setBoard] = useState<FloorBoard | null>(keptBoard?.board ?? null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(keptBoard ? 'ready' : 'loading')
  const [chip, setChip] = useState<string | null>(null)
  const [readAt, setReadAt] = useState(keptBoard?.at ?? 0)
  const [steps, setSteps] = useState<StepsTarget | null>(null)
  const person = me?.worker.id ?? null
  const head = usePhoneHead(person)
  // The department this phone stands in: the board opens on it (null: the first chip with baskets).
  const [here, setHere] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    if (!leader || here !== undefined) return
    let live = true
    void fetchBasketHome(api).then((answer) => {
      if (live) setHere(answer.ok ? (answer.value.department?.id ?? null) : null)
    })
    return () => {
      live = false
    }
  }, [api, leader, here])

  const read = useCallback(async () => {
    if (!leader) return
    const answer = await readFloorBoard(api, scope)
    if (answer.ok) {
      const at = Date.now()
      keptBoard = { scope, board: answer.value, at }
      // owr-s5-4 F1: the Whole floor's read keeps the Board tab's red count fresh (the frame's tabs and bar read it).
      if (scope === 'floor' && person) phoneHead.noteProblems(person, problemsOf(answer.value))
      setBoard(answer.value)
      setReadAt(at)
      setState('ready')
      return
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setState(keptBoard && keptBoard.scope === scope ? 'ready' : 'failed')
  }, [api, scope, leader, sessionEnded, person])

  useEffect(() => {
    if (me) void read()
  }, [me, online, read])

  // The first chip, once the board and the phone's department are known (a tap keeps the chosen one).
  useEffect(() => {
    if (board && here !== undefined) setChip((now) => now ?? firstChip(chipsOf(board), here))
  }, [board, here])

  // N27 (the Owner, 2026-12-17): a department picked in the phone's head on this page moves the chip to it, as the Baskets tab follows
  // the same pick (All departments keeps the chip: the board's chips have no All).
  const picks = useRef(head.picks)
  useEffect(() => {
    if (picks.current === head.picks || !board) return
    picks.current = head.picks
    if (!head.allDepartments) setChip(firstChip(chipsOf(board), head.look?.id ?? null))
  }, [head.picks, head.look, head.allDepartments, board])

  useLiveChanges({ onChange: (change) => (LIVE(change.type) ? void read() : undefined), onReconnect: () => void read() }, Boolean(me) && online && leader)

  const onAction = (action: FloorBoardAction) => {
    switch (action.type) {
      case 'scope':
        if (action.scope === scope) return
        setState('loading')
        return setScope(action.scope)
      case 'chip':
        return setChip(action.key)
      case 'open':
        return router.push(basketPath(action.code))
      case 'step':
        return setSteps({ kind: 'code', code: action.code })
      case 'retry':
        setState('loading')
        return void read()
    }
  }

  useFloorKeys({ escape: () => router.push('/floor') })

  if (!me) return null
  return (
    <>
      <FloorFrameView frame={frame} onFrame={onFrame}>
        <FloorBoardView model={{ leader, scope, chip, board, state, online, readAt, team: head.team }} onAction={onAction} />
      </FloorFrameView>
      {steps ? <StepsWindowOf open onClose={() => setSteps(null)} target={steps} leader onChanged={() => void read()} /> : null}
    </>
  )
}
