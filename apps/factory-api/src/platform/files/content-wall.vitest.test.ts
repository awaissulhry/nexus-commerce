import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import { systemContext } from '../outbox/system'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall'
import { contentOwnerOf, contentShownTo, outsidePartyOf, plainFloorNames, walledForOutside, type ContentOwner, type NamedFile } from './content-wall'

/**
 * fix-wall-1 (the brand wall; W25 / T25): the pure part of the one rule for portal and link file reads — a reader of customer B
 * is shown a file only when every record of its content (the file's own, then each source's) is B's or of no customer.
 * The database part (an old copy of a mixed lot's photo on B's order) is content-wall.pg.vitest.test.ts.
 */

const B = newId()
const A = newId()
const own: ContentOwner = { kind: 'party', partyId: B }
const none: ContentOwner = { kind: 'party', partyId: null }

describe('contentShownTo: every record of the content is the reader’s or of no customer', () => {
  it('its own file, our own file, a copy of its own or of our own: shown', () => {
    expect(contentShownTo([own], B)).toBe(true)
    expect(contentShownTo([none], B)).toBe(true)
    expect(contentShownTo([own, own], B)).toBe(true)
    expect(contentShownTo([own, none, none], B)).toBe(true)
  })

  it('a copy of another customer’s, of a mixed lot (the every-party marker), of a gone record, at any hop: not shown', () => {
    expect(contentShownTo([own, { kind: 'party', partyId: A }], B)).toBe(false)
    expect(contentShownTo([own, { kind: 'party', partyId: EVERY_PARTY_MARKER }], B)).toBe(false)
    expect(contentShownTo([own, own, { kind: 'party', partyId: EVERY_PARTY_MARKER }], B)).toBe(false)
    expect(contentShownTo([own, { kind: 'unknown' }], B)).toBe(false)
    // A file on another customer's record (old data: shared with B before B-TH-003).
    expect(contentShownTo([{ kind: 'party', partyId: A }], B)).toBe(false)
    // Nothing read at all: fail closed.
    expect(contentShownTo([], B)).toBe(false)
  })
})

describe('contentOwnerOf: a record as the office’s file reads name it', () => {
  it('a record’s wall party (a mixed work order: the marker), a customer, none; unreadable: unknown', () => {
    expect(contentOwnerOf({ kind: 'record', recordType: 'SalesOrder', scope: { companyId: null, siteId: null, partyId: B } })).toEqual(own)
    expect(contentOwnerOf({ kind: 'record', recordType: 'WorkOrder', scope: { companyId: null, siteId: null, partyId: null, wallPartyId: EVERY_PARTY_MARKER } })).toEqual({ kind: 'party', partyId: EVERY_PARTY_MARKER })
    expect(contentOwnerOf({ kind: 'record', recordType: 'WorkOrder', scope: { companyId: null, siteId: null, partyId: null, wallPartyId: B } })).toEqual(own)
    expect(contentOwnerOf({ kind: 'record', recordType: 'Company', scope: { companyId: null, siteId: null, partyId: null } })).toEqual(none)
    expect(contentOwnerOf({ kind: 'customer', partyId: A })).toEqual({ kind: 'party', partyId: A })
    expect(contentOwnerOf({ kind: 'none' })).toEqual(none)
    expect(contentOwnerOf({ kind: 'unknown' })).toEqual({ kind: 'unknown' })
  })
})

describe('walledForOutside: only portal and link readers are walled', () => {
  const tenantId = newId()
  const ids = [newId(), newId()]
  const refusing = (context: CommandCaller['factoryContext']): CommandCaller => ({
    factoryContext: context,
    withClient: () => Promise.reject(new Error('no read is expected here')),
  })

  it('the office, the floor and the system: nothing walled, nothing read', async () => {
    expect(await walledForOutside(refusing({ audience: 'office', tenantId, actorId: newId(), grants: [], requestId: 'x' }), ids)).toEqual(new Set())
    expect(await walledForOutside(refusing({ audience: 'floor', tenantId, actorId: newId(), siteId: newId(), deviceId: newId(), grants: [], requestId: 'x' }), ids)).toEqual(new Set())
    expect(await walledForOutside(refusing(systemContext(tenantId, 'x')), ids)).toEqual(new Set())
    expect(outsidePartyOf({ audience: 'office', tenantId, actorId: newId(), grants: [], requestId: 'x' })).toBeNull()
  })

  it('a portal or a link caller that cannot be read as its tenant’s system (no request): every file walled (fail closed); no file: none', async () => {
    const partner = refusing({ audience: 'partner', tenantId, actorId: newId(), partyId: B, grants: [], requestId: 'x' })
    expect(await walledForOutside(partner, ids)).toEqual(new Set(ids))
    expect(await walledForOutside(partner, [])).toEqual(new Set())
    expect(outsidePartyOf({ audience: 'link', tenantId, linkId: newId(), partyId: B, record: { type: 'SalesOrder', id: newId() }, grants: [], requestId: 'x' })).toBe(B)
  })
})

