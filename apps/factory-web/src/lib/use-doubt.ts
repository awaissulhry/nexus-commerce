'use client'

import { useT } from './i18n/provider'
import { readTwoWays } from './typed-quantity'

/** What stands under a field whose number could be two: how to write each of them; undefined: it can only be one. */
export function useDoubt(): (text: string) => string | undefined {
  const t = useT('shell')
  return (text) => {
    const two = readTwoWays(text)
    return two ? t('typed.twoWays', two) : undefined
  }
}
