import fs from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function worker() {
  const listeners = new Map()
  let stored = null
  const db = {
    close() {},
    transaction() {
      const transaction = { objectStore: () => ({
        get: () => operation(() => stored),
        put: value => operation(() => { stored = value }),
      }) }
      function operation(read) {
        const request = {}
        queueMicrotask(() => { request.result = read(); request.onsuccess?.(); transaction.oncomplete?.() })
        return request
      }
      return transaction
    },
  }
  const self = {
    addEventListener: (name, listener) => listeners.set(name, listener),
    skipWaiting: vi.fn(), location: { origin: 'https://local.example' },
    registration: { showNotification: vi.fn(), getNotifications: vi.fn().mockResolvedValue([]) },
    clients: { claim: vi.fn(), matchAll: vi.fn().mockResolvedValue([]), openWindow: vi.fn() },
  }
  const indexedDB = { open: () => { const request = { result: db }; queueMicrotask(() => request.onsuccess?.()); return request } }
  vm.runInNewContext(fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), { self, indexedDB, URL })
  async function dispatch(name, fields) {
    let finished
    listeners.get(name)({ ...fields, waitUntil: promise => { finished = promise } })
    await finished
  }
  const enable = userId => dispatch('message', { data: { type: 'ENABLE_PUSH', userId }, ports: [] })
  const push = payload => dispatch('push', { data: { json: () => payload } })
  return { self, listeners, dispatch, enable, push }
}
describe('Privacidad y navegación del trabajador de avisos', () => {
  const payload = { recipientId: 'recepcion', taskId: 'task', orderId: 'order-1', title: 'OS100 · Avisar', body: 'Marca Modelo' }
  it('ignora avisos sin autorización local y de un perfil anterior', async () => {
    const state = worker()
    await state.push(payload)
    await state.enable('otro-perfil')
    await state.push(payload)
    expect(state.self.registration.showNotification).not.toHaveBeenCalled()
  })
  it('muestra solamente el aviso del perfil que optó y lo suprime tras cerrar sesión', async () => {
    const state = worker()
    await state.enable('recepcion')
    await state.push(payload)
    expect(state.self.registration.showNotification).toHaveBeenCalledOnce()
    expect(state.self.registration.showNotification.mock.calls[0][1]).toMatchObject({ tag: 'reception-task', data: { orderId: 'order-1', recipientId: 'recepcion' } })
    await state.dispatch('message', { data: { type: 'DISABLE_PUSH' }, ports: [] })
    await state.push(payload)
    expect(state.self.registration.showNotification).toHaveBeenCalledOnce()
  })
  it('abre exclusivamente una orden local al pulsar un aviso válido', async () => {
    const state = worker()
    await state.enable('recepcion')
    const click = data => state.dispatch('notificationclick', { notification: { close() {}, data } })
    await click({ recipientId: 'recepcion', orderId: 'https://outside.example' })
    expect(state.self.clients.openWindow).not.toHaveBeenCalled()
    await click({ recipientId: 'recepcion', orderId: 'order-1' })
    expect(state.self.clients.openWindow).toHaveBeenCalledWith('https://local.example/ordenes/order-1?aviso=1')
  })
  it('no instala manejadores para guardar páginas o API autenticadas sin conexión', () => {
    expect(worker().listeners.has('fetch')).toBe(false)
  })
})
