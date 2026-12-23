import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { labelsOwedSchema, lookedSchema, owedPrintedSchema, type LabelsOwedRead, type LookedBody, type NotGoodBody, type OwedPrinted, type OwedSubject } from '../../record-panels/labels-owed/api'
import { floorRead, floorWrite, seg, withLabelPdf, type TaskOutcome } from '../tasks/shared/task-api'

/** Labels still to print, on the phone and the tablet: the same read and the same acts as the office's card (record-panels/labels-owed). */
export const readOwed = (api: ApiClient, on: OwedSubject): Promise<TaskOutcome<LabelsOwedRead>> => floorRead(api, '/production/serials/owed', { query: { ...on }, schema: labelsOwedSchema })

export const printOwed = async (api: ApiClient, body: { readonly workOrderId: string; readonly workOrderSizeId: string; readonly shipmentId?: string }, idempotencyKey: string): Promise<TaskOutcome<OwedPrinted>> =>
  withLabelPdf(api, await floorWrite(api, 'POST', '/production/serials/owed/print', { body, schema: owedPrintedSchema, idempotencyKey }), (value) => value.pdf)

export const sayElsewhere = (api: ApiClient, body: { readonly workOrderSizeId: string; readonly bundleId?: string; readonly shipmentId?: string; readonly quantity: number; readonly reason: string }, idempotencyKey: string): Promise<TaskOutcome<{ id: string; quantity: number }>> =>
  floorWrite(api, 'POST', '/production/serials/owed/elsewhere', { body, schema: z.object({ id: z.string(), quantity: z.number() }), idempotencyKey })

export const undoElsewhere = (api: ApiClient, noteId: string, idempotencyKey: string): Promise<TaskOutcome<{ quantity: number }>> => floorWrite(api, 'POST', `/production/serials/owed/elsewhere/${seg(noteId)}/undo`, { schema: z.object({ quantity: z.number() }), idempotencyKey })

export const sayLooked = (api: ApiClient, body: LookedBody, idempotencyKey: string): Promise<TaskOutcome<{ quantity: number; at: string }>> => floorWrite(api, 'POST', '/production/serials/owed/looked', { body, schema: lookedSchema, idempotencyKey })

export const undoLooked = (api: ApiClient, body: { readonly workOrderSizeId: string; readonly at: string }, idempotencyKey: string): Promise<TaskOutcome<{ quantity: number }>> => floorWrite(api, 'POST', '/production/serials/owed/looked/undo', { body, schema: z.object({ quantity: z.number() }), idempotencyKey })

export const printNotGood = async (api: ApiClient, body: NotGoodBody, idempotencyKey: string): Promise<TaskOutcome<OwedPrinted>> =>
  withLabelPdf(api, await floorWrite(api, 'POST', '/production/serials/owed/not-good', { body, schema: owedPrintedSchema, idempotencyKey }), (value) => value.pdf)
