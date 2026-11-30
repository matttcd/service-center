import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import OrderDetail from '../../src/pages/OrderDetail.jsx'

const state = vi.hoisted(() => ({ role: 'tecnico', order: null }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'tech', role: state.role } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ orders: [state.order], customers: [], technicians: [], config: {}, catalogLists: { fixes: [], externalTechnicians: [] } }) }))
vi.mock('../../src/context/workspace.js', () => ({ useOrderDraft: () => [{}, () => {}] }))
vi.mock('../../src/context/notifications.js', () => ({ useNotify: () => () => {} }))
vi.mock('../../src/components/PrintOrderPanel.jsx', () => ({ default: () => null }))
vi.mock('../../src/components/OrderActionsMenu.jsx', () => ({ default: ({ children }) => <div aria-haspopup="menu">{children}</div> }))

const render = (role, status, fields = {}) => {
  state.role = role
  state.order = { id: 'order', customerId: 'customer', orderNumber: 'OS1001', brand: 'Samsung', model: 'A15', status, assignedTo: 'tech', acceptedAt: '2026-10-30T12:00:00Z', fix: 'Cambiar módulo', ...fields }
  return renderToStaticMarkup(<MemoryRouter><OrderDetail orderId="order" /></MemoryRouter>)
}

describe('Acciones de la ficha por perfil', () => {
  it.each(['admin', 'recepcion'])('%s puede devolver un presupuesto al mismo técnico para revisión', role => {
    expect(render(role, 'presupuesto', { notified: false }).includes('Devolver al taller')).toBe(true)
    expect(render(role, 'presupuesto', { notified: true }).includes('Devolver al taller')).toBe(true)
    expect(render('tecnico', 'presupuesto').includes('Devolver al taller')).toBe(false)
  })
  it.each(['admin', 'recepcion'])('%s distingue asignación y reasignación sin duplicar edición de presupuesto', role => {
    const assigned = render(role, 'en_reparacion')
    expect(assigned.includes('Reasignar técnico')).toBe(true)
    expect(assigned.includes('Editar presupuesto')).toBe(false)
    expect(render(role, 'recibido', { assignedTo: null }).includes('Asignar técnico')).toBe(true)
  })
  it.each(['admin', 'recepcion'])('%s devuelve al taller un equipo listo que aún no se avisó', role => {
    expect(render(role, 'terminado', { notified: false, assignedTo: null })).toContain('Devolver al taller')
    expect(render(role, 'terminado', { notified: true })).not.toContain('Devolver al taller')
    expect(render('tecnico', 'terminado', { notified: false })).not.toContain('Devolver al taller')
  })
  it.each(['admin', 'recepcion'])('%s resuelve el regreso desde recepción', role => {
    const html = render(role, 'devuelto_externo', { externalReturnAt: '2026-11-26T12:00:00Z', assignedTo: null, diagnosisType: 'revision', fix: '' })
    expect(html).toContain('Elegir siguiente paso')
    expect(html).toContain('ws-edit-work')
    expect(html).not.toContain('Asignar técnico')
    expect(html).not.toContain('Enviar a tercero')
    expect(html).not.toContain('Iniciar revisión')
  })
  it.each(['admin', 'recepcion'])('%s ve acciones de externo sin repetir envío ni asignar un técnico interno', (role) => {
    for (const [status, isExternal] of [['recibido', true], ['en_tercero', false]]) {
      const html = render(role, status, { isExternal })
      expect(html).not.toContain('Enviar a tercero')
      expect(html).not.toMatch(/>Asignar técnico<\/button>/)
      expect(html).toContain('Sacar de servicio externo')
      expect(html).toContain('Editar orden')
    }
    const internal = render(role, 'recibido', { isExternal: false, assignedTo: null })
    expect(internal).toContain('Enviar a tercero')
    expect(internal).toContain('Asignar técnico')
  })
  it.each(['admin', 'recepcion'])('%s puede sacar un ingreso o envío de servicio externo', (role) => {
    expect(render(role, 'recibido', { isExternal: true })).toContain('Sacar de servicio externo')
    expect(render(role, 'en_tercero', { isExternal: false })).toContain('Sacar de servicio externo')
    expect(render(role, 'recibido', { isExternal: false })).not.toContain('Sacar de servicio externo')
    expect(render(role, 'entregado', { isExternal: true })).not.toContain('Sacar de servicio externo')
    expect(render('tecnico', 'recibido', { isExternal: true })).not.toContain('Sacar de servicio externo')
  })
  it.each([
    ['en_revision', {}, 'Necesito repuestos'],
    ['en_reparacion', {}, 'Necesito repuestos'],
    ['terminado', {}, 'Volver a reparación'],
    ['en_revision', { acceptedAt: null }, 'Aceptar trabajo'],
  ])('conserva %s como botones directos, sin menú ni impresión para el técnico', (status, fields, label) => {
    const html = render('tecnico', status, fields)
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('Imprimir')
    expect(html).toContain('ws-technical-actions')
    expect(html).toContain(label)
  })
  it('no muestra operaciones de otro técnico', () => {
    const html = render('tecnico', 'en_reparacion', { assignedTo: 'other' })
    expect(html).not.toContain('ws-technical-actions')
    expect(html).not.toContain('Esperar repuestos')
  })
  it.each(['admin', 'recepcion'])('conserva el menú para %s', role => {
    expect(render(role, 'en_reparacion')).toContain('aria-haspopup="menu"')
  })
  it.each(['admin', 'recepcion'])('%s puede enviar a externo desde los estados válidos del taller', (role) => {
    for (const status of ['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'terminado']) {
      expect(render(role, status).includes('Enviar a tercero'), status).toBe(true)
    }
    expect(render(role, 'presupuesto', { confirmed: false, price: 0 })).toContain('Enviar a externo para presupuestar')
    expect(render(role, 'presupuesto', { confirmed: false, price: 30000 })).toContain('Enviar a externo para presupuestar')
    expect(render(role, 'presupuesto', { confirmed: false, externalTech: 'Elias', externalSentAt: '2026-11-25T10:00:00Z', externalReturnAt: null })).not.toContain('Enviar a externo para presupuestar')
    expect(render(role, 'presupuesto', { confirmed: true })).toContain('Enviar a tercero')
    for (const status of ['entregado', 'en_tercero', 'presupuesto_rechazado']) {
      expect(render(role, status).includes('Enviar a tercero'), status).toBe(false)
    }
  })
  it('la derivación a externo conserva los permisos de recepción y administración', () => {
    expect(render('tecnico', 'en_reparacion')).not.toContain('Enviar a tercero')
  })
})
