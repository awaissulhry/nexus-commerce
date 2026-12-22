import { isUuid } from '@nexus/factory-domain/core/ids'
import { markLogoUsable } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandCaller } from '../../../core/command'
import { logoBytes, storeTenantOf } from '../../../platform/branding/logo'

/**
 * The bytes of a box label's logos, by file id (box labels, 2026-12-22), for platform/print/layouts/shipping-marks.ts. Read with an
 * office or a system caller (a floor device's label is made as the tenant's system), outside any command's transaction; kept in this
 * process as the company's logo is (platform/branding/logo.ts), so a hundred boxes read a logo once.
 *
 * `partyId` is the customer whose boxes the label is for: a customer's own picture is given only for that customer (the brand
 * wall); left out, only the company's own pictures are. A file that is gone, not a PNG or JPEG, too large, of another company or
 * another customer is simply absent: the label prints without it.
 */
export async function markLogoBytes(caller: CommandCaller, companyId: string, fileIds: readonly string[], partyId: string | null = null): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>()
  const ids = [...new Set(fileIds)].filter(isUuid)
  if (ids.length === 0 || !storeTenantOf(caller)) return found
  const files = await caller.withClient((client) =>
    client.storedFile.findMany({
      where: { id: { in: ids } },
      select: { id: true, storeAccountId: true, storageKey: true, sizeBytes: true, status: true, contentType: true, companyId: true, recordType: true, recordId: true, partyId: true },
    }),
  )
  for (const file of files) {
    if (!markLogoUsable(file, companyId, partyId)) continue
    const logo = await logoBytes(caller, file)
    if (logo) found.set(file.id, logo.bytes)
  }
  return found
}