// Session 5 N23 (lead's review, the brand wall): the one rule of every portal read that names a file of a chat with the floor.
describe('plainFloorNames: the brand reads a floor person’s file under a plain name', () => {
  const group = newId()
  const file = (over: Partial<NamedFile> = {}): NamedFile => ({ id: newId(), recordType: 'ChatGroup', recordId: group, contentType: 'application/pdf', visibility: ['OFFICE', 'FLOOR', 'PARTNER'], originalName: 'Cut plan Made-up Other Brand.pdf', ...over })
  const store = (messages: readonly { authorKind: string; attachmentFileIds: string[] }[]) => {
    const asked: { recordIds: string[]; fileIds: string[] }[] = []
    const client = {
      message: {
        findMany: async ({ where }: { where: { thread: { is: { recordType: string; recordId: { in: string[] } } }; attachmentFileIds: { hasSome: string[] } } }) => {
          asked.push({ recordIds: where.thread.is.recordId.in, fileIds: where.attachmentFileIds.hasSome })
          return messages.filter((row) => row.attachmentFileIds.some((id) => where.attachmentFileIds.hasSome.includes(id)))
        },
      },
    }
    return { asked, client: client as never }
  }

  it('a paper the office let out, a photo, a voice message: what it is and its ending, never the uploaded name', async () => {
    const paper = file()
    const photo = file({ contentType: 'image/jpeg', originalName: 'Made-up Other Brand sleeve.jpg' })
    const voice = file({ contentType: 'audio/webm', originalName: 'Made-up Other Brand.webm' })
    const { client } = store([{ authorKind: 'WORKER', attachmentFileIds: [paper.id, photo.id, voice.id] }])
    const read = await plainFloorNames(client, [paper, photo, voice])
    expect(read.map((one) => [one.id, one.originalName])).toEqual([[paper.id, 'document.pdf'], [photo.id, 'photo.jpg'], [voice.id, 'voice-message.webm']])
    expect(JSON.stringify(read)).not.toContain('Other Brand')
    expect(paper.originalName).toBe('Cut plan Made-up Other Brand.pdf') // the office's row stays as it is
  })

  it('the brand’s own paper and the office’s keep their names, also when shown to the floor', async () => {
    const brand = file({ originalName: 'size-list.pdf' })
    const office = file({ visibility: ['OFFICE', 'PARTNER'], originalName: 'proforma-note.pdf' })
    const { client } = store([{ authorKind: 'PARTY', attachmentFileIds: [brand.id] }, { authorKind: 'USER', attachmentFileIds: [office.id] }])
    expect((await plainFloorNames(client, [brand, office])).map((one) => one.originalName)).toEqual(['size-list.pdf', 'proforma-note.pdf'])
  })

  it('a newer version of a floor paper is the floor’s too (the message names the first one); one on no message: by the floor’s mark', async () => {
    const first = newId()
    const newer = file({ seriesId: first })
    const loose = file()
    const { client, asked } = store([{ authorKind: 'WORKER', attachmentFileIds: [first] }])
    expect((await plainFloorNames(client, [newer, loose])).map((one) => one.originalName)).toEqual(['document.pdf', 'document.pdf'])
    expect(asked).toEqual([{ recordIds: [group], fileIds: [newer.id, first, loose.id] }])
  })

  it('no file of a chat group: nothing is read, nothing changes', async () => {
    const order = file({ recordType: 'SalesOrder' })
    const client = { message: { findMany: () => Promise.reject(new Error('no read is expected here')) } } as never
    expect(await plainFloorNames(client, [order])).toEqual([order])
    expect(await plainFloorNames(client, [])).toEqual([])
  })
})
