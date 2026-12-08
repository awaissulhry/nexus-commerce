'use client'

import { useCallback } from 'react'
import { useFloor } from '../FloorApp'
import { LineBoardView } from '../../lib/line-board/view/LineBoardView'
import { useBoardRotation, useLineBoard } from '../../lib/line-board/use-line-board'
import { readDisplayBoard } from './api'

/**
 * `/floor/display` (SCR-173, design floor.display; MES-166): the wall screen of a DISPLAY device. Nobody signs in: the
 * device's token reads its own line's board every 10 seconds (a display has no session, so no live stream), the views
 * turn by themselves and nothing on it can be pressed. A revoked device goes back to enrolment; after a power cut the
 * floor app opens this page by itself (FloorApp's gate).
 *
 * owr-a-gh-409 (glitch hunt SW-BOARDDISPLAY409): only a line board reads the board. Any other device is sent Home (or to
 * sign-in) by the floor app (#2957), but this page's read ran first (a page's effects run before the app's) and the API
 * refused it with a 409 NOT_A_BOARD on every open. Now such a device reads nothing and says, until it leaves, what it is not.
 */
export function LineDisplay() {
  const { device } = useFloor()
  const { view } = useBoardRotation()
  if (device?.rules?.landing !== 'LINE_BOARD') return <LineBoardView model={{ board: null, problem: 'notABoard', view, staleSince: null }} />
  return <DisplayBoard view={view} />
}

/** The board of this line board, read with its device token. */
function DisplayBoard({ view }: { view: number }) {
  const store = useFloor()
  const read = useCallback(() => readDisplayBoard(store.api), [store.api])
  const { board, problem, staleSince } = useLineBoard(read, { onSignedOut: () => void store.reload() })
  return <LineBoardView model={{ board, problem, view, staleSince }} />
}
