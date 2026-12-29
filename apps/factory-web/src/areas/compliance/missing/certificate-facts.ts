import type { ApiClient } from '../../../lib/api/client'
import { orWithout } from '../../../lib/api/unread'
import { getStyleFacts, listCertificates, type Certificate, type StyleFacts } from '../certificates/api'
import { listBodies, type NotifiedBody } from '../certificates/depth/api'

export interface CertificateFacts {
  readonly style: StyleFacts | null
  readonly bodies: readonly NotifiedBody[]
  readonly register: readonly Certificate[]
}

/**
 * What the window of a new certificate fills in: the product's standard, the notified bodies, the certificates there are. UNREAD when one of them
 * got no answer: a window without the bodies looks as if the company had none, and the person would type one that is there already.
 */
export async function certificateFacts(api: ApiClient, styleId: string): Promise<CertificateFacts | 'UNREAD'> {
  try {
    const [style, bodies, register] = await Promise.all([
      orWithout(getStyleFacts(api, styleId), null),
      orWithout(listBodies(api, { status: 'ACTIVE' }).then((answer) => answer.bodies), []),
      orWithout(listCertificates(api).then((answer) => answer.certificates), []),
    ])
    return { style, bodies, register }
  } catch {
    return 'UNREAD'
  }
}
