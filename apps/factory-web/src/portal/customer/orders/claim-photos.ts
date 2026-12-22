'use client'

import { useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { holdFiles, type HeldFile } from '../../../lib/request-compose/files'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { announcePhoto, completePhoto, type CaseType } from '../returns/api'
import { PHOTO_TYPES } from '../returns/model'

/**
 * The photos of a complaint or a return, chosen before it is sent: they stay in this browser and go right after it, each to the new case.
 * One that does not go never takes the case back: `send` says how many are missing, and the case's own page takes them again.
 */
export interface ClaimPhotos {
  readonly held: readonly HeldFile[]
  readonly leftOut: number
  add: (files: readonly File[]) => void
  remove: (key: string) => void
  clear: () => void
  /** Sends them to the case; how many did not go. */
  send: (api: ApiClient, type: CaseType, caseId: string) => Promise<number>
}

const isPhoto = (file: Pick<HeldFile, 'contentType'>): boolean => (PHOTO_TYPES as readonly string[]).includes(file.contentType === 'image/jpg' ? 'image/jpeg' : file.contentType)

export function heldPhotos(held: readonly HeldFile[], dropped: readonly { readonly name: string; readonly type?: string; readonly size: number }[], keyOf: (index: number) => string): { held: HeldFile[]; leftOut: number } {
  const next = holdFiles(held, dropped, keyOf)
  return { ...next, held: next.held.map((file) => (file.problem === null && !isPhoto(file) ? { ...file, problem: { key: 'files.problem.photo' } } : file)) }
}

export function useClaimPhotos(): ClaimPhotos {
  const [state, setState] = useState<{ readonly held: readonly HeldFile[]; readonly leftOut: number }>({ held: [], leftOut: 0 })
  const files = useRef(new Map<string, File>())
  return {
    ...state,
    add: (dropped) => {
      const keys = dropped.map(() => newIdempotencyKey())
      dropped.forEach((file, index) => files.current.set(keys[index]!, file))
      setState((now) => heldPhotos(now.held, dropped.map((file) => ({ name: file.name, type: file.type, size: file.size })), (index) => keys[index]!))
    },
    remove: (key) => {
      files.current.delete(key)
      setState((now) => ({ ...now, held: now.held.filter((file) => file.key !== key) }))
    },
    clear: () => {
      files.current.clear()
      setState({ held: [], leftOut: 0 })
    },
    send: async (api, type, caseId) => {
      let missing = 0
      for (const row of state.held.filter((file) => file.problem === null)) {
        const file = files.current.get(row.key)
        if (!file) continue
        try {
          const bytes = await file.arrayBuffer()
          const contentType = row.contentType === 'image/jpg' ? 'image/jpeg' : row.contentType
          const { file: announced, upload } = await announcePhoto(api, type, caseId, { originalName: row.name, contentType, sizeBytes: row.sizeBytes, sha256: await sha256Hex(bytes), lineId: null }, newIdempotencyKey())
          await putToStore(upload, bytes)
          await completePhoto(api, type, caseId, announced.id, newIdempotencyKey())
        } catch {
          missing += 1
        }
      }
      return missing
    },
  }
}
