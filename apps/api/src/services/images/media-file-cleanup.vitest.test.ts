import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ product: vi.fn(), listing: vi.fn(), asset: vi.fn(), bin: vi.fn(), destroy: vi.fn() }))
vi.mock('../../db.js', () => ({ default: { productImage: { count: mocks.product }, listingImage: { count: mocks.listing }, digitalAsset: { count: mocks.asset }, $queryRaw: mocks.bin } }))
vi.mock('../cloudinary.service.js', () => ({ deleteFromCloudinary: mocks.destroy }))
import { cleanUpUnreferencedMedia } from './media-file-cleanup.service.js'
const file = { publicId: 'gallery/video', url: 'https://cdn.example/video.mp4', mediaType: 'VIDEO' }
beforeEach(() => { for (const mock of Object.values(mocks)) { mock.mockReset(); mock.mockResolvedValue(0) } mocks.bin.mockResolvedValue([{ n: 0n }]) })
it('retains copied bytes referenced by another product, listing or media library', async () => {
  for (const reference of [mocks.product, mocks.listing, mocks.asset]) {
    reference.mockResolvedValue(1)
    expect(await cleanUpUnreferencedMedia(file)).toBe(false)
    reference.mockResolvedValue(0)
  }
  expect(mocks.destroy).not.toHaveBeenCalled()
})
it('retains the bytes of a photo that is in the bin: it can come back', async () => {
  mocks.bin.mockResolvedValue([{ n: 1n }])
  expect(await cleanUpUnreferencedMedia(file)).toBe(false)
  expect(mocks.destroy).not.toHaveBeenCalled()
})
it('uses the video resource type only after all reference checks pass', async () => {
  await cleanUpUnreferencedMedia(file)
  expect(mocks.destroy).toHaveBeenCalledWith('gallery/video', 'video')
})
it('keeps the bytes an older crop points at: its address names the original\'s public id', async () => {
  mocks.product.mockImplementation(async ({ where }: any) => where.OR.some((o: any) => o.url?.contains === 'gallery/video') ? 1 : 0)
  expect(await cleanUpUnreferencedMedia(file)).toBe(false)
  expect(mocks.destroy).not.toHaveBeenCalled()
})
