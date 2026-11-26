// ============================================
// Sidebar: navegación lateral responsive
// ============================================
import { NavLink } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import {
  Users,
  ClipboardList,
  Settings,
  UserCog,
  Database,
  LogOut,
  X,
  History,
  Wrench,
  PackageCheck,
  BarChart3,
  ChevronDown,
  RefreshCw,
  Check,
  ShieldCheck,
  Shield,
  Trash2,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import { useData } from '../context/DataContext.jsx'
import { api } from '../utils/api.js'
import ProfileSwitchModal from './ProfileSwitchModal.jsx'
import ConfirmModal from './ConfirmModal.jsx'
import { usePendingDrafts } from '../context/workspace.js'
import { BRAND_NAME, BRAND_SUBTITLE } from '../utils/brand.js'
import logoUrl from '../assets/gringologo-modified.png'
import { ROLE_LABEL } from '../utils/helpers.js'

function RoleIcon({ role }) {
  if (role === 'admin') return <ShieldCheck size={12} />
  if (role === 'tecnico') return <Wrench size={12} />
  return <Shield size={12} />
}

export default function Sidebar({ open, onClose, openerRef }) {
  const { currentUser, logout } = useAuth()
  const { users } = useData()
  const role = currentUser?.role
  const isAdmin = role === 'admin'
  const isTech = role === 'tecnico' || isAdmin
  const [profiles, setProfiles] = useState([])
  const [menuOpen, setMenuOpen] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [loadingProfiles, setLoadingProfiles] = useState(false)
  const [switchTarget, setSwitchTarget] = useState(null)
  const [pendingNavigation, setPendingNavigation] = useState(null)
  const menuRef = useRef(null)
  const navigation = useRef(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const [desktop, setDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width:1024px)').matches)
  const profileMenuOpen = useRef(menuOpen)
  profileMenuOpen.current = menuOpen
  const profilesRequest = useRef(0)

  useEffect(() => {
    const media = window.matchMedia('(min-width:1024px)')
    const resize = () => {
      setDesktop(media.matches)
      if (media.matches) closeRef.current()
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    if (!open || desktop) return
    const panel = navigation.current
    const opener = openerRef?.current || document.activeElement
    const background = [...document.querySelectorAll('.sc-main,[data-mobile-header]')].map(node => ({ node, inert: node.inert }))
    background.forEach(({ node }) => { node.inert = true })
    const focusable = () => [...panel.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]')]
      .filter(node => node.getClientRects().length && !node.closest('[inert]'))
    ;(panel.querySelector('nav [aria-current="page"]') || panel.querySelector('nav a') || focusable()[0])?.focus({ preventScroll: true })
    const keyboard = event => {
      // Los diálogos y el selector de perfiles administran su propio foco y Escape.
      if (document.querySelector('[role="dialog"]') || event.key === 'Escape' && profileMenuOpen.current) return
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); closeRef.current()
      } else if (event.key === 'Tab') {
        const nodes = focusable()
        if (!nodes.length) { event.preventDefault(); panel.focus(); return }
        const outside = !panel.contains(document.activeElement)
        if (event.shiftKey && (outside || document.activeElement === nodes[0])) { event.preventDefault(); nodes.at(-1).focus() }
        else if (!event.shiftKey && (outside || document.activeElement === nodes.at(-1))) { event.preventDefault(); nodes[0].focus() }
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('keydown', keyboard)
      background.forEach(({ node, inert }) => { node.inert = inert })
      if (!document.querySelector('[role="dialog"]') && opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true })
    }
  }, [open, desktop, openerRef])

  const loadProfiles = async () => {
    const request = ++profilesRequest.current
    setLoadError('')
    setLoadingProfiles(true)
    try {
      const res = await api('/auth/profiles')
      if (request === profilesRequest.current) setProfiles(res.profiles || [])
    } catch {
      if (request === profilesRequest.current) setLoadError('No se pudieron cargar los perfiles.')
    } finally {
      if (request === profilesRequest.current) setLoadingProfiles(false)
    }
  }

  const openMenu = () => {
    setMenuOpen((v) => !v)
    if (!menuOpen) loadProfiles()
  }

  const visibleProfiles = isAdmin ? users.filter((user) => user.active).sort((a, b) => a.name.localeCompare(b.name)) : profiles

  const pick = (p) => {
    if (p.id === currentUser?.id) return setMenuOpen(false)
    setMenuOpen(false)
    leave(() => setSwitchTarget(p))
  }

  // Cierra el menú con click afuera o Escape.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false)
    }
    const onKey = (e) => e.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const initials = (name) =>
    String(name || '')
      .split(' ')
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('')

  const pendingDrafts = usePendingDrafts()
  const leave = (action) => { if (pendingDrafts) setPendingNavigation(() => action); else action() }
  const groups = [
    { label: 'Trabajo', items: [
      ...(!isTech || isAdmin ? [{ to: '/recepcion', label: 'Recepción', icon: ClipboardList }] : []),
      { to: '/taller', label: 'Taller', icon: Wrench },
      { to: '/terminados', label: 'Terminados', icon: PackageCheck },
    ] },
    { label: 'Consultas', items: [
      { to: '/ordenes', label: 'Órdenes', icon: ClipboardList },
      ...(!isTech || isAdmin ? [{ to: '/clientes', label: 'Clientes', icon: Users }] : []),
      { to: '/actividad', label: 'Actividad', icon: History },
      ...(isAdmin || role === 'recepcion' ? [{ to: '/metricas', label: 'Métricas', icon: BarChart3 }] : []),
    ] },
    { label: 'Administración', items: [
      ...(isAdmin ? [
        { to: '/usuarios', label: 'Usuarios', icon: UserCog },
        { to: '/backups', label: 'Copias de seguridad', icon: Database },
        { to: '/papelera', label: 'Papelera', icon: Trash2 },
      ] : []),
      { to: '/ajustes', label: 'Ajustes', icon: Settings },
    ] },
  ]
  return (
    <>
      {/* Overlay para móvil */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="sc-navigation"
        ref={navigation}
        aria-label="Navegación principal"
        inert={!desktop && !open}
        tabIndex={-1}
        className={`fixed inset-y-0 left-0 z-40 sc-sidebar flex flex-col border-r border-slate-200 bg-white transition-transform dark:border-slate-800 dark:bg-slate-900 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Marca */}
        <div className="flex items-center justify-between gap-2 px-3 py-4">
          <div className="flex min-w-0 items-center gap-2">
            <img src={logoUrl} alt="Logo" className="h-9 w-9 shrink-0 rounded-full object-contain" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white">{BRAND_NAME}</p>
              <p className="text-[11px] font-semibold text-accent-600 dark:text-accent-400">{BRAND_SUBTITLE}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
            aria-label="Cerrar menú"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navegación */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {groups.map((group) => <div key={group.label}><p className="sc-nav-group">{group.label}</p>{group.items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} onClick={onClose} className={({ isActive }) => `sc-nav-link ${isActive ? 'active' : ''}`}><Icon size={18} />{label}</NavLink>)}</div>)}
        </nav>

        <div className="sc-profile-footer border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="sc-profile-row"><div ref={menuRef} className="relative">
            <button className="sc-profile-button" onClick={openMenu} aria-expanded={menuOpen} aria-label="Cambiar de perfil"><span className="ws-avatar">{initials(currentUser?.name)}</span><span><strong>{currentUser?.name}</strong><small>{ROLE_LABEL[role]}</small></span><ChevronDown size={14} /></button>
            {menuOpen && <div className="absolute bottom-full left-0 z-50 mb-2 w-72 max-h-[70dvh] overflow-y-auto max-w-[calc(100vw-24px)] rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900" role="menu" aria-label="Perfiles">
              <p className="px-2 py-1 text-sm">Cambiar de perfil</p>
              {loadingProfiles && visibleProfiles.length === 0 ? <p className="p-2">Cargando perfiles…</p> : loadError ? <div className="p-2"><p>{loadError}</p><button onClick={loadProfiles} className="ws-button"><RefreshCw size={14} />Reintentar</button></div> : visibleProfiles.length === 0 ? <p className="p-2">No hay perfiles disponibles.</p> : visibleProfiles.map((profile) => <button key={profile.id} role="menuitem" disabled={profile.id === currentUser?.id} onClick={() => pick(profile)} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-70"><span className="ws-avatar">{initials(profile.name)}</span><span className="min-w-0 flex-1"><strong className="block truncate text-sm">{profile.name}</strong><span className="flex items-center gap-1 text-sm"><RoleIcon role={profile.role} />{ROLE_LABEL[profile.role]}</span></span>{profile.id === currentUser?.id && <Check size={16} />}</button>)}
            </div>}
          </div><button className="ws-icon-button" onClick={() => leave(logout)} aria-label="Salir" title="Salir"><LogOut size={18} /></button></div>
        </div>
      </aside>

      <ProfileSwitchModal profile={switchTarget} onClose={() => setSwitchTarget(null)} />
      <ConfirmModal open={!!pendingNavigation} onClose={() => setPendingNavigation(null)} onConfirm={pendingNavigation} title="Borradores sin guardar" message="¿Descartar los borradores y salir?" confirmLabel="Descartar y salir" cancelLabel="Volver" danger />
    </>
  )
}
