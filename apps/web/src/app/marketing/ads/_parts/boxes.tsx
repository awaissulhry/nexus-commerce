'use client'

/**
 * What stands wrong in the boxes of a page or a window, for the button that sends. The one that has the button asks
 * `useBoxes()`, puts `<BoxesOf>` around its boxes, and holds the button with `why` before any other reason.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

export interface Boxes {
  /** Of the first box that cannot be sent as it stands; null: all can. */
  why: string | null
  tell: (id: string, why: string | null) => void
}
const Here = createContext<Boxes | null>(null)

export function useBoxes(): Boxes {
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({})
  const tell = useCallback((id: string, why: string | null) => setWrong((w) => {
    if ((w[id] ?? null) === why) return w
    const { [id]: _was, ...rest } = w
    return why === null ? rest : { ...rest, [id]: why }
  }), [])
  const why = Object.values(wrong)[0] ?? null
  return useMemo(() => ({ why, tell }), [why, tell])
}
export const BoxesOf = ({ boxes, children }: { boxes: Boxes; children: ReactNode }) => <Here value={boxes}>{children}</Here>
/** For a box, and for a second button deeper in the page. */
export const useBoxesHere = (): Boxes | null => useContext(Here)
