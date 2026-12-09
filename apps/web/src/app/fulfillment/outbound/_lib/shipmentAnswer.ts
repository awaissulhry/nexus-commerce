/**
 * What a refused shipment call means, in words a person on the floor can act on (plan U4). Pure: the tests import it in
 * Node.
 *
 *   403        the call needs a signed-in person: since Outbound T3 the API records who picked and who packed from the
 *              session, never from the request body
 *   404        the shipment is gone (cancelled and binned, or a stale link)
 *   409        Outbound T1's one state table refused the move: `{ error, code: 'SHIPMENT_STATE', from, to }`
 *   otherwise  the API's own `error`, else its status
 */

export interface ShipmentRefusalBody {
  error?: string
  code?: string
  from?: string
  to?: string
}

/** A shipment status as words ("READY_TO_PICK" → "ready to pick"). */
export function statusWords(status: string | null | undefined): string {
  return (status ?? '').toLowerCase().replace(/_/g, ' ')
}

export function refusalWords(status: number, body: ShipmentRefusalBody | null | undefined, doing: string): string {
  if (status === 403) return `Sign in again to ${doing}: Nexus records who did it.`
  if (status === 404) return 'This shipment no longer exists. Refresh the list.'
  if (status === 409 && body?.code === 'SHIPMENT_STATE') {
    if (body.from && body.to && body.from !== body.to) {
      return `This shipment is ${statusWords(body.from)} now, so it cannot be ${statusWords(body.to)}. Refresh to see where it is.`
    }
    return body.error ?? 'This shipment changed in the meantime. Refresh and try again.'
  }
  return body?.error ?? `Nexus answered ${status}.`
}

/** Reads a refused answer's body (it may not be JSON) and words it. */
export async function readRefusal(res: Response, doing: string): Promise<string> {
  const body = await res.json().catch(() => null) as ShipmentRefusalBody | null
  return refusalWords(res.status, body, doing)
}
