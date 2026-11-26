import { externalReturnVersion } from '../../shared/order-workspace.js'
import assert from 'node:assert/strict'
const base = process.env.VERIFY_URL || 'http://127.0.0.1:8182'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const profile = (await fetch(base + '/api/auth/profiles').then(r => r.json())).profiles.find(p => p.role === 'admin')
let token
async function request(route, method = 'GET', body, expected = 200) {
  const response = await fetch(base + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  if (expected !== null) assert.equal(response.status, expected, route + ': ' + JSON.stringify(data))
  return { status: response.status, ...data }
}
const session = await request('/auth/login', 'POST', { profileId: profile.id, password: process.env.VERIFY_ADMIN_PASSWORD || 'Verification-admin-2026' })
token = session.token; assert.ok(token)
const customer = await request('/customers', 'POST', { fullName: 'Prueba regresos ' + Date.now(), dni: String(Date.now()).slice(-8), phone: '1100000055', address: 'Pruebas' })
const orders = []
const create = async () => {
  const { order } = await request('/orders', 'POST', { customerId: customer.id, deviceType: 'Celular', brand: 'Oppo', model: 'A5m', diagnosisType: 'visible', issue: 'Prueba aislada', fix: 'Cuenta', price: 45000, advance: 5000, conditions: 'Apagado', accessories: 'Sin accesorios', noPin: true })
  orders.push(order)
  await request(`/orders/${order.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Laboratorio Norte' })
  const away = (await request(`/orders/${order.id}`)).order
  await request(`/orders/${order.id}/status`, 'POST', { status: 'terminado' }, 400)
  const received = (await request(`/orders/${order.id}/external-return`, 'POST', { decision: 'receive', expected: externalReturnVersion(away) })).order
  assert.equal(received.status, 'devuelto_externo'); assert.ok(received.externalReturnAt)
  assert.equal(received.price, 45000); assert.equal(received.advance, 5000); assert.equal(received.deliveredAt, null)
  const repeated = (await request(`/orders/${order.id}/external-return`, 'POST', { decision: 'receive', expected: externalReturnVersion(away) })).order
  assert.equal(repeated.externalReturnAt, received.externalReturnAt); assert.equal(repeated.history.length, received.history.length)
  return received
}
const read = async order => (await request(`/orders/${order.id}`)).order
const version = order => Object.fromEntries(['status', 'price', 'fix', 'budgetDestination', 'notified', 'confirmed'].map(key => [key, order[key]]))
const approve = async order => {
  let current = await read(order)
  await request(`/orders/${order.id}/notified`, 'POST', { notified: true, expected: version(current) })
  current = await read(order)
  return (await request(`/orders/${order.id}/confirm`, 'POST', { confirmed: true, expected: version(current) })).order
}
try {
  const external = await create()
  await request(`/orders/${external.id}/external-return`, 'POST', {}, 400)
  let current = (await request(`/orders/${external.id}/external-return`, 'POST', { repaired: false, decision: 'budget', fix: 'Cuenta', price: 65000, budgetDestination: 'externo', expected: { status: 'devuelto_externo', price: 45000, fix: 'Cuenta' } })).order
  assert.equal(current.budgetDestination, 'externo'); assert.equal(current.status, 'presupuesto')
  await request(`/orders/${external.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Laboratorio Sur', expected: { ...version(current), price: 45000 } }, 409)
  await request(`/orders/${external.id}/assign`, 'POST', { userId: null }, 400)
  const noticeVersion = version(current)
  const notices = await Promise.all([
    request(`/orders/${external.id}/notified`, 'POST', { notified: true, expected: noticeVersion }, null),
    request(`/orders/${external.id}`, 'PUT', { price: 75000, expected: { status: 'presupuesto', price: 65000 } }, null),
  ])
  assert.ok(notices.every(r => [200, 409].includes(r.status)))
  assert.ok(notices.some(r => r.status === 200))
  if (notices[1].status === 409) {
    const saved = await read(external)
    assert.equal(saved.price, 65000); assert.equal(saved.notified, true)
    await request(`/orders/${external.id}`, 'PUT', { price: 75000, expected: { status: 'presupuesto', price: 65000 } })
  }
  current = await read(external); assert.equal(current.price, 75000); assert.equal(current.notified, false)
  await request(`/orders/${external.id}/notified`, 'POST', { notified: true, expected: version(current) })
  current = await read(external)
  const approvalVersion = version(current)
  const approvals = await Promise.all([
    request(`/orders/${external.id}/confirm`, 'POST', { confirmed: true, expected: approvalVersion }, null),
    request(`/orders/${external.id}`, 'PUT', { price: 85000, expected: { status: 'presupuesto', price: 75000 } }, null),
  ])
  assert.ok(approvals.every(r => [200, 409].includes(r.status)))
  assert.ok(approvals.some(r => r.status === 200))
  if (approvals[1].status === 409) {
    const saved = await read(external)
    assert.equal(saved.price, 75000); assert.equal(saved.confirmed, true)
    await request(`/orders/${external.id}`, 'PUT', { price: 85000, expected: { status: 'presupuesto', price: 75000 } })
  }
  current = await read(external); assert.equal(current.price, 85000); assert.equal(current.confirmed, false)
  await approve(external)
  const sends = await Promise.all([
    request(`/orders/${external.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Laboratorio Sur' }, null),
    request(`/orders/${external.id}`, 'PUT', { price: 95000, expected: { status: 'presupuesto', price: 85000 } }, null),
  ])
  assert.equal(sends.filter(r => r.status === 200).length, 1)
  assert.ok(sends.every(r => [200, 400, 409].includes(r.status)))
  current = await read(external)
  if (current.status === 'en_tercero') { assert.equal(current.price, 85000); assert.equal(current.confirmed, true) }
  else { assert.equal(current.status, 'presupuesto'); assert.equal(current.price, 95000); assert.equal(current.confirmed, false) }
  console.log('✓ Presupuesto externo y carreras reales: aviso, aprobación y envío no aceptan un importe reemplazado.')

  const repaired = await create()
  current = (await request(`/orders/${repaired.id}/external-return`, 'POST', { decision: 'pickup', repaired: true, price: 65000, fix: 'Cuenta' })).order
  assert.equal(current.status, 'presupuesto'); assert.equal(current.budgetDestination, 'retiro')
  current = await approve(repaired)
  assert.equal(current.status, 'terminado'); assert.equal(current.notified, false)
  assert.ok(current.history.some(h => h.status === 'terminado' && h.note.includes('aprobado')))
  await request(`/orders/${repaired.id}`, 'PUT', { price: 70000, expected: { status: 'terminado', price: 65000 } })
  current = await read(repaired); assert.equal(current.status, 'presupuesto'); assert.equal(current.confirmed, false)
  current = await approve(repaired)
  await request(`/orders/${repaired.id}`, 'PUT', { reopenBudget: true, budgetDestination: 'externo', expected: { status: 'terminado', price: 70000 } })
  current = await read(repaired); assert.equal(current.status, 'presupuesto'); assert.equal(current.budgetDestination, 'externo'); assert.equal(current.notified, false)
  console.log('✓ Reparado con otro importe espera aprobación, vuelve a Listo y permite reabrir el presupuesto.')

  const neutral = await create()
  const previousArrival = neutral.externalReturnAt
  current = (await request(`/orders/${neutral.id}/external-return`, 'POST', { decision: 'external', expected: externalReturnVersion(neutral) })).order
  assert.equal(current.status, 'en_tercero'); assert.equal(current.externalTech, ''); assert.equal(current.externalSentAt, null)
  assert.equal(current.externalReturnAt, previousArrival); assert.equal(current.price, 0); assert.equal(current.confirmed, false)
  current = (await request(`/orders/${neutral.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Laboratorio Nuevo' })).order
  assert.ok(current.externalSentAt); assert.equal(current.externalReturnAt, null)
  await request(`/orders/${neutral.id}/external-return`, 'POST', { decision: 'receive', expected: externalReturnVersion(neutral) }, 409)
  current = (await request(`/orders/${neutral.id}/external-return`, 'POST', { decision: 'receive', expected: externalReturnVersion(current) })).order
  const arrived = current.externalReturnAt
  current = (await request(`/orders/${neutral.id}/external-return`, 'POST', { decision: 'workshop' })).order
  assert.equal(current.status, 'recibido'); assert.equal(current.assignedTo, null); assert.equal(current.externalReturnAt, arrived)
  assert.ok(current.history.some(h => h.note.includes('Laboratorio Norte') && h.status === 'devuelto_externo'))
  assert.ok(current.history.some(h => h.note.includes('Laboratorio Nuevo') && h.status === 'devuelto_externo'))
  console.log('✓ Llegada neutral idempotente, dos externos, historial por envío, versión obsoleta y taller sin asignación.')

  const pickup = await create(), income = (await request('/metrics')).income.today
  current = (await request(`/orders/${pickup.id}/external-return`, 'POST', { repaired: false, decision: 'pickup', rejectedCharge: 0 })).order
  assert.equal(current.status, 'presupuesto_rechazado'); assert.equal(current.rejectedCharge, 0)
  assert.equal(current.price, 45000); assert.equal(current.advance, 5000); assert.equal(current.deliveredAt, null)
  assert.equal((await request('/metrics')).income.today, income)
  await request(`/orders/${pickup.id}/status`, 'POST', { status: 'entregado', retiro: true, pickup: { pickupBy: 'client' } })
  assert.equal((await request('/metrics')).income.today, income)
  console.log('✓ Retiro sin reparar con cargo cero conserva el presupuesto anterior y no inventa ingresos.')
} finally {
  for (const order of orders) await request(`/orders/${order.id}`, 'DELETE')
  await request(`/customers/${customer.id}`, 'DELETE')
}
