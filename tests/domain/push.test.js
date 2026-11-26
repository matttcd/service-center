import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadSession, saveSession } from '../../src/utils/storage.js'
import { activatePush, deactivatePush, pushAvailability } from '../../src/utils/push.js'
import { api } from '../../src/utils/api.js'

vi.mock('../../src/utils/storage.js', () => ({ loadSession: vi.fn(), saveSession: vi.fn() }))
vi.mock('../../src/utils/api.js', () => ({ api: vi.fn() }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })
describe('Notificaciones del navegador', () => {
  it('explica HTTP y iPhone sin solicitar permiso automáticamente', () => {
    vi.stubGlobal('window', { isSecureContext: false })
    expect(pushAvailability().message).toContain('HTTPS')
    vi.stubGlobal('window', { isSecureContext: true, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('navigator', { userAgent: 'iPhone', standalone: false })
    expect(pushAvailability().message).toContain('pantalla de inicio')
  })
  it('desactiva primero la entrega local aunque falle la revocación en red', async () => {
    vi.stubGlobal('MessageChannel', undefined)
    const unsubscribe = vi.fn().mockResolvedValue(true)
    const postMessage = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: vi.fn().mockResolvedValue({ active: { postMessage }, pushManager: { getSubscription: vi.fn().mockResolvedValue({ endpoint: 'https://example.com', unsubscribe }) } }) } })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('sin conexión')))
    loadSession.mockReturnValue({ token: 'old', user: { id: 'old' } })
    await deactivatePush()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(postMessage).toHaveBeenCalledWith({ type: 'DISABLE_PUSH' })
    expect(saveSession).not.toHaveBeenCalled()
  })
  it('no registra una suscripción si el permiso fue denegado', async () => {
    vi.stubGlobal('window', { isSecureContext: true, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('navigator', { userAgent: 'Chrome', serviceWorker: {} })
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'denied' })
    await expect(activatePush()).rejects.toThrow('bloqueadas')
  })
  it('una activación pendiente no restaura el permiso después de iniciar el cierre de sesión', async () => {
    const deferred = () => {
      let resolve
      const promise = new Promise(done => { resolve = done })
      return { promise, resolve }
    }
    const postStarted = deferred(), finishPost = deferred()
    const deactivationWaiting = deferred(), finishSubscriptionRead = deferred()
    let storedConsent
    const db = {
      close() {},
      transaction() {
        const transaction = { objectStore: () => ({
          get: () => operation(() => storedConsent),
          put: value => operation(() => { storedConsent = value }),
        }) }
        function operation(work) {
          const request = {}
          queueMicrotask(() => { request.result = work(); request.onsuccess?.(); transaction.oncomplete?.() })
          return request
        }
        return transaction
      },
    }
    vi.stubGlobal('indexedDB', { open: () => {
      const request = { result: db }
      queueMicrotask(() => request.onsuccess?.())
      return request
    } })
    vi.stubGlobal('window', { isSecureContext: true, matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    vi.stubGlobal('MessageChannel', undefined)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({}))
    const subscription = { endpoint: 'https://example.com/push', toJSON: () => ({}), unsubscribe: vi.fn().mockResolvedValue(true) }
    const registration = {
      active: { postMessage(message) { storedConsent = message.type === 'ENABLE_PUSH' ? { enabled: true, userId: message.userId } : { enabled: false } } },
      getNotifications: async () => [],
      pushManager: { getSubscription: vi.fn()
        .mockResolvedValueOnce(subscription)
        .mockImplementationOnce(() => { deactivationWaiting.resolve(); return finishSubscriptionRead.promise }) },
    }
    vi.stubGlobal('navigator', { userAgent: 'Chrome', serviceWorker: {
      register: async () => {}, ready: Promise.resolve(registration), getRegistration: async () => registration,
    } })
    // AuthProvider clears the session only after deactivatePush finishes.
    loadSession.mockReturnValue({ token: 'old', user: { id: 'old' } })
    api.mockImplementation(path => path.endsWith('/key') ? Promise.resolve({ publicKey: '' }) : (postStarted.resolve(), finishPost.promise))
    const activation = activatePush().catch(() => {})
    await postStarted.promise
    const deactivation = deactivatePush()
    await deactivationWaiting.promise
    // The logout has already cleared consent and sent DISABLE_PUSH; activation now resumes.
    finishPost.resolve({})
    await activation
    finishSubscriptionRead.resolve(subscription)
    await deactivation
    expect(storedConsent).toEqual({ enabled: false })
  })
})
