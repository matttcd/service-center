import { api } from './api.js'
import { loadSession } from './storage.js'

const DESTINATION_KEY = 'sc-push-destination'
let generation = 0
const localOrderPath = value => typeof value === 'string' && /^\/ordenes\/[a-zA-Z0-9-]+$/.test(value)
function deviceConsent(value) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('El navegador no permite guardar el permiso de avisos.')); return }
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
if (typeof window !== 'undefined' && window.location?.search?.includes('aviso=1') && localOrderPath(window.location.pathname)) {
  try { sessionStorage.setItem(DESTINATION_KEY, window.location.pathname) } catch { /* Private browsing can disable storage. */ }
}
export function consumePushDestination() {
  try {
    const path = sessionStorage.getItem(DESTINATION_KEY)
    sessionStorage.removeItem(DESTINATION_KEY)
    return localOrderPath(path) ? path : null
  } catch { return null }
}

export function pushAvailability() {
  if (typeof window === 'undefined' || !window.isSecureContext) return { supported: false, message: 'Para recibir avisos fuera del sistema, abrí el sitio con HTTPS.' }
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  if (ios && !navigator.standalone && !window.matchMedia?.('(display-mode: standalone)').matches) return { supported: false, message: 'En iPhone o iPad: Compartir → Agregar a la pantalla de inicio. Abrí la aplicación desde ese ícono y activá los avisos.' }
  if (!('serviceWorker' in navigator) || typeof PushManager === 'undefined' || typeof Notification === 'undefined') return { supported: false, message: 'Este navegador no admite avisos fuera del sistema. La campana sigue disponible.' }
  if (Notification.permission === 'denied') return { supported: false, message: 'Las notificaciones están bloqueadas. Habilitalas desde los permisos del sitio en el navegador.' }
  return { supported: true, message: 'Los avisos fuera del sistema necesitan conexión a Internet. Las tareas de la campana funcionan en la red local.' }
}

async function tellWorker(registration, message) {
  const worker = registration?.active
  if (!worker) return
  if (typeof MessageChannel === 'undefined') { worker.postMessage(message); return }
  await new Promise(resolve => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => { channel.port1.close(); resolve() }, 2500)
    channel.port1.onmessage = () => { clearTimeout(timer); channel.port1.close(); resolve() }
    worker.postMessage(message, [channel.port2])
  })
}

export async function activatePush() {
  const attempt = ++generation
  const availability = pushAvailability()
  if (!availability.supported) throw new Error(availability.message)
  // Call before the first await: Safari requires the permission prompt in the user's gesture.
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Las notificaciones están bloqueadas. Habilitalas desde los permisos del sitio.' : 'No se activaron las notificaciones. Podés intentarlo nuevamente.')
  const session = loadSession()
  if (!session) throw new Error('Ingresá nuevamente para activar los avisos.')
  const checkSession = () => { if (attempt !== generation || loadSession()?.token !== session.token) throw new Error('La sesión cambió. Volvé a activar los avisos.') }
  const { publicKey } = await api('/reception/push/key')
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  const registration = await navigator.serviceWorker.ready
  let subscription = await registration.pushManager.getSubscription()
  try {
    if (!subscription) {
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    }
    checkSession()
    await api('/reception/push/subscriptions', { method: 'POST', body: subscription.toJSON() })
    checkSession()
    await tellWorker(registration, { type: 'ENABLE_PUSH', userId: session.user.id })
    checkSession()
    await deviceConsent({ enabled: true, userId: session.user.id })
    checkSession()
    return true
  } catch (error) {
    await deviceConsent({ enabled: false }).catch(() => {})
    await tellWorker(registration, { type: 'DISABLE_PUSH' }).catch(() => {})
    await subscription?.unsubscribe().catch(() => {})
    throw error
  }
}

export async function deactivatePush() {
  generation++
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
  const session = loadSession()
  await deviceConsent({ enabled: false }).catch(() => {})
  try {
    const registration = await navigator.serviceWorker.getRegistration('/')
    for (const notification of await registration?.getNotifications?.() || []) notification.close()
    // Stored worker consent is cleared before any network call or profile change.
    await tellWorker(registration, { type: 'DISABLE_PUSH' }).catch(() => {})
    const subscription = await registration?.pushManager.getSubscription()
    if (!subscription) return
    await subscription.unsubscribe()
    if (session?.token) {
      void fetch('/api/reception/push/subscriptions', { method: 'DELETE', keepalive: true, headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint }) }).catch(() => {})
    }
  } catch { /* Worker consent defaults to disabled; a later activation replaces ownership. */ }
}

export async function hasPushSubscription() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return false
  try {
    const allowed = await deviceConsent()
    if (!allowed?.enabled || allowed.userId !== loadSession()?.user.id) return false
    return !!(await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription())
  } catch { return false }
}
