'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { useDataLanguage } from '../../../lib/floor-words/data-words'
import { useFloor } from '../../FloorApp'
import { keptListReasons, listBeforeRead, readListReasons } from '../../tasks/reasons/api'
import { tilesOf, type PickerList } from '../../tasks/reasons/model'
import { glyphOf } from '../../tasks/reasons/view/ReasonPicker'

const LISTS = ['SCRAP', 'REWORK'] as const

/**
 * The site's reasons of a bad garment and of a repair, as tiles; read when the window opens, else as this device last read them. The first time they are read
 * before it opens, while there is a network: a bad piece is found without one too, and it could not be said.
 */
export function useCountReasons(open: boolean): { readonly state: PickerList['state']; readonly tiles: (list: (typeof LISTS)[number]) => readonly ReasonTile[]; /** A reason in English, for who reads it in the office. */ readonly inEnglish: (list: (typeof LISTS)[number], code: string) => string | null } {
  const { api, online, sessionEnded } = useFloor()
  const language = useDataLanguage()
  const [list, setList] = useState<PickerList>(() => listBeforeRead(LISTS))
  const ahead = online && keptListReasons(LISTS) === null
  useEffect(() => {
    if (!open && !ahead) return
    let on = true
    void readListReasons(api, LISTS, online).then((answer) => {
      if (!on) return
      if (answer.signedOut) return void sessionEnded()
      setList(answer.list)
    })
    return () => {
      on = false
    }
  }, [open, ahead, api, online, sessionEnded])
  const tiles = useCallback(
    (kind: (typeof LISTS)[number]) => tilesOf(list.reasons.filter((reason) => reason.list === kind), language).map((tile): ReasonTile => ({ id: tile.id, label: tile.label, icon: glyphOf(tile.icon), tone: tile.tone })),
    [list, language],
  )
  const inEnglish = useCallback((kind: (typeof LISTS)[number], code: string) => tilesOf(list.reasons.filter((reason) => reason.list === kind), 'en').find((tile) => tile.id === code)?.label ?? null, [list])
  return { state: list.state, tiles, inEnglish }
}
