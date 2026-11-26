// ============================================
// Cliente HTTP para la API REST
// ============================================
import { loadSession } from './storage.js'
import { SESSION_EXPIRED_EVENT } from './sessionEvents.js'

// Llama a un endpoint de la API con el token de sesión.
export async function api(path, { method = 'GET', body, responseType = 'json', signal } = {}) {
  const session = loadSession()
  const headers = {}
  const form = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json'
  if (session?.token) headers.Authorization = `Bearer ${session.token}`

  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      signal,
      body: form ? body : body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw Object.assign(new Error('No se pudo conectar con el servidor.'), { status: 0 })
  }

  let data = {}
  if (res.ok && responseType === 'blob') {
    const blob = await res.blob()
    if (session?.token !== loadSession()?.token) throw new Error('La sesión cambió.')
    return blob
  }
  try {
    data = await res.json()
  } catch {
    // Sin cuerpo de respuesta.
  }

  if (!res.ok) {
    if (res.status === 401 && session?.token && session.token === loadSession()?.token && path !== '/auth/login' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    }
    const err = new Error(data.error || `Error ${res.status}`)
    err.status = res.status
    err.code = data.code
    throw err
  }
  return data
}
