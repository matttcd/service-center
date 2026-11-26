// ============================================
// Contexto de autenticación
// ============================================
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { clearSession, loadSession, saveLastProfile, saveSession, SESSION_KEY } from '../utils/storage.js'
import { SESSION_EXPIRED_EVENT } from '../utils/sessionEvents.js'
import { api } from '../utils/api.js'
import { deactivatePush } from '../utils/push.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => loadSession()?.user || null)

  // Valida credenciales contra la API y guarda la sesión.
  const login = useCallback(async (profileId, password) => {
    const data = await api('/auth/login', { method: 'POST', body: { profileId, password } })
    const user = { ...data.user, mustChangePassword: !!data.user.mustChangePassword }
    if (loadSession()?.user.id !== user.id) await deactivatePush()
    saveSession({ token: data.token, user })
    saveLastProfile(profileId)
    setCurrentUser(user)
    return user
  }, [])

  // Stop device notifications before another profile can use the browser.
  const logout = useCallback(async () => {
    const token = loadSession()?.token
    await deactivatePush()
    if (loadSession()?.token !== token) return
    clearSession()
    setCurrentUser(null)
  }, [])
  useEffect(() => {
    const onStorage = async (event) => {
      if (event.key !== SESSION_KEY) return
      if (event.oldValue !== event.newValue) await deactivatePush()
      setCurrentUser(loadSession()?.user || null)
    }
    const checkExpiration = () => { if (!loadSession()) logout() }
    // Returning from a phone camera/bfcache must preserve React drafts and files.
    const restorePage = event => {
      if (!event.persisted) return
      const user = loadSession()?.user || null
      setCurrentUser(previous => JSON.stringify(previous) === JSON.stringify(user) ? previous : user)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, logout)
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', checkExpiration)
    window.addEventListener('pageshow', restorePage)
    const timer = setInterval(checkExpiration, 60000)
    return () => {
      clearInterval(timer)
      window.removeEventListener(SESSION_EXPIRED_EVENT, logout)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', checkExpiration)
      window.removeEventListener('pageshow', restorePage)
    }
  }, [logout])

  // Quita la marca de "cambiar contraseña" una vez que el usuario la cambia.
  const clearMustChangePassword = useCallback((token) => {
    const s = loadSession()
    if (!s) return
    const user = { ...s.user, mustChangePassword: false }
    saveSession({ token: token || s.token, user })
    setCurrentUser(user)
  }, [])

  const updateSession = useCallback((profile) => {
    const session = loadSession()
    if (!session || session.user.id !== profile.id) return
    if (profile.role !== session.user.role || profile.active === false) void deactivatePush()
    const user = { ...session.user, ...profile }
    saveSession({ token: session.token, user })
    setCurrentUser(user)
  }, [])

  return (
    <AuthContext.Provider value={{ currentUser, login, logout, clearMustChangePassword, updateSession }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de <AuthProvider>')
  return ctx
}
