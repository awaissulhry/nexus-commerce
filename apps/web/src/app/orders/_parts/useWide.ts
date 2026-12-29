'use client'

/**
 * Is there room for every column of a list? A 1280 px screen has about 1,200 px for the sheet: the columns that say the same as
 * their neighbour go together there, so nothing hides behind the buttons at the right end. Measured on the page itself, so the open
 * page list at the left and a wide screen count too.
 */
import { useLayoutEffect, useState, type RefObject } from 'react'

export function useWide(box: RefObject<HTMLElement | null>, from: number): boolean {
  // A list must be made again when this turns (its `key`): the sheet keeps the width a column was made with.
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const look = () => { if (el.clientWidth) setWide(el.clientWidth >= from) }
    look()
    const watch = new ResizeObserver(look)
    watch.observe(el)
    return () => watch.disconnect()
  }, [box, from])
  return wide
}
