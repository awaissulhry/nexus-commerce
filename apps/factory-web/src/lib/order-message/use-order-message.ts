'use client'

import { useCallback, useMemo, useState } from 'react'
import type { ApiClient } from '../api/client'
import { browserAddress } from '../api/browser-address'
import { downloadLink } from '../../record-panels/api'
import { previewLink } from '../../record-panels/files/api'
import { readFromStore } from '../../record-panels/store'
import { saveBytes } from '../order-lines/save-bytes'
import { cardKindOf, type OrderFile } from '../record-thread/files-view/model'
import { useFilePreviews, type PreviewAnswer } from '../record-thread/files-view/use-file-previews'
import { useOrderFileViewer } from '../record-thread/files-view/use-order-file-viewer'
import { messageFilesOf, type MessageCardActions, type MessageCardModel, type MessageFacts } from './model'
import type { OrderMessage } from './schema'

/**
 * N32 — the message card's container, ONE for both doors (the office's order and Draft / Sent page, the portal's order and Sent page):
 * the files' small pictures (a picture, a PDF's page 1) and the ONE viewer, through the files' own walled routes (`GET /files/:id/preview`
 * and `/download`: files.read and the party's wall are the server's), the chat's door and the mark. No message: no card, nothing asked.
 */
export function useOrderMessage(input: {
  readonly api: ApiClient
  readonly message: OrderMessage | null | undefined
  readonly facts: MessageFacts
  readonly onReply: (() => void) | null
  readonly onMark: ((unread: boolean) => void) | null
}): { readonly model: MessageCardModel | null; readonly actions: MessageCardActions } {
  const { api, message } = input
  const [problem, setProblem] = useState(false)
  const files = useMemo(() => messageFilesOf(message), [message])
  const previews = useFilePreviews({ files, ask: (ids) => Promise.all(ids.map((id) => previewAnswerOf(api, files, id))) })
  const open = useCallback(
    async (fileId: string, mode: 'preview' | 'download') => {
      const { download } = await downloadLink(api, fileId)
      return { mode: mode === 'preview' ? ('inline' as const) : ('download' as const), url: download.url, headers: download.headers, expiresAt: download.expiresAt }
    },
    [api],
  )
  const viewer = useOrderFileViewer({ files, open, onProblem: () => setProblem(true) })
  const onDownload = (fileId: string) => {
    const file = files.find((one) => one.id === fileId)
    if (!file) return
    setProblem(false)
    open(fileId, 'download')
      .then((link) => readFromStore({ method: 'GET', url: link.url, headers: { ...link.headers }, expiresAt: link.expiresAt }))
      .then((bytes) => saveBytes(file.name, bytes, file.contentType))
      .catch(() => setProblem(true))
  }
  return {
    model: message ? { ...input.facts, message, files, previews: previews.previews, viewer: viewer.model, problem } : null,
    actions: {
      ...(input.onReply ? { onReply: input.onReply } : {}),
      ...(input.onMark ? { onMark: input.onMark } : {}),
      onOpen: (fileId, opener) => {
        setProblem(false)
        viewer.openAt(fileId, opener)
      },
      onVisible: previews.visible,
      onPreviewFailed: previews.stale,
      onViewerIndex: viewer.onIndex,
      onViewerClose: viewer.onClose,
      onViewerRetry: viewer.onRetry,
      onDownload,
    },
  }
}

/** One tile's small picture: a picture as it is, a PDF's page 1 drawn here, anything else its kind (never asked). */
async function previewAnswerOf(api: ApiClient, files: readonly OrderFile[], fileId: string): Promise<PreviewAnswer> {
  const file = files.find((one) => one.id === fileId)
  const card = file ? cardKindOf(file) : 'OTHER'
  const kind = card === 'PICTURE' || card === 'PDF' ? card : 'OTHER'
  const none = { fileId, versionNo: file?.versionNo ?? 1, kind, small: null, pdfDrawable: false, inline: null, later: false } as const
  if (kind === 'OTHER') return none
  try {
    const { preview } = await previewLink(api, fileId)
    return kind === 'PICTURE' ? { ...none, small: { url: browserAddress(preview.url), expiresAt: preview.expiresAt } } : { ...none, pdfDrawable: true, inline: { url: preview.url, expiresAt: preview.expiresAt } }
  } catch {
    return { ...none, never: true }
  }
}
