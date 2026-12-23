'use client'

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import { useOfficeApi } from '../../../../../lib/session/context'
import { WithMessages } from '../../../../../record-panels/i18n'
import { readProblem, writeProblem } from '../../../../warehouse/shipments/model'
import { fileBytes, readDrawingPages, saveDrawingPages, type DrawingPages } from './api'
import { PRINT_NS } from './model'
import { imageDrawn, pdfPageDrawn, type DrawnPage } from './page-image'
import { openingOf, pageKeyOf, pagesInARow, toSaveOf, type DrawingPage, type PageChoice } from './pages/model'
import { DrawingPagesView, type DrawingPagesViewModel } from './pages/view/DrawingPagesView'

/**
 * "Which page is which product?": the approved drawing of the whole order, and one press that gives each product its own page. Opened from the print's window
 * and from the designer's desk; for who places the scan code. Mounted only while open.
 */
export interface DrawingPagesWindowProps {
  readonly open: boolean
  readonly orderId: string
  /** `saved`: something was said; the page that opened it reads again. */
  readonly onClose: (saved: boolean) => void
}

export function DrawingPagesWindow(props: DrawingPagesWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={PRINT_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

/** How wide a small page is drawn, in pixels. */
const DRAWN_WIDTH = 360

function Container({ open, orderId, onClose }: DrawingPagesWindowProps): ReactElement {
  const api = useOfficeApi()
  const [read, setRead] = useState<DrawingPages | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [pages, setPages] = useState<readonly DrawingPage[]>([])
  const [opening, setOpening] = useState<{ readonly choice: PageChoice; readonly filled: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<DrawingPagesViewModel['problem']>(null)
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const answer = await readDrawingPages(api, orderId)
      // Every page is drawn before anything is asked: a person chooses what they see.
      const drawn = new Map<string, DrawnPage>()
      const counts: { fileId: string; pages: number }[] = []
      for (const file of answer.files) {
        const bytes = await fileBytes(api, file.fileId)
        if (file.contentType !== 'application/pdf') {
          const copy = new Uint8Array(bytes)
          drawn.set(pageKeyOf({ fileId: file.fileId, page: 1 }), await imageDrawn(URL.createObjectURL(new Blob([copy]))))
          counts.push({ fileId: file.fileId, pages: 1 })
          continue
        }
        const first = await pdfPageDrawn(bytes, 1, DRAWN_WIDTH)
        drawn.set(pageKeyOf({ fileId: file.fileId, page: 1 }), first)
        for (let page = 2; page <= first.pages; page += 1) drawn.set(pageKeyOf({ fileId: file.fileId, page }), await pdfPageDrawn(bytes, page, DRAWN_WIDTH))
        counts.push({ fileId: file.fileId, pages: first.pages })
      }
      setPages(pagesInARow(counts, drawn))
      setOpening(openingOf(answer, counts))
      setRead(answer)
    } catch (error) {
      setFailed(isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found') ? 'pages.notForYou' : readProblem(error))
    }
  }, [api, orderId])
  useEffect(() => void load(), [load])

  const choice = opening?.choice ?? {}
  const save = async () => {
    if (!read || busy) return
    const body = toSaveOf(read, choice)
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      await saveDrawingPages(api, orderId, body, key.current.key)
      onClose(true)
    } catch (error) {
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
      setBusy(false)
      void load()
    }
  }

  const model: DrawingPagesViewModel = {
    open,
    state: failed ? 'failed' : !read ? 'reading' : read.files.length === 0 ? 'none' : 'ready',
    readProblem: failed,
    read,
    pages,
    choice,
    filled: opening?.filled ?? false,
    busy,
    problem,
  }
  return (
    <DrawingPagesView
      model={model}
      actions={{
        onClose: () => onClose(false),
        onChoose: (lineId, page) => setOpening((current) => (current ? { filled: false, choice: { ...current.choice, [lineId]: page } } : current)),
        onSave: () => void save(),
      }}
    />
  )
}
