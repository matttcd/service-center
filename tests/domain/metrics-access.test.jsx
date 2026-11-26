import { afterEach, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Outlet } from 'react-router-dom'
import App from '../../src/App.jsx'
import Sidebar from '../../src/components/Sidebar.jsx'
import { NotificationContext } from '../../src/context/notifications.js'

const state = vi.hoisted(() => ({ role: 'recepcion' }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'profile', name: 'Perfil', role: state.role } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ users: [], adminMetrics: null, adminMetricsError: '' }) }))
vi.mock('../../src/components/Layout.jsx', () => ({ default: () => <Outlet /> }))

afterEach(() => { state.role = 'recepcion' })
const render = (element, path = '/') => renderToString(<NotificationContext.Provider value={{ show() {}, dismiss() {} }}><MemoryRouter initialEntries={[path]}>{element}</MemoryRouter></NotificationContext.Provider>)

it.each(['admin', 'recepcion'])('%s ve métricas en el menú', role => {
  state.role = role
  const menu = render(<Sidebar />)
  expect(menu).toContain('href="/metricas"')
})

it.each(['admin', 'recepcion'])('%s puede entrar a métricas por URL directa', role => {
  state.role = role
  const page = render(<App />, '/metricas')
  expect(page).toContain('Cargando métricas')
})

it('mantiene las métricas fuera del menú y del acceso directo del técnico', () => {
  state.role = 'tecnico'
  expect(render(<Sidebar />)).not.toContain('href="/metricas"')
  expect(render(<App />, '/metricas')).not.toContain('Cargando métricas')
})
