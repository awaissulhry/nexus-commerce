'use client'

import { useCallback, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { createRole, roleTemplates } from '../../admin/roles/new-role/api'
import { createProblem, offeredTemplates, slugOf } from '../../admin/roles/new-role/model'
import { useFreshCode } from '../../admin/security/step-up/fresh'
import { isStepUpCancelled } from '../../admin/shared/step-up'
import type { NewRoleWindowModel } from './view/NewRoleWindow'

/**
 * owr-s3-fin3 (finish audit row 8; prototype org.js:259 window `rnew`, :326 roleAdd) — "A new role…" on a person's profile, on Admin's
 * OWN command (no new rights path): the ready-made office roles a person may copy (`GET /auth/roles/templates`, `copyable`) are the
 * choices of "Its rights in the software are like"; Make the role asks the fresh code first (a new role always asks one) and copies
 * that role (`POST /auth/roles`, roles.manage) with the name and what it does; then the person takes the new role (`onMade(name)`: the
 * page writes the person's role, today's PATCH). A name that is empty or taken is refused in the design's words.
 */
export function useNewRole(api: ApiClient, args: { readonly takenNames: readonly string[]; readonly takenKeys: readonly string[]; readonly onMade: (name: string) => void }) {
  const [model, setModel] = useState<NewRoleWindowModel | null>(null)
  const fresh = useFreshCode(api)

  const open = useCallback(() => {
    setModel({ templates: null, readProblem: null, name: '', like: null, does: '', said: null, busy: false })
    roleTemplates(api).then(
      (all) => {
        const templates = offeredTemplates(all).filter((template) => template.copyable).map((template) => ({ key: template.key, name: template.name }))
        // P's default: Worker (ROLES0's own), else the first role offered.
        const like = (templates.find((template) => template.name.toLowerCase() === 'worker') ?? templates[0])?.key ?? null
        setModel((current) => (current ? { ...current, templates, like: current.like ?? like } : current))
      },
      (error: unknown) => setModel((current) => (current ? { ...current, readProblem: createProblem(error) } : current)),
    )
  }, [api])

  const make = async () => {
    if (!model || model.busy) return
    const name = model.name.trim().slice(0, 40)
    if (!name) return setModel({ ...model, said: { key: 'role.new.nameFirst' } })
    if (args.takenNames.some((taken) => taken.toLowerCase() === name.toLowerCase())) return setModel({ ...model, said: { key: 'role.new.taken' } })
    if (!model.like) return
    const does = model.does.trim().slice(0, 140)
    setModel({ ...model, busy: true, said: null })
    try {
      await fresh.ensureFresh('newRole.freshSentence')
      await fresh.guard('newRole.freshSentence', () => createRole(api, { key: slugOf(name, args.takenKeys), name, basedOn: model.like!, ...(does ? { description: does } : {}) }))
      setModel(null)
      args.onMade(name)
    } catch (error) {
      setModel((current) => (current ? { ...current, busy: false, said: isStepUpCancelled(error) ? null : { key: createProblem(error), admin: true } } : current))
    }
  }

  return {
    model,
    stepUp: fresh.stepUp,
    open,
    actions: {
      onName: (name: string) => setModel((current) => (current && !current.busy ? { ...current, name, said: null } : current)),
      onLike: (like: string) => setModel((current) => (current && !current.busy ? { ...current, like } : current)),
      onDoes: (does: string) => setModel((current) => (current && !current.busy ? { ...current, does } : current)),
      onMake: () => void make(),
      onClose: () => setModel((current) => (current?.busy ? current : null)),
      onStepUpSubmit: (code: string) => void fresh.submit(code),
      onStepUpClose: fresh.cancel,
    },
  }
}
