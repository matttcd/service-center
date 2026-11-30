import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const base = process.env.VERIFY_URL
assert.equal(base, 'http://127.0.0.1:8181')
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/service_center_verify_reception')
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const { prisma } = await import('../../server/db.js')
let token, order, customer, trigger = false
async function request(route, method = 'GET', body, expected = 200, auth = token) {
  const response = await fetch(base + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  assert.equal(response.status, expected, `${route}: ${JSON.stringify(data)}`)
  return data
}
const read = async () => (await request(`/orders/${order.id}`)).order
const snapshot = current => ({ recipientId: current.assignedTo, parts: current.sparePartsLog.filter(p => !p.archived && p.handedQty < p.quantity).map(p => ({ partId: p.id, id: randomUUID(), name: p.name, quantity: p.quantity, handedQty: p.handedQty })) })
try {
  const profiles = await request('/auth/profiles')
  token = (await request('/auth/login', 'POST', { profileId: profiles.profiles.find(p => p.role === 'admin').id, password: process.env.VERIFY_ADMIN_PASSWORD })).token
  assert.ok(token)
  const suffix = Date.now().toString()
  const technician = await request('/users', 'POST', { name: 'Entrega conjunta ' + suffix, role: 'tecnico', password: 'Batch-parts-verify-2026' })
  const tech = await request('/auth/login', 'POST', { profileId: technician.id, password: 'Batch-parts-verify-2026' })
  customer = await request('/customers', 'POST', { fullName: 'Entrega conjunta prueba', dni: suffix.slice(-8), phone: '1100000022', address: 'Pruebas' })
  order = (await request('/orders', 'POST', { customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'A20', diagnosisType: 'visible', fix: 'Módulo, Batería', price: 50000, noPin: true, conditions: 'Apagado', accessories: 'Sin accesorios', issue: 'Prueba aislada de entrega conjunta' })).order
  await request(`/orders/${order.id}/status`, 'POST', { status: 'en_reparacion', assignedTo: technician.id }, 200, tech.token)
  let current = (await request(`/orders/${order.id}/parts/request`, 'POST', { requestId: randomUUID(), parts: [{ name: 'Módulo', quantity: 2 }, { name: 'Batería', quantity: 1 }] }, 200, tech.token)).order
  const module = current.sparePartsLog.find(p => p.name === 'Módulo')
  await request(`/orders/${order.id}/parts/${module.id}/movements`, 'POST', { id: randomUUID(), kind: 'entrega', quantity: 1, recipientId: technician.id })
  current = await read()
  const body = snapshot(current)
  const route = `/orders/${order.id}/parts/handoff`
  await request(route, 'POST', body, 403, tech.token)
  await request(route, 'POST', { ...body, recipientId: 'wrong-tech' }, 409)
  await request(route, 'POST', { ...body, parts: body.parts.slice(0, 1) }, 409)
  await request(route, 'POST', { ...body, parts: body.parts.map((p, i) => i ? { ...p, quantity: p.quantity + 1 } : p) }, 409)
  let unchanged = await read()
  assert.deepEqual(unchanged.sparePartsLog.map(p => p.handedQty), current.sparePartsLog.map(p => p.handedQty))
  assert.equal(unchanged.history.length, current.history.length)

  // Fuerza un fallo en la segunda pieza para comprobar que la primera también se revierte.
  const failing = body.parts[1].partId
  assert.match(failing, /^[0-9a-f-]{36}$/)
  await prisma.$executeRawUnsafe(`CREATE FUNCTION verify_parts_handoff_failure() RETURNS trigger LANGUAGE plpgsql AS $verify$ BEGIN IF NEW."partId" = '${failing}' THEN RAISE EXCEPTION 'Fallo aislado de verificacion'; END IF; RETURN NEW; END $verify$`)
  trigger = true
  await prisma.$executeRawUnsafe('CREATE TRIGGER verify_parts_handoff_failure BEFORE INSERT ON "SparePartMovement" FOR EACH ROW EXECUTE FUNCTION verify_parts_handoff_failure()')
  await request(route, 'POST', body, 500)
  unchanged = await read()
  assert.deepEqual(unchanged.sparePartsLog.map(p => [p.handedQty, p.movements.length]), current.sparePartsLog.map(p => [p.handedQty, p.movements.length]))
  assert.equal(unchanged.history.length, current.history.length)
  await prisma.$executeRawUnsafe('DROP TRIGGER verify_parts_handoff_failure ON "SparePartMovement"')
  await prisma.$executeRawUnsafe('DROP FUNCTION verify_parts_handoff_failure()')
  trigger = false

  await request(`/orders/${order.id}/parts/request`, 'POST', { requestId: randomUUID(), parts: [{ name: 'Flex', quantity: 1 }] }, 200, tech.token)
  await request(route, 'POST', body, 409)
  current = await read()
  const complete = snapshot(current)
  const results = await Promise.all([request(route, 'POST', complete), request(route, 'POST', complete)])
  for (const result of results) assert.ok(result.order.sparePartsLog.every(p => p.handedQty === p.quantity))
  current = await read()
  assert.equal(current.history.filter(h => h.note.startsWith('Repuestos entregados al técnico:')).length, 1)
  assert.equal(current.sparePartsLog.flatMap(p => p.movements).length, 4)
  await request(`/orders/${order.id}/status`, 'POST', { status: 'en_reparacion' }, 200, tech.token)
  await request(route, 'POST', complete)
  assert.equal((await read()).sparePartsLog.flatMap(p => p.movements).length, 4)
  console.log('✓ Entrega conjunta: permisos, técnico/cantidades/piezas obsoletas, rollback de todas las piezas, parciales previos, concurrencia, reintento e historial único.')
} finally {
  if (trigger) {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS verify_parts_handoff_failure ON "SparePartMovement"')
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS verify_parts_handoff_failure()')
  }
  if (order) await request(`/orders/${order.id}`, 'DELETE')
  if (customer) await request(`/customers/${customer.id}`, 'DELETE')
  await prisma.$disconnect()
}
