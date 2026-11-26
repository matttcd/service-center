import { afterEach, expect, it, vi } from 'vitest'
import { photoId } from '../../src/utils/photoId.js'
import { api } from '../../src/utils/api.js'

afterEach(() => vi.unstubAllGlobals())
it('genera identificadores de reintento en HTTP local sin randomUUID', () => {
  const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
  vi.stubGlobal('crypto', { getRandomValues })
  const ids = new Set(Array.from({ length: 100 }, () => photoId()))
  expect(ids.size).toBe(100)
  for (const id of ids) expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
})
it('envía multipart con sesión sin forzar Content-Type JSON y recibe imágenes autenticadas', async () => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ token: 'test.eyJleHAiOjQwMDAwMDAwMDB9.test' }) })
  const requests = []
  vi.stubGlobal('fetch', async (url, options) => { requests.push({ url, options }); return new Response(url.endsWith('/image') ? new Blob(['foto']) : JSON.stringify({ ok: true })) })
  const body = new FormData(); body.append('description', 'Ingreso')
  await api('/orders/1/photos', { method: 'POST', body })
  expect(requests[0].options.body).toBe(body)
  expect(requests[0].options.headers['Content-Type']).toBeUndefined()
  expect(requests[0].options.headers.Authorization).toContain('Bearer ')
  const blob = await api('/orders/1/photos/1/image', { responseType: 'blob' })
  expect(await blob.text()).toBe('foto')
})
