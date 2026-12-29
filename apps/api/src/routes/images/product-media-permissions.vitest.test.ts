import { describe, expect, it } from 'vitest'
import { permissionForRoute } from '../../lib/auth/permissions-manifest.js'
describe('Product media permissions', () => {
  it('requires product view for media reads and media edit for draft saves and video uploads', () => {
    expect(permissionForRoute('GET', '/api/products/:productId/product-media')).toBe('products.view')
    expect(permissionForRoute('PUT', '/api/products/:productId/product-media')).toBe('products.images.edit')
    expect(permissionForRoute('POST', '/api/products/:id/videos')).toBe('products.images.edit')
  })
  it('Images server: a send is publishing, a look is a view, a photo edit is an image edit', () => {
    const at = '/api/products/:productId/media'
    for (const [method, url, permission] of [
      ['GET', `${at}/places`, 'products.view'], ['GET', `${at}/place`, 'products.view'], ['POST', `${at}/live`, 'products.view'],
      ['GET', `${at}/publish`, 'products.view'], ['POST', `${at}/publish`, 'products.publish'], ['GET', `${at}/publish/:id`, 'products.view'], ['POST', `${at}/publish/:id/stop`, 'products.publish'], ['POST', `${at}/publish/:id/retry`, 'products.publish'],
      ['GET', `${at}/uploads`, 'products.view'], ['POST', `${at}/uploads`, 'products.images.edit'], ['POST', `${at}/uploads/close`, 'products.images.edit'],
      ['GET', `${at}/photos/:id/use`, 'products.view'], ['PATCH', `${at}/photos/:id/alt`, 'products.images.edit'], ['POST', `${at}/photos/replace`, 'products.images.edit'], ['POST', `${at}/photos/remove`, 'products.images.edit'], ['POST', `${at}/photos/restore`, 'products.images.edit'], ['POST', `${at}/photos/bring-in`, 'products.images.edit'],
      ['POST', `${at}/amazon-archive/prepare`, 'products.images.edit'], ['GET', `${at}/amazon-archive/file`, 'products.view'], ['POST', `${at}/ops`, 'products.images.edit'],
      ['GET', '/api/media/plan-move', 'products.view'], ['GET', '/api/media/plan-move/preview', 'products.view'], ['POST', '/api/media/plan-move', 'products.publish'], ['POST', '/api/media/plan-move/:id/undo', 'products.publish'],
      ['POST', '/api/media/photos-many/plan', 'products.view'], ['GET', '/api/media/photos-many', 'products.view'], ['GET', '/api/media/photos-many/:id', 'products.view'], ['POST', '/api/media/photos-many', 'products.publish'], ['POST', '/api/media/photos-many/:id/stop', 'products.publish'], ['POST', '/api/media/photos-many/:id/retry', 'products.publish'],
    ] as const) expect(permissionForRoute(method, url), `${method} ${url}`).toBe(permission)
  })
})
