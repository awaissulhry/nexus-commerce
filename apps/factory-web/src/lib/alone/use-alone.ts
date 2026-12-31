'use client'

import { useEffect, useState } from 'react'
import type { AloneRight } from '@nexus/factory-domain/approvals/alone'
import { useOfficeApi } from '../session/context'
import { readAloneMine } from './api'

/**
 * "May I decide my own here?": the rights for which the reader is alone in this company. Asked only while `wanted` (a page with something of their
 * own on it), and never a yes by itself: the server asks again when it is written. Until the answer is here, and where it does not come: none.
 */
export function useAlone(companyId: string | null | undefined, wanted: boolean, /** Asked again when it changes. */ version = 0): (right: AloneRight) => boolean {
  const api = useOfficeApi()
  const [rights, setRights] = useState<{ readonly of: string; readonly held: ReadonlySet<string> } | null>(null)
  useEffect(() => {
    if (!wanted || !companyId) return
    let live = true
    readAloneMine(api, companyId).then((answer) => (live ? setRights({ of: companyId, held: new Set(answer.rights) }) : undefined), () => undefined)
    return () => {
      live = false
    }
  }, [api, companyId, wanted, version])
  return (right) => rights !== null && rights.of === companyId && rights.held.has(right)
}
