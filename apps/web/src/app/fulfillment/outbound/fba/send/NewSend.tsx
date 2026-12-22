'use client'

/**
 * "New draft" (easy send, slice 9): the same SKU picker as "Add SKUs", then the send window, filled with what Amazon
 * needs (`newSendModel.ts`). From, To and the units are changed there. Writes a draft only: no units are held, nothing goes to
 * Amazon.
 */
import { ResourcePickerDialog } from '@/design-system/components'
import { getBackendUrl } from '@/lib/backend-url'

import { FBA_ROUTES, readOnePlanAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { fetchSendDraft, patchDraft, postDraftAdd } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { ADD_SKUS } from '../fbaShipments'
import { rememberNeed } from './fromNeed'
import { startSend, type Started } from './newSendModel'
import { requestNeed } from './SendNeedButton'
import { useSkuSearch } from './useSkuSearch'

export async function startSendNow(picked: readonly string[]): Promise<Started> {
  const made = await startSend(picked, {
    facts: (productIds) => fetchSendDraft({ productIds }),
    need: requestNeed,
    emptyDraft: async (from, market) => {
      const answer = await postDraftAdd({ from, market, lines: [] })
      return answer.ok ? { ok: true, planId: answer.planId } : { ok: false, message: answer.message }
    },
    plan: async (planId) => {
      const res = await fetch(`${getBackendUrl()}${FBA_ROUTES.plan(planId)}`)
      return readOnePlanAnswer(res.status, await res.json().catch(() => null))
    },
    save: (planId, lines) => patchDraft(planId, { lines }),
  })
  if (made.ok) rememberNeed(made.answer, null)
  return made
}

export function NewSendPicker({ open, onPicked, onClose }: { open: boolean; onPicked: (productIds: string[]) => void; onClose: () => void }) {
  const search = useSkuSearch(open)
  return (
    <ResourcePickerDialog
      open={open} title={ADD_SKUS.newTitle} noun={ADD_SKUS.noun} choices={search.choices} initialSelected={[]}
      search="remote" query={search.query} onQueryChange={search.onQuery} searchPlaceholder={ADD_SKUS.search}
      loading={search.loading} error={search.error} emptyText={search.emptyText} onDone={onPicked} onCancel={onClose}
    />
  )
}
