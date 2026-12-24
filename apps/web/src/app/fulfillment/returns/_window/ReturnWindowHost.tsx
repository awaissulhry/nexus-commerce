'use client'

/** Mounted once on Returns: shows the one return window for `?return=<id>&part=<tab>`. */
import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { parseWindowParam } from '../../_area/window/windowParam'
import { closeReturn, forgetSteps, openReturn, RETURN_WINDOW, returnTabOf } from './returnDoor'
import { ReturnWindow } from './ReturnWindow'

export function ReturnWindowHost() {
  const { id, tab, legacy } = parseWindowParam(RETURN_WINDOW, new URLSearchParams(useSearchParams()?.toString() ?? ''))
  useEffect(() => { if (!id) forgetSteps() }, [id])
  // A link of the older page (`?drawer=<id>`).
  useEffect(() => { if (!id && legacy) openReturn(legacy.value) }, [id, legacy])
  if (!id) return null
  const part = returnTabOf(tab)
  return <ReturnWindow returnId={id} tab={part} onGo={(next) => openReturn(next, part)} onTab={(next) => openReturn(id, next)} onClose={closeReturn} />
}
