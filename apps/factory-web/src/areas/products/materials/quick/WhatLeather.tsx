'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import type { Tannage } from '@nexus/factory-domain/product/materials/rules'
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { libraryCan, writeProblem } from '../../library/model'
import { getMaterial, updateMaterial } from '../api'
import { readLeatherFacts } from './make'
import { leatherPatch, NO_FACTS, NO_LEATHER, type LeatherAnswers } from './model'
import { WhatLeatherView } from './view/WhatLeatherView'

/**
 * "What leather is it?": a leather taken in at the door before anybody knew, asked where it is missed (its own page, its lot's page). One
 * press writes what is answered, also when it is only a part; what is still missing stays asked.
 */
export function WhatLeather({ materialId, onSaved }: { readonly materialId: string; readonly onSaved: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const may = libraryCan(session.permissions).materialsManage
  const companyId = session.company?.id ?? null
  const [name, setName] = useState('')
  const [answers, setAnswers] = useState<LeatherAnswers>(NO_LEATHER)
  const [facts, setFacts] = useState<LeatherFacts>(NO_FACTS)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const material = useRef<{ readonly id: string; readonly version: number } | null>(null)

  const load = useCallback(async () => {
    const read = await getMaterial(api, materialId)
    material.current = { id: read.id, version: read.version }
    setName(read.name)
    setAnswers({ animal: read.animalSpecies ?? '', tannage: (read.tannage as Tannage | null) ?? null, grade: read.grade ?? '', min: read.thicknessMinMm ?? '', max: read.thicknessMaxMm ?? '' })
  }, [api, materialId])
  useEffect(() => {
    if (!may) return
    load().catch(() => setProblem('leather.what.failed'))
    readLeatherFacts(api, companyId).then(setFacts, () => undefined)
  }, [api, companyId, load, may])

  const save = async () => {
    const patch = leatherPatch(answers)
    if (busy || !patch || !material.current) return
    setBusy(true)
    setProblem(null)
    try {
      const saved = await updateMaterial(api, material.current, patch)
      material.current = { id: saved.id, version: saved.version }
      onSaved()
    } catch (error) {
      setProblem(writeProblem(error).key === 'problem.write.changed' ? 'leather.what.changed' : 'leather.what.failed')
      await load().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }
  return (
    <WithMessages namespaces={['products']}>
      <WhatLeatherView name={name} may={may} answers={answers} facts={facts} busy={busy} problem={problem} onAnswers={setAnswers} onSave={() => void save()} />
    </WithMessages>
  )
}
