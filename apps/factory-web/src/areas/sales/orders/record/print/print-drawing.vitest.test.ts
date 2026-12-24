import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { printPdf } from '../../../../../lib/print-pdf'
import { downloadLink } from '../../../../../record-panels/api'
import { readFromStore } from '../../../../../record-panels/store'
import { printableOf } from './print-drawing'

const opened = vi.hoisted(() => ({ fails: null as Error | null, allows: null as number[] | null }))
vi.mock('@nexus/ui/components/PdfViewer/index', () => ({ openPdf: vi.fn(() => ({ promise: opened.fails ? Promise.reject(opened.fails) : Promise.resolve({ destroy: () => undefined, getPermissions: async () => opened.allows }) })) }))
vi.mock('../../../../../lib/print-pdf', () => ({ printPdf: vi.fn(async () => undefined) }))
vi.mock('../../../../../record-panels/api', () => ({ downloadLink: vi.fn(async (_api: unknown, fileId: string) => ({ download: { url: `/files/${fileId}` } })) }))
vi.mock('../../../../../record-panels/store', () => ({ readFromStore: vi.fn(async (download: { url: string }) => new TextEncoder().encode(download.url)) }))

const api = {} as ApiClient
const pdf = (fileId: string) => ({ fileId, contentType: 'application/pdf' })
const said = (bytes: unknown) => new TextDecoder().decode(bytes as Uint8Array)

describe('the approved drawing goes to the printer', () => {
  beforeEach(() => void vi.clearAllMocks())

  it('a yes to two files is ONE print of both, in their order; nothing prints before the press goes on', async () => {
    const print = await printableOf(api, [pdf('suit'), pdf('jacket')])
    expect(printPdf).not.toHaveBeenCalled()
    await print()
    expect(printPdf).toHaveBeenCalledTimes(1)
    expect((vi.mocked(printPdf).mock.calls[0]![0] as unknown[]).map(said)).toEqual(['/files/suit', '/files/jacket'])
  })

  it('one of them cannot be read: it fails before anybody keeps it as printed', async () => {
    vi.mocked(readFromStore).mockRejectedValueOnce(new Error('gone'))
    await expect(printableOf(api, [pdf('suit'), pdf('jacket')])).rejects.toThrow('gone')
    vi.mocked(downloadLink).mockRejectedValueOnce(new Error('not yours'))
    await expect(printableOf(api, [pdf('suit')])).rejects.toThrow('not yours')
    expect(printPdf).not.toHaveBeenCalled()
  })

  it('a PDF that would print nothing fails before anybody keeps it as printed, says why, and is there to be opened by hand', async () => {
    try {
      opened.fails = Object.assign(new Error('No password given'), { name: 'PasswordException' })
      const shut = await printableOf(api, [{ ...pdf('suit'), name: 'seed-suit.pdf' }]).catch((error: unknown) => error)
      expect(shut).toMatchObject({ why: 'PASSWORD', file: { name: 'seed-suit.pdf' } })
      expect(said((shut as { file: { bytes: Uint8Array } }).file.bytes)).toBe('/files/suit')
      opened.fails = Object.assign(new Error('Invalid PDF structure'), { name: 'InvalidPDFException' })
      await expect(printableOf(api, [pdf('suit')])).rejects.toMatchObject({ why: 'DAMAGED' })
      opened.fails = null
      // Locked against printing: the browser would print nothing and say nothing. Locked against changes only: it prints.
      opened.allows = [0x10]
      await expect(printableOf(api, [pdf('suit'), pdf('jacket')])).rejects.toMatchObject({ why: 'NO_PRINT' })
      opened.allows = [0x04]
      await expect(printableOf(api, [pdf('suit')])).resolves.toBeTypeOf('function')
      expect(printPdf).not.toHaveBeenCalled()
    } finally {
      Object.assign(opened, { fails: null, allows: null })
    }
  })
})
