import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Sidebar from '../../src/components/Sidebar.jsx'

vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'admin', name: 'Administración', role: 'admin' }, logout: () => {} }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ users: [] }) }))
vi.mock('../../src/context/workspace.js', () => ({ usePendingDrafts: () => false }))
vi.mock('../../src/components/ProfileSwitchModal.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/ConfirmModal.jsx', () => ({ default: () => null }))

describe('Navegación móvil', () => {
  it('excluye el menú cerrado de los controles disponibles', () => {
    const html = renderToStaticMarkup(<MemoryRouter><Sidebar open={false} onClose={() => {}} /></MemoryRouter>)
    expect(html.match(/<aside[^>]*>/)[0]).toContain('inert=""')
    expect(html).toContain('id="sc-navigation"')
  })
  it('mantiene accesibles los enlaces cuando se abre', () => {
    const html = renderToStaticMarkup(<MemoryRouter><Sidebar open onClose={() => {}} /></MemoryRouter>)
    expect(html.match(/<aside[^>]*>/)[0]).not.toContain('inert')
    expect(html).toContain('Recepción')
  })
})
