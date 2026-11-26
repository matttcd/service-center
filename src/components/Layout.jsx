// ============================================
// Layout: estructura general con sidebar y contenido
// ============================================
import { useEffect, useRef, useState } from 'react'
import { useNotify } from '../context/notifications.js'
import { Outlet } from 'react-router-dom'
import { Menu } from 'lucide-react'
import Sidebar from './Sidebar.jsx'
import LoadingSpinner from './LoadingSpinner.jsx'
import ChangePasswordModal from './ChangePasswordModal.jsx'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { BRAND_NAME } from '../utils/brand.js'
import logoUrl from '../assets/gringologo-modified.png'
import { WorkspaceProvider } from '../context/WorkspaceContext.jsx'
import ReceptionNotifications from './ReceptionNotifications.jsx'

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const menuButton = useRef(null)
  const { loading, dataError, refresh } = useData()
  const { currentUser, clearMustChangePassword } = useAuth()
  const notifyError = useNotify('error')
  useEffect(() => {
    notifyError(dataError ? `No se pudieron actualizar los datos: ${dataError}` : null, {
      actionLabel: 'Reintentar', onAction: () => refresh({ immediate: true }),
    })
  }, [dataError, refresh, notifyError])

  return (
    <WorkspaceProvider key={currentUser?.id}><div className="min-h-screen">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} openerRef={menuButton} />
      <ReceptionNotifications />

      {/* Barra superior en móvil */}
      <header data-mobile-header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80 lg:hidden">
        <button
          ref={menuButton}
          onClick={() => setSidebarOpen(true)}
          className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          aria-label="Abrir menú"
          aria-expanded={sidebarOpen}
          aria-controls="sc-navigation"
        >
          <Menu size={20} />
        </button>
        <div className="flex items-center gap-2">
          <img src={logoUrl} alt="Logo" className="h-7 w-7 rounded-full object-contain" />
          <span className="text-sm font-bold text-slate-900 dark:text-white">{BRAND_NAME}</span>
        </div>
      </header>

      {/* Contenido principal */}
      <main className="sc-main">
        <div className="sc-page">
          {loading ? (
            <LoadingSpinner />
          ) : (
            <div className="sc-content animate-fade-in">
              <Outlet />
            </div>
          )}
        </div>
      </main>

      {currentUser?.mustChangePassword && (
        <ChangePasswordModal open onDone={clearMustChangePassword} />
      )}
    </div></WorkspaceProvider>
  )
}
