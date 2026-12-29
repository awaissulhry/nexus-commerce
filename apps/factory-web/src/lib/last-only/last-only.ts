import { useState } from 'react'

/** Numbers the questions of one place: each call starts a new one and gives back how its answer learns whether it is still the last. */
export function lastOnly(): () => () => boolean {
  let last = 0
  return () => {
    const mine = (last += 1)
    return () => mine === last
  }
}

/** The same for as long as the part stands. */
export const useLastOnly = (): (() => () => boolean) => useState(lastOnly)[0]
