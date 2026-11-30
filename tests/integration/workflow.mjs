import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'

const base = process.env.VERIFY_URL || 'http://localhost:8181'
// Este archivo crea y restaura datos: solo admite el entorno descartable.
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
let token
async function request(path, { method = 'GET', body, as = token, status = 200 } = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json()
  assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`)
  return data
}
const post = (path, body, options = {}) => request(path, { method: 'POST', body, ...options })
const put = (path, body, options = {}) => request(path, { method: 'PUT', body, ...options })

test('flujo completo y recuperación en PostgreSQL real', async (t) => {
  const health = await request('/health', { as: null })
  assert.equal(health.verification, 'service-center-isolated-tests', 'Se requiere un servidor marcado como entorno de verificación aislado.')
  await request('/bootstrap', { as: null, status: 401 })
  const adminProfile = (await request('/auth/profiles')).profiles.find(profile => profile.role === 'admin')
  const login = await post('/auth/login', { profileId: adminProfile.id, password: 'admin123' })
  token = login.token
  assert.equal(login.user.mustChangePassword, true)
  assert.equal('password' in login.user, false)
  await request('/bootstrap', { status: 403 })
  const oldToken = token
  token = (await post('/auth/change-password', { currentPassword: 'admin123', newPassword: 'Verification-admin-2026' })).token
  await request('/bootstrap', { as: oldToken, status: 401 })
  await t.test('alta de varios usuarios sin email y permisos', async () => {
    const technician = await post('/users', { name: 'Técnico Pruebas', password: 'Verification-tech-2026', role: 'tecnico' })
    const reception = await post('/users', { name: 'Recepción Pruebas', password: 'Verification-counter-2026', role: 'recepcion' })
    t.reception = reception.id
    t.technician = technician.id
    t.techToken = (await post('/auth/login', { profileId: technician.id, password: 'Verification-tech-2026' })).token
    t.counterToken = (await post('/auth/login', { profileId: reception.id, password: 'Verification-counter-2026' })).token
    await request('/backups', { as: t.techToken, status: 403 })
    for (const endpoint of ['/printers', '/orders/missing/pdf', '/orders/missing/label-pdf', '/orders/missing/pickup-pdf']) await request(endpoint, { as: t.techToken, status: 403 })
    for (const endpoint of ['/orders/missing/print', '/orders/missing/label']) await post(endpoint, {}, { as: t.techToken, status: 403 })
    assert.equal('password' in technician.user, false)
    assert.equal(technician.user.id, technician.id)
    await post('/users', { name: 'Intruso', password: 'Verification-123', role: 'admin' }, { as: t.counterToken, status: 403 })
  })
  const customer = await post('/customers', { fullName: 'Cliente Verificación', dni: '30123456', phone: '3704000000', address: 'Calle Pruebas 123' })
  const create = async (fields = {}) => (await post('/orders', {
    customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'Galaxy A15',
    issue: 'No enciende', conditions: 'Apagado', accessories: 'Sin accesorios', noPin: true, diagnosisType: 'visible', fix: fields.diagnosisType === 'revision' ? '' : 'Limpieza', price: fields.diagnosisType === 'revision' ? 0 : 1500, ...fields,
  })).order
  const state = async (order, status, extras = {}, options = {}) => (await post(`/orders/${order.id}/status`, { status, ...extras }, options)).order
  let visible
  await t.test('equipo anterior: datos mínimos, aviso, retiro, saldo y métricas sin ingresos ficticios', async () => {
    const client = await post('/customers', { fullName: 'Cliente Anterior', phone: '1100000099' })
    const before = await request('/metrics')
    const payload = { requestId: 'verification-legacy-0001', customerId: client.id, isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 12500, previousReceivedOn: '2020-02-29', previousOrderNumber: 'Papel 199' }
    const results = await Promise.all([post('/orders', payload, { as: t.counterToken }), post('/orders', payload, { as: t.counterToken })])
    let old = results[0].order
    assert.equal(old.id, results[1].order.id)
    assert.equal(old.status, 'terminado')
    assert.equal(old.isLegacy, true)
    assert.equal(old.advance, 0)
    assert.equal(old.previousReceivedOn, '2020-02-29')
    assert.ok(old.orderNumber.startsWith('OS'))
    assert.ok(old.createdAt > '2026-01-01')
    assert.equal(old.notified, false)
    assert.equal(old.repairedBy, null)
    assert.equal(old.assignedTo, null)
    assert.ok(old.history.some(entry => entry.by === t.reception && entry.note.includes('Equipo anterior')))
    const loaded = await request('/metrics')
    assert.equal(loaded.income.today, before.income.today)
    assert.deepEqual(loaded.devicesByPeriod, before.devicesByPeriod)
    assert.deepEqual(loaded.avgRepairDaysByTech, before.avgRepairDaysByTech)
    await post('/orders', { ...payload, previousOrderNumber: 'Otro papel' }, { as: t.counterToken, status: 409 })
    await put(`/orders/${old.id}`, { isLegacy: false }, { status: 400 })
    await state(old, 'entregado', { pickup: { pickupBy: 'client' } }, { as: t.counterToken, status: 400 })
    old = (await put(`/orders/${old.id}`, { fix: 'Módulo', previousOrderNumber: 'Papel 199 corregido', expected: { fix: '', previousOrderNumber: 'Papel 199', status: 'terminado' } }, { as: t.counterToken })).order
    assert.equal(old.fix, 'Módulo')
    assert.equal(old.previousOrderNumber, 'Papel 199 corregido')
    await post(`/orders/${old.id}/notified`, { notified: true }, { as: t.counterToken })
    old = await state(old, 'entregado', { pickup: { pickupBy: 'client' } }, { as: t.counterToken })
    assert.equal((await request('/metrics')).income.today, before.income.today + 12500)
    const noContact = (await post('/orders', { customerId: client.id, isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0, noContact: true })).order
    await state(noContact, 'entregado', { pickup: { pickupBy: 'client' } }, { as: t.counterToken })
    assert.equal((await request('/metrics')).income.today, before.income.today + 12500)
  })
  await t.test('edición completa conserva la orden, registra cambios y revierte conflictos de cliente', async () => {
    const client = await post('/customers', { fullName: 'Cliente Edición', dni: '30123462', address: 'Calle 123', phone: '1100000001' })
    const original = await create({ customerId: client.id, diagnosisType: 'revision', advance: 100 })
    const edited = (await put(`/orders/${original.id}`, {
      diagnosisType: 'visible', fix: 'Módulo', price: 45000, advance: 500,
      accessories: 'Cargador', customer: { phone: '1100000002' },
      expectedCustomer: { phone: '1100000001' },
      expected: { status: 'recibido', diagnosisType: 'revision', fix: '', price: 0, advance: 100 },
    }, { as: t.counterToken })).order
    assert.equal(edited.id, original.id)
    assert.equal(edited.orderNumber, original.orderNumber)
    assert.equal(edited.fix, 'Módulo')
    assert.equal(edited.customer.phone, '1100000002')
    assert.ok(edited.history.some(entry => entry.by === t.reception && entry.at && entry.note?.includes('Teléfono: 1100000001 → 1100000002')))
    await put(`/orders/${original.id}`, { model: 'Conflicto', customer: { phone: '1100000003' }, expectedCustomer: { phone: '1100000001' } }, { as: t.counterToken, status: 409 })
    const unchanged = (await request(`/orders/${original.id}`)).order
    assert.equal(unchanged.model, original.model)
    assert.equal(unchanged.customer.phone, '1100000002')
    const reassigned = (await put(`/orders/${original.id}`, { customerId: null, customer: { fullName: 'Nuevo Cliente Edición', dni: '30123463', address: 'Calle 456', phone: '1100000004' }, expected: { customerId: client.id } }, { as: t.counterToken })).order
    assert.notEqual(reassigned.customerId, client.id)
    assert.equal(reassigned.id, original.id)
    assert.equal(reassigned.customer.dni, '30123463')
  })
  await t.test('ingreso obligatorio, DNI reutilizado y modelos separados por dispositivo', async () => {
    const fields = { customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'Galaxy A15', issue: 'No carga', conditions: 'Apagado', accessories: 'Sin accesorios', noPin: true, diagnosisType: 'revision' }
    for (const key of ['deviceType', 'brand', 'model', 'issue', 'conditions', 'accessories']) await post('/orders', { ...fields, [key]: '' }, { status: 400 })
    await post('/orders', { ...fields, noPin: false }, { status: 400 })
    await post('/orders', { ...fields, noContact: 'true' }, { status: 400 })
    const incomplete = await post('/customers', { fullName: 'Cliente incompleto', dni: '30123459' })
    await post('/orders', { ...fields, customerId: incomplete.id }, { status: 400 })
    const attempts = await Promise.all(Array.from({ length: 3 }, () => post('/customers', { fullName: 'Cliente sin teléfono', dni: '30.123.460', address: 'Calle 123', phone2: '1155552222', phone3: '1155553333', reuseExisting: true })))
    assert.equal(new Set(attempts.map(result => result.id)).size, 1)
    assert.equal(attempts.filter(result => result.reused).length, 2)
    const reused = await post('/customers', { fullName: 'Otro nombre', dni: '30.123.460', reuseExisting: true })
    assert.equal(reused.customer.fullName, 'Cliente Sin Teléfono')
    assert.equal(reused.customer.phone2, '1155552222')
    assert.equal(reused.customer.phone3, '1155553333')
    await post('/customers', { fullName: 'Duplicado', dni: '30123460' }, { status: 400 })
    const withoutPhone = await post('/customers', { fullName: 'Sin contacto', dni: '30123461', address: 'Calle 123' })
    await post('/orders', { ...fields, customerId: withoutPhone.id }, { status: 400 })
    const inPerson = await create({ customerId: withoutPhone.id, diagnosisType: 'revision', noContact: true })
    assert.equal(inPerson.noContact, true)
    for (const type of ['Celular', 'Tablet', 'Smart TV']) {
      const catalog = await request(`/catalog?deviceType=${encodeURIComponent(type)}`)
      assert.ok(catalog.models.length)
      assert.ok(catalog.models.every(model => model.deviceType === type))
    }
  })
  await t.test('sin comunicación: respuesta presencial y retiro, sin omitir el retiro anticipado', async () => {
    for (const reject of [false, true]) {
      let order = await create({ diagnosisType: 'revision', noContact: true })
      await state(order, 'entregado', { pickup: { pickupBy: 'client' } }, { status: 400 })
      order = await state(order, 'en_revision', { assignedTo: t.technician }, { as: t.techToken })
      await put(`/orders/${order.id}`, { fix: 'Cambio de batería' }, { as: t.techToken })
      order = await state(order, 'presupuesto', {}, { as: t.techToken })
      await post(`/orders/${order.id}/confirm`, { confirmed: true }, { status: 400 })
      await put(`/orders/${order.id}`, { price: 30000 }, { as: t.counterToken })
      if (reject) order = await state(order, 'presupuesto_rechazado', { rejectedCharge: 0 }, { as: t.counterToken })
      else {
        order = (await post(`/orders/${order.id}/confirm`, { confirmed: true }, { as: t.counterToken })).order
        assert.ok(order.history.some(entry => entry.note === 'Confirmado por el cliente en el local'))
        order = await state(order, 'en_reparacion', {}, { as: t.techToken })
        order = await state(order, 'terminado', {}, { as: t.techToken })
      }
      assert.equal(order.notified, false)
      order = await state(order, 'entregado', { pickup: { pickupBy: 'client' } }, { as: t.counterToken })
      assert.equal(order.noContact, true)
      assert.equal(order.notified, false)
      t.noContactOrder = order
    }
  })
  await t.test('reintentos concurrentes crean una sola orden', async () => {
    const fields = { requestId: 'verification-retry-0001', price: 1500 }
    const before = (await request('/orders')).total
    const results = await Promise.all([create(fields), create(fields), create(fields)])
    assert.equal(new Set(results.map((order) => order.id)).size, 1)
    assert.equal((await request('/orders')).total, before + 1)
    await post('/orders', { customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'Galaxy A15', issue: 'No enciende', conditions: 'Apagado', accessories: 'Sin accesorios', noPin: true, diagnosisType: 'visible', fix: 'Limpieza', ...fields, price: 2000 }, { status: 409 })
  })
  await t.test('recepción, reparación, entrega y garantía', async () => {
    visible = await create({ diagnosisType: 'visible', fix: 'Cambio de batería', price: 30000, advance: 5000 })
    await put(`/orders/${visible.id}`, { pin: '4321', pattern: [0, 1, 2], expected: { pin: '', pattern: [] } }, { as: t.counterToken })
    await state(visible, 'en_reparacion', {}, { status: 400 })
    visible = await state(visible, 'en_reparacion', { assignedTo: t.technician })
    visible = (await put(`/orders/${visible.id}`, { fix: 'Cambio de batería, Limpieza', note: 'Revisado' }, { as: t.techToken })).order
    assert.equal(visible.status, 'presupuesto')
    assert.equal(visible.price, 0, 'El trabajo nuevo no hereda los $30000 de la batería.')
    assert.equal(visible.advance, 5000)
    assert.ok(visible.history.some(entry => entry.note === 'Presupuesto: $30000 → $0' && entry.by === t.technician))
    await post(`/orders/${visible.id}/notified`, { notified: true }, { as: t.counterToken, status: 400 })
    await post(`/orders/${visible.id}/confirm`, { confirmed: true }, { as: t.counterToken, status: 400 })
    visible = (await put(`/orders/${visible.id}`, { price: 30000 }, { as: t.counterToken })).order
    await post(`/orders/${visible.id}/notified`, { notified: true }, { as: t.counterToken })
    await post(`/orders/${visible.id}/confirm`, { confirmed: true }, { as: t.counterToken })
    visible = await state(visible, 'en_reparacion', {}, { as: t.techToken })
    visible = await state(visible, 'falta_repuestos', {}, { as: t.techToken })
    visible = (await put(`/orders/${visible.id}`, { addSparePart: { name: 'Batería', quantity: 1 } }, { as: t.techToken })).order
    await state(visible, 'en_reparacion', {}, { as: t.techToken, status: 400 })
    const battery = visible.sparePartsLog.find(part => part.name === 'Batería' && !part.archived)
    await post(`/orders/${visible.id}/parts/${battery.id}/movements`, { id: randomUUID(), kind: 'entrega', quantity: 1, recipientId: t.technician }, { as: t.counterToken })
    visible = await state(visible, 'en_reparacion', {}, { as: t.techToken })
    visible = await state(visible, 'terminado', {}, { as: t.techToken })
    visible = await state(visible, 'recibido', {}, { as: t.counterToken })
    assert.equal(visible.assignedTo, null)
    assert.equal(visible.acceptedAt, null)
    assert.equal(visible.notified, false)
    assert.equal(visible.warrantyReturn, false)
    assert.equal(visible.price, 30000)
    assert.equal(visible.advance, 5000)
    assert.ok(visible.history.some(entry => entry.note === 'Devuelto al taller sin técnico asignado'))
    visible = await state(visible, 'en_reparacion', { assignedTo: t.technician }, { as: t.techToken })
    visible = await state(visible, 'terminado', {}, { as: t.techToken })
    await state(visible, 'entregado', {}, { status: 400 })
    await post(`/orders/${visible.id}/notified`, { notified: true }, { as: t.counterToken })
    visible = await state(visible, 'entregado', { pickup: { pickupBy: 'third', pickupName: 'Persona Autorizada', pickupDni: '32123456' } }, { as: t.counterToken })
    assert.equal(visible.pickupName, 'Persona Autorizada')
    assert.ok(visible.deliveredAt)
    const firstDelivery = visible.deliveredAt
    visible = await state(visible, 'recibido', {}, { as: t.counterToken })
    assert.equal(visible.deliveredAt, null)
    assert.equal(visible.pickupBy, '')
    assert.equal(visible.notified, false)
    assert.equal(visible.warrantyReturn, true)
    visible = await state(visible, 'en_reparacion', {}, { as: t.techToken })
    visible = await state(visible, 'terminado', {}, { as: t.techToken })
    visible = await state(visible, 'entregado', { retiro: true, pickup: { pickupBy: 'client' } })
    assert.notEqual(visible.deliveredAt, firstDelivery)
    assert.equal(JSON.stringify(visible).includes('"password"'), false)
  })
  await t.test('revisión, presupuesto y aprobación', async () => {
    let order = await create({ diagnosisType: 'revision' })
    order = await state(order, 'en_revision', { assignedTo: t.technician })
    await put(`/orders/${order.id}`, { fix: 'Pin de carga' }, { as: t.techToken })
    order = await state(order, 'presupuesto', {}, { as: t.techToken })
    await state(order, 'en_reparacion', {}, { status: 400 })
    await put(`/orders/${order.id}`, { price: 20000 }, { as: t.counterToken })
    await post(`/orders/${order.id}/notified`, { notified: true })
    await post(`/orders/${order.id}/confirm`, { confirmed: true })
    await put(`/orders/${order.id}`, { price: 25000 })
    assert.equal((await request(`/orders/${order.id}`)).order.confirmed, false)
    await post(`/orders/${order.id}/notified`, { notified: true })
    await post(`/orders/${order.id}/confirm`, { confirmed: true })
    order = await state(order, 'en_reparacion', {}, { as: t.techToken })
    assert.equal(order.status, 'en_reparacion')
  })
  await t.test('recepción devuelve el presupuesto al mismo técnico para revisar y requiere nueva aprobación', async () => {
    let order = await create({ diagnosisType: 'revision', advance: 5000 })
    order = await state(order, 'en_revision', { assignedTo: t.technician }, { as: t.techToken })
    const accepted = order.acceptedAt
    await put(`/orders/${order.id}`, { fix: 'Módulo' }, { as: t.techToken })
    order = await state(order, 'presupuesto', {}, { as: t.techToken })
    await put(`/orders/${order.id}`, { price: 45000 }, { as: t.counterToken })
    await post(`/orders/${order.id}/notified`, { notified: true }, { as: t.counterToken })
    await post(`/orders/${order.id}/confirm`, { confirmed: true }, { as: t.counterToken })
    await state(order, 'en_revision', {}, { as: t.techToken, status: 403 })
    order = await state(order, 'en_revision', {}, { as: t.counterToken })
    assert.equal(order.assignedTo, t.technician)
    assert.equal(order.acceptedAt, accepted)
    assert.equal(order.repairedBy, t.technician)
    assert.equal(order.price, 45000)
    assert.equal(order.advance, 5000)
    assert.equal(order.fix, 'Módulo')
    assert.equal(order.notified, false)
    assert.equal(order.confirmed, false)
    await state(order, 'en_reparacion', {}, { as: t.techToken, status: 400 })
    order = await state(order, 'presupuesto', {}, { as: t.techToken })
    await state(order, 'en_reparacion', {}, { as: t.techToken, status: 400 })
  })
  await t.test('aceptación, reasignación y toma concurrente', async () => {
    let order = await create({ diagnosisType: 'revision' })
    order = (await post(`/orders/${order.id}/assign`, { userId: t.technician })).order
    assert.equal(order.acceptedAt, null)
    order = await state(order, 'en_revision', {}, { as: t.techToken })
    const accepted = order.acceptedAt
    assert.ok(accepted)
    await put(`/orders/${order.id}`, { fix: 'Carga' }, { as: t.techToken })
    order = await state(order, 'presupuesto', {}, { as: t.techToken })
    assert.equal(order.acceptedAt, accepted)
    await post(`/orders/${order.id}/assign`, { userId: null })
    assert.equal((await request(`/orders/${order.id}`)).order.acceptedAt, null)
    const other = await post('/users', { name: 'Segundo Técnico', role: 'tecnico', password: 'Verification-other-2026' })
    const otherToken = (await post('/auth/login', { profileId: other.id, password: 'Verification-other-2026' })).token
    const available = await create({ diagnosisType: 'revision' })
    const attempts = await Promise.all([[t.technician, t.techToken], [other.id, otherToken]].map(async ([tech, auth]) => {
      const response = await fetch(`${base}/api/orders/${available.id}/status`, { method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'en_revision', assignedTo: tech }) })
      return response.status
    }))
    assert.equal(attempts.filter((status) => status === 200).length, 1)
    assert.ok(attempts.some((status) => [400, 403, 409].includes(status)))
    assert.ok((await request(`/orders/${available.id}`)).order.acceptedAt)
    const reassigned = (await post(`/orders/${available.id}/assign`, { userId: t.technician })).order
    if (reassigned.assignedTo !== (await request(`/orders/${available.id}`)).order.assignedTo) throw new Error('La reasignación no se conservó.')
    const acceptedAgain = (await post(`/orders/${available.id}/assign`, { userId: t.technician, accept: true }, { as: t.techToken })).order
    assert.ok(acceptedAgain.acceptedAt)
  })
  await t.test('rechazo con importe independiente y retiro posterior', async () => {
    let order = await create({ diagnosisType: 'revision', advance: 5000 })
    order = await state(order, 'en_revision', { assignedTo: t.technician }, { as: t.techToken })
    await put(`/orders/${order.id}`, { fix: 'Cambio de módulo', expected: { fix: '' } }, { as: t.techToken })
    await put(`/orders/${order.id}`, { fix: 'Otro', expected: { fix: '' } }, { as: t.techToken, status: 409 })
    order = await state(order, 'presupuesto', {}, { as: t.techToken })
    await put(`/orders/${order.id}`, { price: 45000 }, { as: t.counterToken })
    await post(`/orders/${order.id}/notified`, { notified: true }, { as: t.counterToken })
    await state(order, 'presupuesto_rechazado', { rejectedCharge: 0 }, { as: t.techToken, status: 403 })
    const before = (await request('/metrics')).income.today
    order = await state(order, 'presupuesto_rechazado', { rejectedCharge: 3500 }, { as: t.counterToken })
    assert.equal(order.price, 45000)
    assert.equal(order.advance, 5000)
    assert.equal(order.rejectedCharge, 3500)
    assert.equal(order.rejectedBy, t.reception)
    assert.equal(order.deliveredAt, null)
    assert.equal((await request('/metrics')).income.today, before)
    await state(order, 'en_reparacion', {}, { as: t.techToken, status: 400 })
    order = await state(order, 'entregado', { pickup: { pickupBy: 'third', pickupName: 'Persona Autorizada', pickupDni: '32123456' } }, { as: t.counterToken })
    assert.ok(order.deliveredAt)
    assert.equal((await request('/metrics')).income.today, before + 3500)
    t.rejectedOrder = order
  })
  await t.test('servicio simple y derivación externa', async () => {
    let simple = await create({ isSimpleService: true, fix: 'Limpieza', price: 1000 })
    simple = await state(simple, 'terminado', {}, { as: t.counterToken })
    assert.equal(simple.status, 'terminado')
    let external = await create({ diagnosisType: 'revision' })
    external = await state(external, 'en_tercero', { externalTech: 'Laboratorio Externo' })
    external = await state(external, 'recibido')
    assert.equal(external.status, 'devuelto_externo')
    assert.ok(external.externalReturnAt)
    assert.equal(external.isExternal, false)
    await post(`/orders/${external.id}/assign`, { userId: t.technician }, { as: t.techToken, status: 403 })
    await post(`/orders/${external.id}/status`, { status: 'recibido' }, { as: t.techToken, status: 403 })
    await post(`/orders/${external.id}/status`, { status: 'presupuesto' }, { as: t.counterToken, status: 400 })
    await state(external, 'presupuesto', {}, { as: t.techToken, status: 403 })
    external = (await put(`/orders/${external.id}`, { fix: 'Flasheo', price: 79000 }, { as: t.counterToken })).order
    assert.equal(external.status, 'presupuesto', 'Cambiar el importe envía automáticamente a presupuesto.')
    assert.equal(external.price, 79000)
    assert.equal(external.fix, 'Flasheo')
    assert.equal(external.assignedTo, null)
    assert.equal(external.confirmed, false)
    assert.equal(external.notified, false)
    await post(`/orders/${external.id}/confirm`, { confirmed: true }, { as: t.counterToken, status: 400 })
    await post(`/orders/${external.id}/notified`, { notified: true }, { as: t.counterToken })
    assert.equal((await post(`/orders/${external.id}/confirm`, { confirmed: true }, { as: t.counterToken })).order.confirmed, true)
    external = await state(external, 'en_tercero', { externalTech: 'Laboratorio Externo' }, { as: t.counterToken })
    external = await state(external, 'recibido', {}, { as: t.counterToken })
    external = (await post(`/orders/${external.id}/external-return`, { decision: 'workshop' }, { as: t.counterToken })).order
    assert.equal(external.assignedTo, null)
    external = await state(external, 'en_tercero', { externalTech: 'Otro laboratorio' }, { as: t.counterToken })
    external = await state(external, 'devuelto_externo', {}, { as: t.counterToken })
    external = (await post(`/orders/${external.id}/external-return`, { decision: 'pickup', repaired: true }, { as: t.counterToken })).order
    assert.equal(external.repairedBy, null)
    let returned = await create()
    returned = await state(returned, 'en_tercero', { externalTech: 'Laboratorio Externo' }, { as: t.counterToken })
    await state(returned, 'terminado', {}, { as: t.counterToken, status: 400 })
    returned = (await post(`/orders/${returned.id}/external-return`, { decision: 'receive' }, { as: t.counterToken })).order
    returned = (await post(`/orders/${returned.id}/external-return`, { decision: 'pickup', repaired: true }, { as: t.counterToken })).order
    assert.equal(returned.status, 'terminado')
    assert.equal(returned.isExternal, false)
    assert.equal(returned.repairedBy, null)
    await post(`/orders/${external.id}/pickup`, { pickupBy: 'client' }, { as: t.techToken, status: 403 })
  })
  await t.test('avisar y devolver al taller al mismo tiempo no deja un recibido avisado', async () => {
    let pending = await create({ diagnosisType: 'visible', fix: 'Módulo', price: 15000, advance: 5000 })
    pending = await state(pending, 'en_reparacion', { assignedTo: t.technician })
    pending = await state(pending, 'terminado')
    const headers = { Authorization: `Bearer ${t.counterToken}`, 'Content-Type': 'application/json' }
    const responses = await Promise.all([
      fetch(`${base}/api/orders/${pending.id}/status`, { method: 'POST', headers, body: JSON.stringify({ status: 'recibido' }) }),
      fetch(`${base}/api/orders/${pending.id}/notified`, { method: 'POST', headers, body: JSON.stringify({ notified: true }) }),
    ])
    assert.equal(responses.filter(response => response.status === 200).length, 1)
    assert.ok(responses.every(response => [200, 400, 409].includes(response.status)))
    const saved = (await request(`/orders/${pending.id}`)).order
    assert.equal(saved.price, 15000); assert.equal(saved.advance, 5000)
    if (saved.status === 'recibido') { assert.equal(saved.notified, false); assert.equal(saved.assignedTo, null); assert.equal(saved.acceptedAt, null) }
    else { assert.equal(saved.status, 'terminado'); assert.equal(saved.notified, true) }
  })
  await t.test('actualiza otra sesión mediante el canal de eventos real', async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    try {
      const response = await fetch(`${base}/api/events?token=${encodeURIComponent(t.counterToken)}`, { signal: controller.signal })
      assert.equal(response.status, 200)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let text = decoder.decode((await reader.read()).value)
      assert.match(text, /event: connected/)
      await create({ issue: 'Prueba de sincronización entre sesiones' })
      while (!text.includes('event: data-changed')) text += decoder.decode((await reader.read()).value)
      assert.match(text, /event: data-changed/)
      await reader.cancel()
    } finally { clearTimeout(timeout); controller.abort() }
  })
  await t.test('concurrencia, filtros y comprobantes PDF', async () => {
    const orders = await Promise.all(Array.from({ length: 5 }, () => create({ fix: 'Limpieza' })))
    assert.equal(new Set(orders.map((o) => o.orderNumber)).size, 5)
    const filtered = await request('/orders?status=terminado&onlyNotNotified=1')
    assert.ok(filtered.orders.every((o) => o.status === 'terminado'))
    for (const endpoint of ['pdf', 'pickup-pdf']) {
      const response = await fetch(`${base}/api/orders/${visible.id}/${endpoint}`, { headers: { Authorization: `Bearer ${token}` } })
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /application\/pdf/)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert.equal(bytes.subarray(0, 4).toString(), '%PDF')
      fs.mkdirSync('test-results', { recursive: true })
      fs.writeFileSync(`test-results/${endpoint}.pdf`, bytes)
    }
  })
  await t.test('historial del cliente incluye entregados y separa clientes', async () => {
    const own = await request(`/orders?customerId=${customer.id}`)
    assert.ok(own.orders.some((order) => order.id === visible.id && order.status === 'entregado'))
    assert.ok(own.orders.every((order) => order.customerId === customer.id))
    const other = await post('/customers', { fullName: 'Otro Cliente', dni: '30123457' })
    assert.equal((await request(`/orders?customerId=${other.id}`)).total, 0)
    for (const endpoint of ['/actividad', '/audit']) {
      const result = await request(endpoint)
      assert.equal(JSON.stringify(result).includes('"password"'), false, `Hash expuesto en ${endpoint}`)
    }
  })
  await t.test('papelera recupera bajas sin reactivar órdenes eliminadas antes', async () => {
    const client = await post('/customers', { fullName: 'Cliente Papelera', dni: '30123458', address: 'Pruebas 123', phone: '1100000058' })
    const older = await create({ customerId: client.id })
    const current = await create({ customerId: client.id })
    await request(`/orders/${older.id}`, { method: 'DELETE' })
    await request(`/customers/${client.id}`, { method: 'DELETE' })
    await request('/trash', { as: t.techToken, status: 403 })
    const trash = await request('/trash')
    assert.ok(trash.customers.some((item) => item.id === client.id))
    assert.ok(trash.orders.some((item) => item.id === current.id))
    await post(`/trash/customers/${client.id}/restore`)
    await request(`/orders/${older.id}`, { status: 404 })
    await request(`/orders/${current.id}`)
    await post(`/trash/orders/${older.id}/restore`)
    assert.equal((await request(`/orders?customerId=${client.id}`)).total, 2)
  })
  await t.test('respaldo cifrado, restauración real y continuidad', async () => {
    const before = (await request('/orders')).total
    const backup = await post('/backups')
    assert.equal(backup.status.exportConfigured, true)
    assert.equal(backup.status.exportError, null)
    assert.ok(backup.status.exportLastSuccessAt)
    const download = await fetch(`${base}/api/backups/${backup.name}/download`, { headers: { Authorization: `Bearer ${token}` } })
    const bytes = Buffer.from(await download.arrayBuffer())
    assert.equal(bytes.subarray(0, 9).toString(), 'SCBACKUP1')
    assert.equal(bytes.includes(Buffer.from('Cliente Verificación')), false)
    await create()
    assert.equal((await request('/orders')).total, before + 1)
    await post(`/backups/${backup.name}/restore`)
    assert.equal((await request('/orders')).total, before)
    await request('/health')
    const rejected = (await request(`/orders/${t.rejectedOrder.id}`)).order
    assert.equal(rejected.rejectedCharge, 3500)
    assert.equal(rejected.price, 45000)
    assert.ok(rejected.acceptedAt)
    assert.equal((await request(`/orders/${t.noContactOrder.id}`)).order.noContact, true)
  })
  await t.test('listas editables deduplicadas y cambios inválidos conservan el catálogo', async () => {
    await put('/catalog/lists', { conditions: ['No se Pudo Probar Funciones Básicas', 'no se pudo probar funciones básicas', 'Sin Bandeja SIM'] })
    assert.deepEqual((await request('/catalog/lists')).conditions.sort(), ['No se pudo probar funciones básicas', 'Sin bandeja SIM'].sort())
    const conditionOrder = await create({ conditions: 'No se Pudo Probar Funciones Básicas' })
    assert.equal(conditionOrder.conditions, 'No se pudo probar funciones básicas')
    assert.equal((await put(`/orders/${conditionOrder.id}`, { conditions: 'SIN BANDEJA SIM' })).order.conditions, 'Sin bandeja SIM')
    await put('/catalog/lists', { accessories: ['Funda', ' funda ', 'Cargador'] }, { as: t.techToken, status: 403 })
    await put('/catalog/lists', { accessories: ['Funda', ' funda ', 'Cargador'] })
    const saved = await request('/catalog/lists')
    assert.deepEqual([...saved.accessories].sort(), ['Cargador', 'Funda'])
    await put('/catalog/lists', { accessories: ['Otro'], terms: ['x'.repeat(1601)] }, { status: 400 })
    assert.deepEqual((await request('/catalog/lists')).accessories, saved.accessories)
  })
  await t.test('catálogo y métricas usan órdenes vigentes después de corregir, eliminar y restaurar un equipo', async () => {
    const popular = []
    for (let index = 0; index < 3; index++) popular.push(await create({ brand: 'Ranking', model: 'Popular' }))
    await create({ brand: 'Ranking', model: 'Nuevo' })
    const ranking = async () => {
      const catalog = await request('/catalog?deviceType=Celular')
      return catalog.models.filter(model => model.brand === 'Ranking').map(model => [model.name, model.usage])
    }
    assert.deepEqual(await ranking(), [['Popular', 3], ['Nuevo', 1]])
    await request(`/orders/${popular[0].id}`, { method: 'DELETE' })
    await put(`/orders/${popular[1].id}`, { model: 'Nuevo' })
    assert.deepEqual(await ranking(), [['Nuevo', 2], ['Popular', 1]])
    await post(`/trash/orders/${popular[0].id}/restore`)
    assert.deepEqual(await ranking(), [['Nuevo', 2], ['Popular', 2]])
    const brand = (await request('/catalog?deviceType=Celular')).brands.find(item => item.name === 'Ranking')
    assert.equal(brand.usage, 4)
    const metrics = await request('/metrics')
    const models = new Map(metrics.topModels.map(item => [item.name, item.count]))
    for (const name of ['Nuevo', 'Popular']) assert.equal(models.get(name), 2)
  })
})
