import { lazy, Suspense } from 'react'
// ============================================
// App: definición de rutas y guardas de acceso
// ============================================
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext.jsx'
import Layout from './components/Layout.jsx'
import LoadingSpinner from './components/LoadingSpinner.jsx'
import Login from './pages/Login.jsx'
import Taller from './pages/Taller.jsx'
import Reception from './pages/Reception.jsx'
import Terminados from './pages/Terminados.jsx'
import Orders from './pages/Orders.jsx'
import OrderDetail from './pages/OrderDetail.jsx'
import Clients from './pages/Clients.jsx'
import ClientDetail from './pages/ClientDetail.jsx'
import Actividad from './pages/Actividad.jsx'
const Users = lazy(() => import('./pages/Users.jsx'))
const Backups = lazy(() => import('./pages/Backups.jsx'))
const Settings = lazy(() => import('./pages/Settings.jsx'))
const Metrics = lazy(() => import('./pages/Metrics.jsx'))
const Trash = lazy(() => import('./pages/Trash.jsx'))

// Protege rutas: sin sesión se redirige a /login.
function RequireAuth({ children }) {
  const { currentUser } = useAuth()
  if (!currentUser) return <Navigate to="/login" replace />
  return children
}

// Restringe rutas según rol (acepta uno o varios roles).
function RequireRole({ roles, children }) {
  const { currentUser } = useAuth()
  const allowed = Array.isArray(roles) ? roles : [roles]
  if (!allowed.includes(currentUser?.role)) return <Navigate to="/" replace />
  return children
}

// Home: el técnico entra directo a su tablero del Taller.
function Home() {
  const { currentUser } = useAuth()
  if (currentUser?.role === 'tecnico') return <Navigate to="/taller" replace />
  if (currentUser?.role === 'recepcion') return <Navigate to="/recepcion" replace />
  return <Navigate to="/recepcion" replace />
}

function LegacySettings() {
  const { search } = useLocation()
  return <Navigate to={`/ajustes${search || '?tab=general'}`} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route
        path="/"
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="resumen" element={<Navigate to="/" replace />} />
        <Route path="recepcion" element={<RequireRole roles={['recepcion', 'admin']}><Reception /></RequireRole>} />
        <Route path="ajustes" element={<Suspense fallback={<LoadingSpinner label="Cargando ajustes…" />}><Settings /></Suspense>} />
        <Route
          path="taller"
          element={
            <RequireRole roles={['tecnico', 'admin', 'recepcion']}>
              <Taller />
            </RequireRole>
          }
        />
        <Route
          path="terminados"
          element={
            <RequireRole roles={['tecnico', 'admin', 'recepcion']}>
              <Terminados />
            </RequireRole>
          }
        />
        <Route path="ordenes" element={<Orders />} />
        <Route path="ordenes/:id" element={<OrderDetail />} />
        <Route path="clientes" element={<Clients />} />
        <Route path="clientes/:id" element={<ClientDetail />} />
        <Route path="papelera" element={<RequireRole roles={['admin']}><Suspense fallback={<LoadingSpinner label="Cargando papelera…" />}><Trash /></Suspense></RequireRole>} />
        <Route path="actividad" element={<Actividad />} />
        <Route
          path="usuarios"
          element={
            <RequireRole roles={['admin']}>
              <Suspense fallback={<LoadingSpinner label="Cargando usuarios…" />}><Users /></Suspense>
            </RequireRole>
          }
        />
        <Route
          path="backups"
          element={
            <RequireRole roles={['admin']}>
              <Suspense fallback={<LoadingSpinner label="Cargando copias…" />}><Backups /></Suspense>
            </RequireRole>
          }
        />
        <Route
          path="metricas"
          element={
            <RequireRole roles={['admin', 'recepcion']}>
              <Suspense fallback={<LoadingSpinner label="Cargando métricas…" />}><Metrics /></Suspense>
            </RequireRole>
          }
        />
        <Route
          path="configuracion"
          element={
            <RequireRole roles={['admin']}>
              <LegacySettings />
            </RequireRole>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
