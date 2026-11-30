'use client'

import { useCallback, useState } from 'react'
import { defaultSections } from '@nexus/factory-domain/product/techpack/rules'
import type { ApiClient } from '../../../../lib/api/client'
import { makeTechPackPdf, type TechPackPdfView } from './api'
import { makeHeld, makeProblem, type MakeDraft, type TechPackAudience, type TechPackCan } from './model'
import type { MakeDialogActions, MakeDialogModel } from './view/MakePdfDialog'

export interface MakeTarget {
  styleId: string
  styleCode: string
  styleName: string
  revision: { id: string; revision: number; status: 'DRAFT' | 'RELEASED' | 'OBSOLETE' } | null
  /** A tenant-wide style's copy: the page's company. */
  companyId: string | null
  archived: boolean
  /** The label the PDF will take ("1.1"; null: not known here — the PDF window page). */
  nextLabel: string | null
  /** The copy's completeness ("Complete: 7 of 11", the gaps); null: not known here. */
  complete: { done: number; total: number; gaps: number } | null
}

/**
 * "Make the tech pack PDF" — the window's container hook (owr-s4-7, round 38 techPdfWin / techPdfMake; the tab and the PDF window page share
 * it): the draft (the reader, the language — English first —, the reader's own parts: READER_SECTIONS), the POST (one idempotency key per
 * press; no party pick: a private-label Customer copy names its brand on the server), and what came of it. No part ticked: the press says
 * "Tick one part at least. A PDF with no part is not made." and nothing is sent.
 */
export function useMakePdf({
  api,
  target,
  can,
  online,
  onMade,
}: {
  api: ApiClient
  target: MakeTarget
  can: TechPackCan
  online: boolean
  onMade: (pdf: TechPackPdfView, draft: MakeDraft) => void
}): { model: MakeDialogModel | null; open: (reader: TechPackAudience) => void; actions: MakeDialogActions } {
  const [draft, setDraft] = useState<MakeDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const open = useCallback((reader: TechPackAudience) => {
    setProblem(null)
    setDraft({ audience: reader, language: 'en', sections: defaultSections(reader) })
  }, [])

  const submit = async () => {
    if (!draft || !target.revision) return
    if (makeHeld({ can, online, busy, revision: true, archived: target.archived })) return
    if (draft.sections.length === 0) {
      setProblem('techpack.face.pdf.noPart')
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const pdf = await makeTechPackPdf(api, target.styleId, target.revision.id, { audience: draft.audience, language: draft.language, sections: draft.sections, companyId: target.companyId })
      const made = draft
      setDraft(null)
      onMade(pdf, made)
    } catch (error) {
      setProblem(makeProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const model: MakeDialogModel | null = draft
    ? {
        styleCode: target.styleCode,
        styleName: target.styleName,
        revision: target.revision ? { revision: target.revision.revision, status: target.revision.status } : null,
        nextLabel: target.nextLabel,
        complete: target.complete,
        archived: target.archived,
        draft,
        busy,
        problem,
      }
    : null

  return {
    model,
    open,
    actions: {
      onDraft: (patch) =>
        setDraft((current) => {
          if (!current) return current
          setProblem(null)
          // Another reader starts from its own parts (prototype techPdfSet).
          if (patch.audience && patch.audience !== current.audience) return { ...current, ...patch, sections: defaultSections(patch.audience) }
          return { ...current, ...patch }
        }),
      onSubmit: () => void submit(),
      onClose: () => {
        if (!busy) setDraft(null)
      },
    },
  }
}
