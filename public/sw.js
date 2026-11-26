// No fetch handler: authenticated pages and API responses are never cached offline.
function consent(value) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sc-notification-consent', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('consent')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('consent', value === undefined ? 'readonly' : 'readwrite')
      const store = transaction.objectStore('consent')
      const operation = value === undefined ? store.get('current') : store.put(value, 'current')
      let result
      operation.onsuccess = () => { result = operation.result }
      transaction.oncomplete = () => { db.close(); resolve(result) }
      transaction.onerror = () => { db.close(); reject(transaction.error) }
    }
  })
}
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('message', event => {
  if (!['ENABLE_PUSH', 'DISABLE_PUSH'].includes(event.data?.type)) return
  event.waitUntil((async () => {
    await consent(event.data.type === 'ENABLE_PUSH' ? { userId: event.data.userId, enabled: true } : { enabled: false })
    if (event.data.type === 'DISABLE_PUSH') for (const notification of await self.registration.getNotifications()) notification.close()
    event.ports[0]?.postMessage({ ok: true })
  })())
})
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    const allowed = await consent().catch(() => null)
    const data = event.data?.json()
    if (!allowed?.enabled || data?.recipientId !== allowed.userId || !/^[a-zA-Z0-9-]+$/.test(data.orderId || '')) return
    await self.registration.showNotification(String(data.title || 'Tarea de recepción').slice(0, 180), { body: String(data.body || '').slice(0, 160), icon: '/favicon.png', tag: `reception-${data.taskId}`, data: { orderId: data.orderId, recipientId: data.recipientId } })
  })())
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const allowed = await consent().catch(() => null)
    const data = event.notification.data
    if (!allowed?.enabled || data?.recipientId !== allowed.userId || !/^[a-zA-Z0-9-]+$/.test(data.orderId || '')) return
    const url = new URL(`/ordenes/${encodeURIComponent(data.orderId)}?aviso=1`, self.location.origin).href
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const client = windows.find(window => new URL(window.url).origin === self.location.origin)
    if (client) { await client.navigate(url); await client.focus() }
    else await self.clients.openWindow(url)
  })())
})
