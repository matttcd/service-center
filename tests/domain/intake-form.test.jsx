import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import OrderForm from '../../src/components/OrderForm.jsx'
import { NotificationContext } from '../../src/context/notifications.js'
import { WorkspaceContext } from '../../src/context/workspace.js'
import { DEVICE_TYPES } from '../../shared/fsm.js'

// Portals and remote providers need a browser; keep the actual form and field components.
const saveFixture = vi.hoisted(() => ({ submit: null, error: null, updated: null, role: 'admin' }))
vi.mock('../../src/components/Modal.jsx', () => ({ default: ({ open, children }) => {
  if (open && children?.type === 'form') saveFixture.submit = children.props.onSubmit
  return open ? <div>{children}</div> : null
} }))
vi.mock('../../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 'admin', role: saveFixture.role } }) }))
vi.mock('../../src/context/DataContext.jsx', () => ({ useData: () => ({ customers: [], catalog: { brands: [], models: [] }, catalogLists: {}, addCustomer: async () => ({ id: 'customer' }), addOrder: async () => { throw saveFixture.error }, updateOrder: async (_id, payload) => { saveFixture.updated = payload; return { order: payload } } }) }))

const render = (values = {}, show = () => {}) => renderToStaticMarkup(<NotificationContext.Provider value={{ show, dismiss() {} }}><WorkspaceContext.Provider value={{ state: { 'draft:new-order': { values } }, write() {} }}><OrderForm open onClose={() => {}} onCreated={() => {}} /></WorkspaceContext.Provider></NotificationContext.Provider>)

describe('Accesibilidad del ingreso real', () => {
  it('recepción puede ver y editar el importe de un equipo ingresado a revisión con diagnóstico cargado', async () => {
    const customer = { id: 'customer', fullName: 'Ana Pérez', dni: '12345678', address: 'Calle 123', phone: '', phone2: '', phone3: '' }
    const order = { id: 'review-budget', status: 'presupuesto', customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'Galaxy A04e', conditions: 'Apagado', accessories: 'Sin Accesorios', noPin: true, pin: '', pattern: [], noContact: true, diagnosisType: 'revision', fix: 'Módulo, Limpieza', price: 45000, advance: 0, issue: 'Entra apagado', isSimpleService: false, isExternal: false }
    saveFixture.updated = null
    saveFixture.role = 'recepcion'
    try {
      const html = renderToStaticMarkup(<NotificationContext.Provider value={{ show() {}, dismiss() {} }}><WorkspaceContext.Provider value={{ state: { 'draft:edit-order:review-budget': { values: { price: '70000' } } }, write() {} }}><OrderForm open order={order} customer={customer} onClose={() => {}} onUpdated={() => {}} /></WorkspaceContext.Provider></NotificationContext.Provider>)
      expect(html).toContain('Presupuesto ($) *')
      expect(html).toMatch(/data-intake-field="price"[^>]*value="70\.000"/)
      await saveFixture.submit({ preventDefault() {} })
      expect(saveFixture.updated).toEqual({ price: 70000, expected: { price: 45000, status: 'presupuesto' } })
    } finally { saveFixture.role = 'admin' }
  })
  it('permite editar notas de una orden pendiente de presupuestar sin exigir un importe nuevo', async () => {
    const customer = { id: 'customer', fullName: 'Ana Pérez', dni: '12345678', address: 'Calle 123', phone: '111234', phone2: '', phone3: '' }
    const order = { id: 'pending', status: 'presupuesto', customerId: customer.id, deviceType: 'Celular', brand: 'Xiaomi', model: 'Redmi 13c', conditions: 'Sin observaciones', accessories: 'Sin accesorios', noPin: true, pin: '', pattern: [], noContact: false, diagnosisType: 'visible', fix: 'Placa', price: 0, advance: 5000, issue: 'Revisar carga', isSimpleService: false, isExternal: false }
    saveFixture.updated = null
    renderToStaticMarkup(<NotificationContext.Provider value={{ show() {}, dismiss() {} }}><WorkspaceContext.Provider value={{ state: { 'draft:edit-order:pending': { values: { issue: 'Revisar placa' } } }, write() {} }}><OrderForm open order={order} customer={customer} onClose={() => {}} onUpdated={() => {}} /></WorkspaceContext.Provider></NotificationContext.Provider>)
    vi.stubGlobal('requestAnimationFrame', () => {})
    try { await saveFixture.submit({ preventDefault() {} }) } finally { vi.unstubAllGlobals() }
    expect(saveFixture.updated).toMatchObject({ issue: 'Revisar placa' })
    expect(saveFixture.updated).not.toHaveProperty('price')
  })
  it('al corregir reparación a revisión envía el trabajo vacío y conserva el importe', async () => {
    const customer = { id: 'customer', fullName: 'Ana Pérez', dni: '12345678', address: 'Calle 123', phone: '111234', phone2: '', phone3: '' }
    const order = { id: 'order', status: 'recibido', customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'A15', conditions: 'Sin observaciones', accessories: 'Sin accesorios', noPin: true, pin: '', pattern: [], noContact: false, diagnosisType: 'visible', fix: 'Módulo', price: 45000, advance: 0, issue: 'Revisar carga', isSimpleService: false, isExternal: false }
    saveFixture.updated = null
    renderToStaticMarkup(<NotificationContext.Provider value={{ show() {}, dismiss() {} }}><WorkspaceContext.Provider value={{ state: { 'draft:edit-order:order': { values: { diagnosisType: 'revision' } } }, write() {} }}><OrderForm open order={order} customer={customer} onClose={() => {}} onUpdated={() => {}} /></WorkspaceContext.Provider></NotificationContext.Provider>)
    await saveFixture.submit({ preventDefault() {} })
    expect(saveFixture.updated).toMatchObject({ diagnosisType: 'revision', fix: '', price: 45000, expected: { diagnosisType: 'visible', fix: 'Módulo', price: 45000 } })
  })
  it.each([
    [Object.assign(new Error('La orden cambió en otra sesión. Revisá los datos actuales.'), { status: 409 }), 'La orden cambió en otra sesión. Revisá los datos actuales.'],
    [new Error('Ya existe un cliente con ese DNI.'), 'Ya existe un cliente con ese DNI.'],
    [new Error('   '), 'No se pudo guardar. Tus datos se conservaron. Intentá nuevamente.'],
    [Object.assign(new Error(), { message: null }), 'No se pudo guardar. Tus datos se conservaron. Intentá nuevamente.'],
    [new TypeError('Cannot read properties of undefined'), 'No se pudo guardar. Tus datos se conservaron. Intentá nuevamente.'],
  ])('conserva mensajes recuperables del guardado y usa una alternativa para errores inutilizables (%s)', async (error, message) => {
    saveFixture.error = error
    const notifications = []
    render({ newCustomer: { fullName: 'Ana Pérez', dni: '12345678', address: 'Calle 123', phone: '111234' }, deviceType: 'Celular', brand: 'Samsung', model: 'A15', conditions: ['Sin observaciones'], accessories: ['Sin accesorios'], noPin: true, diagnosisType: 'revision', issue: 'Revisar carga' }, (notice) => notifications.push(notice))
    vi.stubGlobal('requestAnimationFrame', () => {})
    try {
      await saveFixture.submit({ preventDefault() {} })
      expect(notifications.at(-1)).toMatchObject({ type: 'error', message })
    } finally { vi.unstubAllGlobals() }
  })
  it('asocia las etiquetas visibles con notas, contraseña, importes y campos de Otro', () => {
    const html = render({ deviceType: 'Otro' })
    for (const field of ['issue', 'pin', 'price', 'advance', 'customDeviceType', 'brand', 'model']) {
      const id = html.match(new RegExp(`(?:input|textarea)[^>]*id="([^"]+-${field})"`))?.[1]
      expect(id, `campo ${field} identificado`).toBeTruthy()
      expect(html).toContain(`for="${id}"`)
    }
  })
  it('muestra nombres en los siete tipos de equipo y comunica la selección', () => {
    const html = render({ deviceType: 'Celular' })
    for (const type of DEVICE_TYPES) expect(html).toContain(`<span>${type}</span>`)
    expect(html).toMatch(/title="Celular"[^>]*aria-pressed="true"/)
    expect(html).toMatch(/title="Tablet"[^>]*aria-pressed="false"/)
    for (const field of ['deviceType', 'brand', 'model', 'conditions', 'accessories', 'fix']) {
      expect(html).toMatch(new RegExp(`aria-labelledby="[^"]+-${field}-label"`))
    }
  })
  it('etiqueta cada campo de texto y cada casilla con una etiqueta asociada', () => {
    const html = render({ deviceType: 'Otro', isLegacy: true })
    let labelDepth = 0
    for (const tag of html.match(/<\/?label\b[^>]*>|<(?:input|textarea|select)\b[^>]*>/g)) {
      if (tag.startsWith('</label')) labelDepth--
      else if (tag.startsWith('<label')) labelDepth++
      else {
        const id = tag.match(/\bid="([^"]+)"/)?.[1]
        expect(labelDepth > 0 || !!id && html.includes(`for="${id}"`), tag).toBe(true)
      }
    }
  })
})
