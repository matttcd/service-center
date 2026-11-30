import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import bcrypt from '../../server/node_modules/bcryptjs/index.js'
import { htmlToPdf } from '../../server/pdf/puppeteerPdf.js'
import { printPdf } from '../../server/printing.js'
import { sendLabel } from '../../server/print-routes.js'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from '../../server/node_modules/sharp/dist/index.mjs'
import { receptionQueue } from '../../shared/order-workspace.js'

const { db } = vi.hoisted(() => ({ db: {
  user: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  customer: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  order: { findUnique: vi.fn(), findMany: vi.fn(), groupBy: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  config: { findUnique: vi.fn(), upsert: vi.fn() },
  catalogFix: { upsert: vi.fn(), findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() }, auditLog: { create: vi.fn() },
  catalogCondition: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  catalogAccessory: { findMany: vi.fn() },
  orderCounter: { upsert: vi.fn() },
  catalogBrand: { findMany: vi.fn(), upsert: vi.fn() },
  catalogModel: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(), $queryRaw: vi.fn(),
  orderPhoto: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), delete: vi.fn() },
  orderSparePart: { create: vi.fn(), update: vi.fn() },
  sparePartMovement: { findUnique: vi.fn(), create: vi.fn() },
  orderPartsRequest: { findUnique: vi.fn(), create: vi.fn() },
} }))
vi.mock('../../server/db.js', () => ({ prisma: db, onDataChange: vi.fn(), notifyChange: vi.fn() }))
vi.mock('../../server/pdf/puppeteerPdf.js', () => ({ htmlToPdf: vi.fn() }))
vi.mock('../../server/printing.js', async (importOriginal) => ({ ...await importOriginal(), printPdf: vi.fn() }))
vi.mock('../../server/print-routes.js', async (importOriginal) => ({ ...await importOriginal(), sendLabel: vi.fn() }))

let server, base, token, user
const password = 'Test-password-2026'
const hash = bcrypt.hashSync(password, 4)
async function request(path, { method = 'GET', body, auth = token } = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = response.headers.get('content-type')?.includes('application/pdf') ? await response.text() : await response.json()
  return { status: response.status, body: data, headers: response.headers }
}
const post = (path, body) => request(path, { method: 'POST', body })
const put = (path, body) => request(path, { method: 'PUT', body })
const photoUuid = '40c91f43-577c-4de7-850c-222d0b253768'
async function uploadPhoto({ input, description = '', id = photoUuid, auth = token } = {}) {
  const body = new FormData()
  body.append('id', id); body.append('description', description)
  body.append('photo', new Blob([input || await sharp({ create: { width: 20, height: 10, channels: 3, background: '#cc0000' } }).png().toBuffer()], { type: 'image/png' }), 'foto.png')
  const response = await fetch(`${base}/api/orders/order-1/photos`, { method: 'POST', body, headers: auth ? { Authorization: `Bearer ${auth}` } : {} })
  return { status: response.status, body: await response.json() }
}
const order = (fields = {}) => ({
  id: 'order-1', orderNumber: 'OS0001', status: 'recibido', customer: { fullName: 'Cliente' },
  customerId: 'customer-1', history: [], notes: [], spareParts: [], deletedAt: null,
  diagnosisType: 'visible', assignedTo: null, fix: 'Limpieza', ...fields,
})

beforeAll(async () => {
  const { app } = await import('../../server/index.js')
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
}, 30000)
afterAll(async () => { if (server) await new Promise((resolve) => server.close(resolve)) })
beforeEach(async () => {
  vi.resetAllMocks()
  user = { id: 'admin', name: 'Admin', email: 'admin@test.local', role: 'admin', active: true, password: hash }
  db.user.findUnique.mockImplementation(async () => user)
  db.user.findFirst.mockImplementation(async () => user)
  db.user.findMany.mockResolvedValue([])
  db.customer.findUnique.mockResolvedValue({ fullName: 'Cliente' })
  db.customer.updateMany.mockResolvedValue({ count: 1 })
  db.customer.create.mockImplementation(async ({ data }) => data)
  db.user.update.mockImplementation(async ({ data }) => { Object.assign(user, data); return user })
  db.$transaction.mockImplementation((fn) => fn(db))
  db.order.updateMany.mockResolvedValue({ count: 1 })
  db.order.update.mockResolvedValue(order())
  db.order.findUnique.mockResolvedValue(order())
  db.order.groupBy.mockResolvedValue([])
  db.orderPhoto.findUnique.mockResolvedValue(null)
  db.orderPhoto.count.mockResolvedValue(0)
  db.orderPhoto.create.mockImplementation(async ({ data }) => { const { image: _image, thumbnail: _thumbnail, hash: _hash, ...metadata } = data; return metadata })
  db.catalogFix.findMany.mockResolvedValue([])
  db.catalogBrand.findMany.mockResolvedValue([])
  db.catalogModel.findMany.mockResolvedValue([])
  db.catalogAccessory.findMany.mockResolvedValue([])
  db.catalogCondition.findMany.mockResolvedValue([])
  sendLabel.mockResolvedValue({ ok: true })
  token = (await post('/auth/login', { profileId: user.id, password })).body.token
})

describe('API HTTP: contratos y seguridad (persistencia simulada)', () => {
  it('ordena modelos y marcas por las órdenes vigentes y no por contadores antiguos', async () => {
    db.catalogBrand.findMany.mockResolvedValue([{ name: 'Samsung', usage: 0 }, { name: 'Motorola', usage: 100 }])
    db.catalogModel.findMany.mockResolvedValue([
      { id: 'a22', brand: 'Samsung', name: 'Galaxy A22', deviceType: 'Celular', usage: 99 },
      { id: 'a06', brand: 'Samsung', name: 'Galaxy A06', deviceType: 'Celular', usage: 0 },
      { id: 'a04', brand: 'Samsung', name: 'Galaxy A04', deviceType: 'Celular', usage: 4 },
      { id: 'g22', brand: 'Motorola', name: 'Moto G22', deviceType: 'Celular', usage: 90 },
    ])
    db.order.groupBy.mockResolvedValue([
      { brand: 'Samsung', model: 'Galaxy A06', deviceType: 'Celular', _count: { _all: 5 } },
      { brand: 'Samsung', model: 'Galaxy A04', deviceType: 'Celular', _count: { _all: 4 } },
      { brand: 'Samsung', model: 'Galaxy A22', deviceType: 'Celular', _count: { _all: 3 } },
      { brand: 'Motorola', model: 'Moto G22', deviceType: 'Celular', _count: { _all: 3 } },
    ])
    const result = await request('/catalog?deviceType=Celular')
    expect(result.status).toBe(200)
    expect(result.body.models.map(({ name, usage }) => [name, usage])).toEqual([['Galaxy A06', 5], ['Galaxy A04', 4], ['Galaxy A22', 3], ['Moto G22', 3]])
    expect(result.body.brands.map(({ name, usage }) => [name, usage])).toEqual([['Samsung', 12], ['Motorola', 3]])
    expect(db.order.groupBy).toHaveBeenCalledWith({ by: ['brand', 'model', 'deviceType'], where: { deletedAt: null, deviceType: 'Celular' }, _count: { _all: true } })
  })
  it('distingue la frecuencia de modelos homónimos por marca y tipo, manteniendo los no usados en el catálogo', async () => {
    db.catalogModel.findMany.mockResolvedValue([
      { brand: 'Samsung', name: 'A15', deviceType: 'Celular', usage: 40 },
      { brand: 'Samsung', name: 'A15', deviceType: 'Tablet', usage: 40 },
      { brand: 'Otra', name: 'A15', deviceType: 'Celular', usage: 40 },
      { brand: 'Samsung', name: 'A16', deviceType: 'Celular', usage: 40 },
    ])
    db.order.groupBy.mockResolvedValue([
      { brand: 'Samsung', model: 'A15', deviceType: 'Celular', _count: { _all: 2 } },
      { brand: 'Samsung', model: 'A15', deviceType: 'Tablet', _count: { _all: 7 } },
      { brand: 'Otra', model: 'A15', deviceType: 'Celular', _count: { _all: 1 } },
    ])
    const result = await request('/catalog')
    expect(result.status).toBe(200)
    expect(result.body.models.map(({ brand, deviceType, usage }) => [brand, deviceType, usage])).toEqual([['Samsung', 'Tablet', 7], ['Samsung', 'Celular', 2], ['Otra', 'Celular', 1], ['Samsung', 'Celular', 0]])
    expect(db.order.groupBy).toHaveBeenCalledWith({ by: ['brand', 'model', 'deviceType'], where: { deletedAt: null }, _count: { _all: true } })
  })
  const handoffParts = [
    { partId: 'module', id: 'b925ba9a-025c-407e-8016-9813c6b07387', name: 'Módulo', quantity: 3, handedQty: 1 },
    { partId: 'battery', id: 'e7751545-1b9a-49c6-8234-4749f952860d', name: 'Batería', quantity: 1, handedQty: 0 },
  ]
  const prepareHandoff = () => {
    user.role = 'recepcion'
    db.user.findUnique.mockImplementation(async ({ where }) => where.id === 'tech' ? { id: 'tech', name: 'Isa', role: 'tecnico', active: true } : user)
    db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', assignedTo: 'tech', spareParts: handoffParts.map(p => ({ ...p, id: p.partId, orderedQty: 0, receivedQty: 0, localQty: 0 })) }))
  }
  it('un botón entrega todos los pendientes al técnico, conservando parciales anteriores e historial', async () => {
    prepareHandoff()
    expect((await post('/orders/order-1/parts/handoff', { recipientId: 'tech', parts: handoffParts })).status).toBe(200)
    expect(db.orderSparePart.update.mock.calls.map(([arg]) => arg.data.handedQty)).toEqual([3, 1])
    expect(db.sparePartMovement.create.mock.calls.map(([arg]) => arg.data.quantity)).toEqual([2, 1])
    for (const [arg] of db.sparePartMovement.create.mock.calls) expect(arg.data).toMatchObject({ recipientId: 'tech', recipientName: 'Isa', by: user.id, kind: 'entrega' })
    expect(db.order.update.mock.calls.at(-1)[0].data.history.create.note).toContain('Módulo (2), Batería (1)')
    expect(db.$queryRaw).toHaveBeenCalled()
  })
  it.each(['recipient', 'quantity', 'name', 'added', 'missing', 'duplicate', 'role'])('rechaza entrega conjunta obsoleta o inválida: %s, sin entregar ninguna pieza', async kind => {
    prepareHandoff()
    let parts = handoffParts.map(p => ({ ...p })), recipientId = 'tech'
    if (kind === 'recipient') recipientId = 'other'
    if (kind === 'quantity') parts[1].quantity = 2
    if (kind === 'name') parts[1].name = 'Pantalla'
    if (kind === 'missing') parts.pop()
    if (kind === 'added') parts.push({ ...parts[0], partId: 'extra', id: '567a67e4-e377-4889-a2ce-5b150fe2cdb0' })
    if (kind === 'duplicate') parts[1] = parts[0]
    if (kind === 'role') { user.role = 'tecnico'; db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', assignedTo: user.id, spareParts: [] })) }
    const response = await post('/orders/order-1/parts/handoff', { recipientId, parts })
    expect(response.status).toBe(kind === 'role' ? 403 : ['duplicate'].includes(kind) ? 400 : 409)
    expect(db.orderSparePart.update).not.toHaveBeenCalled()
    expect(db.sparePartMovement.create).not.toHaveBeenCalled()
  })
  it('un reintento de la misma entrega conjunta no duplica movimientos ni historial', async () => {
    prepareHandoff()
    db.sparePartMovement.findUnique.mockImplementation(async ({ where }) => {
      const p = handoffParts.find(p => p.id === where.id)
      return p ? { id: p.id, partId: p.partId, kind: 'entrega', quantity: p.quantity - p.handedQty, by: user.id, recipientId: 'tech', reversesId: null } : null
    })
    expect((await post('/orders/order-1/parts/handoff', { recipientId: 'tech', parts: handoffParts })).status).toBe(200)
    expect(db.orderSparePart.update).not.toHaveBeenCalled()
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('recepción entrega directamente un repuesto al técnico y no crea llegadas ficticias', async () => {
    user.role = 'recepcion'
    db.user.findUnique.mockImplementation(async ({ where }) => where.id === 'tech' ? { id: 'tech', name: 'Técnico', role: 'tecnico', active: true } : user)
    db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', assignedTo: 'tech', spareParts: [{ id: 'part', name: 'Módulo', quantity: 2, handedQty: 0, orderedQty: 0, receivedQty: 0, localQty: 0, movements: [] }] }))
    const body = { id: 'd710ea5e-011a-4778-8289-b5c6d8006ab5', kind: 'entrega', quantity: 2, recipientId: 'tech' }
    expect((await post('/orders/order-1/parts/part/movements', body)).status).toBe(200)
    expect(db.orderSparePart.update.mock.calls[0][0].data).toEqual({ handedQty: 2, status: 'entregado' })
    expect(db.sparePartMovement.create.mock.calls[0][0].data).toMatchObject({ kind: 'entrega', quantity: 2, by: user.id, recipientId: 'tech', recipientName: 'Técnico' })
    expect(db.order.update.mock.calls.at(-1)[0].data.history.create.note).toContain('Entregado al técnico: Módulo (2)')
    db.sparePartMovement.findUnique.mockResolvedValue({ ...body, by: user.id, partId: 'part', reversesId: null })
    expect((await post('/orders/order-1/parts/part/movements', body)).status).toBe(200)
    expect(db.orderSparePart.update).toHaveBeenCalledTimes(1)
  })
  it('el técnico puede pedir repuestos durante la revisión sin sacar la orden de revisión', async () => {
    user = { ...user, id: 'tech', role: 'tecnico' }
    db.order.findUnique.mockResolvedValue(order({ status: 'en_revision', assignedTo: 'tech', spareParts: [] }))
    expect((await post('/orders/order-1/parts/request', { requestId: 'b0f1a3c4-5d6e-4f70-8a91-b2c3d4e5f607', parts: [{ name: 'Módulo', quantity: 1 }] })).status).toBe(200)
    expect(db.orderSparePart.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ orderId: 'order-1', name: 'Módulo', quantity: 1 }) }))
    expect(db.order.update).toHaveBeenCalledTimes(1)
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({ history: { create: { status: 'en_revision', note: 'Repuestos solicitados: Módulo (1)' } } })
    db.order.findUnique.mockResolvedValue(order({ status: 'recibido', assignedTo: 'tech', spareParts: [] }))
    expect((await post('/orders/order-1/parts/request', { requestId: 'c1a2b3c4-5d6e-4f70-8a91-b2c3d4e5f608', parts: [{ name: 'Módulo', quantity: 1 }] })).status).toBe(409)
  })
  it('corregir una entrega tras retomar devuelve la orden a espera de repuestos', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_reparacion', assignedTo: 'tech', spareParts: [{ id: 'part', name: 'Módulo', quantity: 2, handedQty: 2, orderedQty: 0, receivedQty: 0, localQty: 0 }] }))
    const originalId = 'd710ea5e-011a-4778-8289-b5c6d8006ab5'
    db.sparePartMovement.findUnique.mockImplementation(async ({ where }) => where.id === originalId ? { id: originalId, partId: 'part', kind: 'entrega', quantity: 2, reversesId: null } : null)
    expect((await post('/orders/order-1/parts/part/movements', { id: '8a31182b-7a70-4c69-a2d9-cec7e9b22c4f', kind: 'entrega', quantity: -2, reversesId: originalId })).status).toBe(200)
    expect(db.orderSparePart.update.mock.calls[0][0].data).toEqual({ handedQty: 0, status: 'necesario' })
    expect(db.order.update.mock.calls[0][0].data).toEqual({ status: 'falta_repuestos' })
  })
  it('bloquea retomar con cantidades pendientes, aunque se hayan registrado llegadas al local', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', assignedTo: 'tech', spareParts: [{ quantity: 2, handedQty: 1, orderedQty: 2, receivedQty: 2 }] }))
    expect((await post('/orders/order-1/status', { status: 'en_reparacion' })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('revalida las entregas dentro de la transacción al retomar la reparación', async () => {
    const ready = order({ status: 'falta_repuestos', assignedTo: 'tech', spareParts: [{ quantity: 2, handedQty: 2 }] })
    db.order.findUnique.mockResolvedValueOnce(ready).mockResolvedValue({ ...ready, spareParts: [{ quantity: 2, handedQty: 1 }] })
    expect((await post('/orders/order-1/status', { status: 'en_reparacion' })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('un presupuesto revisado y aprobado no saltea la entrega de repuestos pendiente', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', confirmed: true, assignedTo: 'tech', spareParts: [{ quantity: 2, handedQty: 1 }] }))
    expect((await post('/orders/order-1/status', { status: 'en_reparacion' })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('revalida entregas bajo el bloqueo también al comenzar desde presupuesto', async () => {
    const ready = order({ status: 'presupuesto', confirmed: true, assignedTo: 'tech', spareParts: [{ quantity: 2, handedQty: 2 }] })
    db.order.findUnique.mockResolvedValueOnce(ready).mockResolvedValue({ ...ready, spareParts: [{ quantity: 2, handedQty: 1 }] })
    expect((await post('/orders/order-1/status', { status: 'en_reparacion' })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('permite entregar repuestos tras devolver al taller y preserva el nombre con historial', async () => {
    db.user.findUnique.mockImplementation(async ({ where }) => where.id === 'tech' ? { id: 'tech', name: 'Técnico', role: 'tecnico', active: true } : user)
    const part = { id: 'part', name: 'Batería', quantity: 2, handedQty: 0, orderedQty: 2, receivedQty: 2, localQty: 0, movements: [{ id: 'old', kind: 'llegada', quantity: 2 }] }
    db.order.findUnique.mockResolvedValue(order({ status: 'recibido', assignedTo: 'tech', spareParts: [part] }))
    expect((await post('/orders/order-1/parts/part/movements', { id: 'd710ea5e-011a-4778-8289-b5c6d8006ab5', kind: 'entrega', quantity: 1, recipientId: 'tech' })).status).toBe(200)
    db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', assignedTo: 'tech', spareParts: [part] }))
    expect((await put('/orders/order-1/parts/part', { name: 'Pantalla' })).status).toBe(409)
    expect((await put('/orders/order-1/parts/part', { quantity: 1 })).status).toBe(200)
    expect(db.orderSparePart.update.mock.calls.at(-1)[0].data).toMatchObject({ name: 'Batería', quantity: 1 })
  })
  it('deriva a tercero sin elegir externo ni registrar todavía una salida', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'recibido', externalTech: 'Anterior', externalSentAt: new Date('2026-01-01'), externalReturnAt: new Date('2026-01-02') }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero' })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ status: 'en_tercero', externalTech: '', externalSentAt: null, externalReturnAt: null })
  })
  it('asigna el externo pendiente al confirmar el envío y protege la asignación leída', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: '', externalSentAt: null, externalReturnAt: null }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Laboratorio Sur' })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ externalTech: 'Laboratorio Sur', externalSentAt: expect.any(Date), externalReturnAt: null })
    expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ externalTech: '', externalSentAt: null, externalReturnAt: null })
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Otro' })).status).toBe(409)
  })
  it.each(['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto', 'terminado', 'en_tercero', 'devuelto_externo'])('un presupuesto modificado desde %s requiere nuevo aviso y aprobación', async status => {
    db.order.findUnique.mockResolvedValue(order({ status, price: 45000, notified: true, confirmed: true, externalTech: 'Elias', externalSentAt: new Date('2026-01-01'), externalReturnAt: null }))
    expect((await put('/orders/order-1', { price: 65000 })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({ status: 'presupuesto', price: 65000, notified: false, confirmed: false, notifiedAt: null, notifiedBy: null, confirmedAt: null, confirmedBy: null })
  })
  it('guardar el mismo importe no invalida el aviso ni la aprobación', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'recibido', price: 45000, notified: true, confirmed: true }))
    expect((await put('/orders/order-1', { price: 45000 })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).not.toHaveProperty('status')
    expect(db.order.update.mock.calls[0][0].data).not.toHaveProperty('notified')
  })
  it('no permite avisar ni aprobar un trabajo que sigue pendiente de presupuestar', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', fix: 'Placa', price: 0, notified: false, confirmed: false }))
    expect((await post('/orders/order-1/notified', { notified: true })).status).toBe(400)
    expect((await post('/orders/order-1/confirm', { confirmed: true })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it.each(['admin', 'recepcion'])('%s puede enviar a externo para cotizar antes de la aprobación del cliente', async (role) => {
    user.role = role
    for (const price of [0, 30000]) {
      db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', fix: 'Placa', price, advance: 5000, assignedTo: 'tech', acceptedAt: new Date(), notified: true, confirmed: false }))
      expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Elias' })).status).toBe(200)
      const data = db.order.update.mock.calls.at(-1)[0].data
      expect(data).toMatchObject({ status: 'en_tercero', price: 0, budgetDestination: 'externo', assignedTo: null, acceptedAt: null, notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null, externalTech: 'Elias', externalSentAt: expect.any(Date) })
      expect(data).not.toHaveProperty('advance')
      expect(data.history.create).toMatchObject({ by: user.id, note: expect.stringContaining('revisión y presupuesto') })
      if (price) expect(data.history.create.note).toContain('Presupuesto: $30000 → $0')
    }
  })
  it('deriva a cotización sin inventar una salida y permite confirmar el envío después', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 0, confirmed: false, assignedTo: 'tech' }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero' })).status).toBe(200)
    let data = db.order.update.mock.calls.at(-1)[0].data
    expect(data).toMatchObject({ status: 'en_tercero', externalTech: '', externalSentAt: null, confirmed: false })
    db.order.findUnique.mockResolvedValue({ ...order(), ...data, history: [] })
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Elias' })).status).toBe(200)
    data = db.order.update.mock.calls.at(-1)[0].data
    expect(data).toMatchObject({ externalTech: 'Elias', externalSentAt: expect.any(Date), confirmed: false, price: 0 })
    expect(data.history.create.note).toContain('revisión y presupuesto')
  })
  it('no vuelve a enviar para cotizar un equipo que ya está físicamente afuera', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, confirmed: false, externalTech: 'Elias', externalSentAt: new Date(), externalReturnAt: null }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Otro' })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it.each(['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto', 'terminado', 'en_tercero', 'devuelto_externo'])('cambiar el trabajo desde %s quita el presupuesto anterior y vuelve a Presupuestar', async (status) => {
    const before = order({ status, fix: 'Batería', price: 30000, advance: 5000, assignedTo: 'tech', externalTech: '', externalSentAt: null, externalReturnAt: null, notified: true, notifiedAt: new Date(), notifiedBy: 'counter', confirmed: true, confirmedAt: new Date(), confirmedBy: 'counter' })
    db.order.findUnique.mockResolvedValue(before)
    expect((await put('/orders/order-1', { fix: 'Placa', expected: { fix: 'Batería', price: 30000 } })).status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    expect(data).toMatchObject({ fix: 'Placa', price: 0, status: 'presupuesto', notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null })
    expect(receptionQueue({ ...before, ...data })).toBe('presupuestar')
    for (const field of ['advance', 'assignedTo', 'externalTech', 'externalSentAt', 'externalReturnAt']) expect({ ...before, ...data }[field]).toEqual(before[field])
    expect(data.history.create).toEqual(expect.arrayContaining([expect.objectContaining({ by: user.id, note: 'Presupuesto: $30000 → $0' })]))
    expect(db.order.updateMany.mock.calls[0][0].where).toMatchObject({ price: 30000, fix: 'Batería', status })
  })
  it('no reutiliza el presupuesto viejo aunque el formulario lo envíe junto con el trabajo nuevo', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', fix: 'Batería', price: 30000 }))
    expect((await put('/orders/order-1', { fix: 'Placa', price: 30000 })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({ fix: 'Placa', price: 0, status: 'presupuesto' })
  })
  it('conserva el presupuesto nuevo cargado en la misma edición del trabajo', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', fix: 'Batería', price: 30000, notified: true, confirmed: true }))
    expect((await put('/orders/order-1', { fix: 'Placa', price: 65000 })).status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    expect(data).toMatchObject({ fix: 'Placa', price: 65000, notified: false, confirmed: false })
    expect(receptionQueue({ ...order(), ...data, status: 'presupuesto' })).toBe('avisar')
  })
  it('guardar el mismo trabajo normalizado conserva el presupuesto y la aprobación', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', fix: 'Batería', price: 30000, notified: true, confirmed: true }))
    expect((await put('/orders/order-1', { fix: '  BATERÍA  ' })).status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    for (const field of ['price', 'status', 'notified', 'confirmed']) expect(data).not.toHaveProperty(field)
  })
  it.each([{ isLegacy: true, status: 'terminado' }, { status: 'entregado' }])('no borra saldos históricos al editar el trabajo de %j', async (fields) => {
    db.order.findUnique.mockResolvedValue(order({ ...fields, fix: 'Batería', price: 30000, deviceType: 'Celular', brand: 'Xiaomi', model: 'Redmi 13c', customer: { fullName: 'Cliente', phone: '1155550000' } }))
    expect((await put('/orders/order-1', { fix: 'Placa' })).status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    expect(data).not.toHaveProperty('price')
    expect(data).not.toHaveProperty('status')
  })
  it('cancelar un envío elimina la ubicación externa activa sin fingir un regreso', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: 'Elias', externalSentAt: new Date('2026-01-01'), externalReturnAt: null }))
    expect((await post('/orders/order-1/status', { status: 'recibido', cancelExternal: true })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ externalTech: '', externalSentAt: null, externalReturnAt: null })
  })
  it('al aprobar un nuevo importe de un equipo que sigue afuera conserva el envío real', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, budgetDestination: 'externo', notified: true, confirmed: false, externalTech: 'Elias', externalSentAt: new Date('2026-01-01'), externalReturnAt: null }))
    expect((await post('/orders/order-1/confirm', { confirmed: true })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ confirmed: true, status: 'en_tercero', assignedTo: null, acceptedAt: null })
    expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ externalTech: 'Elias', externalReturnAt: null })
    expect(db.order.update.mock.calls.at(-1)[0].data).not.toHaveProperty('externalSentAt')
  })
  it('calcula promedio exacto en horas, incluyendo reparaciones del mismo día', async () => {
    db.order.findMany.mockResolvedValue([
      { createdAt: '2026-11-22T12:00:00Z', deliveredAt: '2026-11-22T13:30:00Z', repairedBy: 'tech' },
      { createdAt: '2026-11-22T12:00:00Z', deliveredAt: '2026-11-23T13:00:00Z', repairedBy: 'tech' },
      { createdAt: '2020-01-01T00:00:00Z', deliveredAt: '2026-11-22T13:00:00Z', repairedBy: 'tech', isLegacy: true },
    ])
    db.user.findMany.mockResolvedValue([{ id: 'tech', name: 'Miguel' }])
    const { body, status } = await request('/metrics')
    expect(status).toBe(200)
    expect(body.avgRepairHoursByTech).toEqual([{ technicianId: 'tech', name: 'Miguel', count: 2, avgHours: 13.3 }])
    expect(body.avgRepairDaysByTech).toBeInstanceOf(Array)
  })
  it('cuenta ingresos diarios de los últimos siete días con fecha argentina y excluye equipos anteriores', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-23T02:30:00Z'))
    try {
      db.order.findMany.mockResolvedValue([
        { createdAt: '2026-11-22T23:00:00Z' }, { createdAt: '2026-11-23T01:59:00Z' },
        { createdAt: '2026-11-23T03:00:00Z' }, { createdAt: '2026-11-16T03:00:00Z' },
        { createdAt: '2026-11-16T02:59:00Z' }, { createdAt: '2026-11-23T01:00:00Z', isLegacy: true },
      ])
      const { body, status } = await request('/metrics')
      expect(status).toBe(200)
      expect(body.devicesByPeriod.days).toEqual([
        { date: '2026-11-16', label: '16/11/2026', count: 1 }, { date: '2026-11-17', label: '17/11/2026', count: 0 },
        { date: '2026-11-18', label: '18/11/2026', count: 0 }, { date: '2026-11-19', label: '19/11/2026', count: 0 },
        { date: '2026-11-20', label: '20/11/2026', count: 0 }, { date: '2026-11-21', label: '21/11/2026', count: 0 },
        { date: '2026-11-22', label: '22/11/2026', count: 2 },
      ])
    } finally { vi.useRealTimers() }
  })
  it('el reingreso por garantía no vuelve a sumar el importe en los ingresos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-23T02:30:00Z'))
    try {
      db.order.findMany.mockResolvedValue([
        // Reingresada por garantía: sigue en el taller, el ingreso quedó en la primera entrega.
        { id: 'a', price: 30000, deliveredAt: null, history: [{ status: 'entregado', at: new Date('2026-11-20T15:00:00Z') }] },
        // Reentregada por garantía: la primera entrega fue en octubre, no suma de nuevo.
        { id: 'b', price: 5000, deliveredAt: new Date('2026-11-22T18:00:00Z'), history: [
          { status: 'entregado', at: new Date('2026-10-05T15:00:00Z') },
          { status: 'entregado', at: new Date('2026-11-22T18:00:00Z') },
        ] },
        // Entrega normal sin historial: se usa deliveredAt.
        { id: 'c', price: 1000, deliveredAt: new Date('2026-11-22T18:00:00Z') },
      ])
      const { body, status } = await request('/metrics')
      expect(status).toBe(200)
      expect(body.income).toEqual({ today: 1000, week: 31000, month: 31000 })
    } finally { vi.useRealTimers() }
  })
  it('rechaza avisos y rechazos de un presupuesto que cambió desde que se abrió la ventana', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, notified: false, confirmed: false, budgetDestination: 'externo' }))
    expect((await post('/orders/order-1/notified', { notified: true, expected: { price: 45000 } })).status).toBe(409)
    expect((await post('/orders/order-1/status', { status: 'presupuesto_rechazado', rejectedCharge: 0, expected: { price: 45000 } })).status).toBe(409)
    expect((await post('/orders/order-1/notified', { notified: true, expected: { price: 65000 } })).status).toBe(200)
    expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ price: 65000, fix: 'Limpieza', budgetDestination: 'externo', notified: false, confirmed: false })
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, notified: true, confirmed: true, budgetDestination: 'externo' }))
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Otro' })).status).toBe(409)
    expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ price: 65000, fix: 'Limpieza', notified: true, confirmed: true, budgetDestination: 'externo' })
  })
  it('recepción confirma el destino del presupuesto en la misma operación de aprobación', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, notified: true, budgetDestination: 'taller', confirmed: false }))
    expect((await post('/orders/order-1/confirm', { confirmed: true, budgetDestination: 'externo', expected: { price: 65000, fix: 'Limpieza' } })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ confirmed: true, budgetDestination: 'externo' })
    expect((await post('/orders/order-1/confirm', { confirmed: true, budgetDestination: 'retiro' })).status).toBe(400)
    expect((await post('/orders/order-1/confirm', { confirmed: true, expected: { price: 45000 } })).status).toBe(409)
  })
  it.each(['admin', 'recepcion', 'tecnico'])('%s tiene el permiso correcto para métricas', async role => {
    user.role = role; db.order.findMany.mockResolvedValue([])
    expect((await request('/metrics')).status).toBe(role === 'tecnico' ? 403 : 200)
  })
  it('registra llegada neutral, rechaza un envío obsoleto y evita repetir su historial', async () => {
    user.role = 'recepcion'
    const externalSentAt = new Date('2026-11-25T12:00:00Z')
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: 'Elias', externalSentAt, externalReturnAt: null, confirmed: true }))
    const body = { decision: 'receive', expected: { externalTech: 'Elias', externalSentAt: externalSentAt.toISOString(), externalReturnAt: null } }
    expect((await post('/orders/order-1/external-return', body)).status).toBe(200)
    const { data } = db.order.update.mock.calls.at(-1)[0]
    expect(data).toMatchObject({ status: 'devuelto_externo', externalReturnAt: expect.any(Date), assignedTo: null })
    expect(data).not.toHaveProperty('price')
    expect(data).not.toHaveProperty('confirmed')
    db.order.update.mockClear()
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: 'Elias', externalSentAt: new Date('2026-11-26T12:00:00Z'), externalReturnAt: null }))
    expect((await post('/orders/order-1/external-return', body)).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', externalTech: 'Elias', externalReturnAt: new Date() }))
    expect((await post('/orders/order-1/external-return', { decision: 'receive' })).status).toBe(200)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('la ruta de estado registra la llegada durante un presupuesto externo, sin inventarla al presupuestar', async () => {
    user.role = 'recepcion'
    const externalSentAt = new Date('2026-11-25T12:00:00Z')
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', externalTech: 'Elias', externalSentAt, externalReturnAt: null }))
    expect((await post('/orders/order-1/status', { status: 'devuelto_externo' })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data.externalReturnAt).toEqual(expect.any(Date))
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: 'Elias', externalSentAt, externalReturnAt: null }))
    expect((await post('/orders/order-1/status', { status: 'presupuesto' })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).not.toHaveProperty('externalReturnAt')
  })
  it('registra resultado y nuevo presupuesto externo en una transacción protegida', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', externalReturnAt: new Date(), price: 45000, fix: 'Cuenta', externalTech: 'Elias', confirmed: true, notified: true }))
    const body = { repaired: false, decision: 'budget', fix: 'Cuenta', price: 65000, budgetDestination: 'externo', expected: { status: 'devuelto_externo', price: 45000, fix: 'Cuenta' } }
    expect((await post('/orders/order-1/external-return', body)).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ status: 'presupuesto', budgetDestination: 'externo', price: 65000, confirmed: false, notified: false, assignedTo: null, history: { create: { note: expect.stringContaining('sin reparar') } } })
    expect(db.$transaction).toHaveBeenCalled()
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/external-return', body)).status).toBe(409)
    user.role = 'tecnico'
    expect((await post('/orders/order-1/external-return', body)).status).toBe(403)
  })
  it('reabre Listo al cambiar el presupuesto e invalida el aviso y aprobación anteriores', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', price: 45000, confirmed: true, notified: true }))
    expect((await put('/orders/order-1', { price: 65000 })).status).toBe(200)
    const writes = db.order.update.mock.calls.map(([call]) => call.data)
    expect(writes.some(data => data.status === 'presupuesto' && data.notified === false && data.confirmed === false && data.budgetDestination === 'retiro')).toBe(true)
  })
  it('permite reenviar para cotizar sin aprobar la reparación ni asignarla al taller', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 65000, budgetDestination: 'externo', confirmed: false, notified: true }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Otro externo' })).status).toBe(200)
    expect(db.order.update.mock.calls.at(-1)[0].data).toMatchObject({ confirmed: false, price: 0, budgetDestination: 'externo', assignedTo: null })
    expect((await post('/orders/order-1/assign', { userId: null })).status).toBe(400)
  })
  it('devuelve la cantidad de fotos de una orden sin descargar sus imágenes', async () => {
    db.order.findUnique.mockResolvedValue(order({ _count: { photos: 3 } }))
    const result = await request('/orders/order-1')
    expect(result.status).toBe(200)
    expect(result.body.order.photoCount).toBe(3)
    expect(db.order.findUnique.mock.calls[0][0].include.photos).toBeUndefined()
    expect(db.orderPhoto.findMany).not.toHaveBeenCalled()
  })
  it('informa indisponibilidad temporal en bootstrap en lugar de error genérico al perder conexión', async () => {
    db.customer.findMany.mockRejectedValue(Object.assign(new Error('database unavailable'), { code: 'P1001' }))
    const result = await request('/bootstrap')
    expect(result.status).toBe(503)
    expect(result.body.code).toBe('DATABASE_UNAVAILABLE')
  })
  it('recepción puede pasar un regreso externo a presupuesto con nuevo aviso y aprobación', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', price: 79000, fix: 'Flasheo', notified: true, confirmed: true, externalTech: 'Elias' }))
    expect((await post('/orders/order-1/status', { status: 'presupuesto' })).status).toBe(200)
    const { data } = db.order.update.mock.calls.at(-1)[0]
    expect(data).toMatchObject({ status: 'presupuesto', notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null })
    expect(data.history.create.note).toContain('requiere nuevo aviso y aprobación')
    for (const field of ['price', 'fix', 'advance', 'externalTech', 'externalReturnAt', 'repairedBy']) expect(data).not.toHaveProperty(field)
    user.role = 'tecnico'
    expect((await post('/orders/order-1/status', { status: 'presupuesto' })).status).toBe(403)
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', fix: '' }))
    expect((await post('/orders/order-1/status', { status: 'presupuesto' })).status).toBe(400)
  })
  it('lista fotos sin devolver los bytes de imágenes en el listado', async () => {
    db.orderPhoto.findMany.mockResolvedValue([{ id: 'photo-1', description: 'Pantalla rota' }])
    const result = await request('/orders/order-1/photos')
    expect(result.status).toBe(200)
    expect(result.body.photos).toEqual([{ id: 'photo-1', description: 'Pantalla rota' }])
    expect(db.orderPhoto.findMany.mock.calls[0][0].select).not.toHaveProperty('image')
    expect(db.orderPhoto.findMany.mock.calls[0][0].select).not.toHaveProperty('thumbnail')
  })
  it.each(['admin', 'recepcion', 'tecnico'])('%s puede agregar fotos y registra autor y descripción', async role => {
    user.role = role
    db.order.findUnique.mockResolvedValue(order({ assignedTo: user.id }))
    const result = await uploadPhoto({ description: '  Pantalla rota  ' })
    expect(result.status).toBe(201)
    expect(result.body.photo).toMatchObject({ id: photoUuid, by: 'admin', byName: 'Admin', description: 'Pantalla rota', width: 20, height: 10 })
    expect(result.body.photo.image).toBeUndefined()
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'create', table: 'order_photos', userId: user.id }) }))
  })
  it('un técnico ajeno no puede subir aunque fabrique la petición', async () => {
    user.role = 'tecnico'
    expect((await uploadPhoto()).status).toBe(403)
    expect(db.orderPhoto.create).not.toHaveBeenCalled()
  })
  it('revalida la asignación dentro de la transacción', async () => {
    user.role = 'tecnico'
    db.order.findUnique.mockResolvedValueOnce(order({ assignedTo: user.id })).mockResolvedValue(order({ assignedTo: 'otro' }))
    expect((await uploadPhoto()).status).toBe(403)
    expect(db.orderPhoto.create).not.toHaveBeenCalled()
  })
  it('rechaza archivos falsos, descripciones largas y la foto once', async () => {
    expect((await uploadPhoto({ input: Buffer.from('no es una foto') })).status).toBe(400)
    expect((await uploadPhoto({ description: 'x'.repeat(501) })).status).toBe(400)
    db.orderPhoto.count.mockResolvedValue(10)
    expect((await uploadPhoto()).status).toBe(409)
    expect(db.orderPhoto.create).not.toHaveBeenCalled()
  })
  it('reintentar una foto ya confirmada no duplica ni repite auditoría', async () => {
    let stored
    db.orderPhoto.create.mockImplementation(async ({ data }) => { stored = data; return data })
    expect((await uploadPhoto()).status).toBe(201)
    db.orderPhoto.findUnique.mockResolvedValue(stored)
    db.orderPhoto.count.mockResolvedValue(10)
    expect((await uploadPhoto()).status).toBe(200)
    expect(db.orderPhoto.create).toHaveBeenCalledTimes(1)
    expect(db.auditLog.create).toHaveBeenCalledTimes(1)
    expect((await uploadPhoto({ description: 'Cambio inesperado' })).status).toBe(409)
  })
  it('protege imagen y miniatura con sesión y pertenencia a la orden', async () => {
    const path = '/orders/order-1/photos/photo-1/thumbnail'
    expect((await request(path, { auth: null })).status).toBe(401)
    db.orderPhoto.findUnique.mockResolvedValue({ orderId: 'otra-orden', thumbnail: Buffer.from('foto') })
    expect((await request(path)).status).toBe(404)
    db.order.findUnique.mockResolvedValue(order({ deletedAt: new Date() }))
    expect((await request(path)).status).toBe(404)
  })
  it('el administrador elimina fotos ajenas y recepción no puede eliminar una foto ajena', async () => {
    db.orderPhoto.findUnique.mockResolvedValue({ orderId: 'order-1' })
    user.role = 'recepcion'
    expect((await request('/orders/order-1/photos/photo-1', { method: 'DELETE' })).status).toBe(403)
    user.role = 'admin'
    expect((await request('/orders/order-1/photos/photo-1', { method: 'DELETE' })).status).toBe(200)
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'delete', table: 'order_photos' }) }))
  })
  it.each(['recepcion', 'tecnico'])('%s puede eliminar su propia foto y deja auditoría', async role => {
    user.role = role
    db.orderPhoto.findUnique.mockResolvedValue({ orderId: 'order-1', by: user.id })
    expect((await request('/orders/order-1/photos/photo-1', { method: 'DELETE' })).status).toBe(200)
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'delete', table: 'order_photos' }) }))
  })
  it.each(['admin', 'recepcion'])('%s devuelve un presupuesto a revisión conservando técnico e importes e invalidando la aprobación anterior', async role => {
    user.role = role
    for (const fields of [{ diagnosisType: 'revision', price: 0, notified: false, confirmed: false }, { diagnosisType: 'visible', price: 45000, notified: true, confirmed: true }]) {
      db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', assignedTo: 'tech', fix: 'Módulo', advance: 5000, isSimpleService: true, isExternal: true, ...fields }))
      expect((await post('/orders/order-1/status', { status: 'en_revision' })).status).toBe(200)
      const data = db.order.update.mock.calls.at(-1)[0].data
      expect(data).toMatchObject({ status: 'en_revision', isSimpleService: false, isExternal: false, notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null })
      for (const key of ['assignedTo', 'acceptedAt', 'fix', 'price', 'advance', 'repairedBy']) expect(data).not.toHaveProperty(key)
      expect(data.history.create.note).toContain('Devuelto a revisión')
      expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ assignedTo: 'tech', price: fields.price, notified: fields.notified, confirmed: fields.confirmed, fix: 'Módulo' })
    }
  })
  it('protege la vuelta de presupuesto a revisión por perfil, técnico asignado y cambios simultáneos', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', assignedTo: user.id }))
    user.role = 'tecnico'
    expect((await post('/orders/order-1/status', { status: 'en_revision' })).status).toBe(403)
    user.role = 'admin'
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', assignedTo: null }))
    expect((await post('/orders/order-1/status', { status: 'en_revision' })).status).toBe(400)
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', assignedTo: 'tech' }))
    expect((await post('/orders/order-1/status', { status: 'en_revision', assignedTo: 'other' })).status).toBe(400)
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/status', { status: 'en_revision' })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('solo administración puede explorar o cambiar la carpeta de respaldos', async () => {
    for (const route of ['/backups/destination', '/backups/folders']) {
      expect((await request(route, { auth: null })).status).toBe(401)
      for (const role of ['recepcion', 'tecnico']) { user.role = role; expect((await request(route)).status).toBe(403) }
    }
    expect((await request('/backups/destination', { method: 'PUT', body: { directory: 'C:\\Drive' }, auth: null })).status).toBe(401)
    expect((await put('/backups/destination', { directory: 'C:\\Drive' })).status).toBe(403)
    expect(db.config.upsert).not.toHaveBeenCalled()
  })
  it('guarda un destino validado con auditoría y rechaza rutas relativas', async () => {
    expect((await put('/backups/destination', { directory: '../carpeta' })).status).toBe(400)
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'service-backup-api-'))
    try {
      const result = await put('/backups/destination', { directory })
      expect(result.status).toBe(200)
      expect(result.body.destination).toBe(path.join(await fs.realpath(directory), 'ServiceCenter'))
      expect(db.config.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'backup-destination' }, update: { value: { directory: await fs.realpath(directory) } } }))
      expect(db.auditLog.create).toHaveBeenCalled()
    } finally {
      expect(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep)).toBe(true)
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
  it('imprime solo la orden si se desactiva la etiqueta y valida el booleano antes de imprimir', async () => {
    db.config.findUnique.mockResolvedValue(null)
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-orden'))
    printPdf.mockResolvedValue({ ok: true })
    expect((await post('/orders/order-1/print', { includeLabel: false })).status).toBe(200)
    expect(printPdf).toHaveBeenCalledTimes(1)
    expect(sendLabel).not.toHaveBeenCalled()
    printPdf.mockClear(); htmlToPdf.mockClear()
    for (const includeLabel of ['false', null, 0]) expect((await post('/orders/order-1/print', { includeLabel })).status).toBe(400)
    expect(printPdf).not.toHaveBeenCalled()
    expect(htmlToPdf).not.toHaveBeenCalled()
  })
  it('carga un equipo anterior como terminado con saldo cero y sin atribuir reparaciones ni cobros anteriores', async () => {
    db.customer.findUnique.mockResolvedValue({ id: 'customer-1', fullName: 'Ana', phone: '1155550000' })
    db.orderCounter.upsert.mockResolvedValue({ value: 13 })
    db.order.create.mockImplementation(async ({ data }) => ({ ...order(), ...data, history: [] }))
    const result = await post('/orders', { customerId: 'customer-1', isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0, previousReceivedOn: '2020-02-29', previousOrderNumber: 'Papel 199' })
    expect(result.status).toBe(200)
    const data = db.order.create.mock.calls[0][0].data
    expect(data).toMatchObject({ orderNumber: 'OS0013', isLegacy: true, status: 'terminado', price: 0, advance: 0, diagnosisType: 'visible', previousReceivedOn: '2020-02-29', previousOrderNumber: 'Papel 199', receivedBy: user.id, createdAt: expect.any(Date) })
    for (const key of ['assignedTo', 'repairedBy', 'acceptedAt', 'deliveredAt', 'notifiedAt']) expect(data[key]).toBeFalsy()
    expect(data.history.create).toMatchObject({ status: 'terminado', at: expect.any(Date), by: user.id, note: expect.stringContaining('Equipo anterior') })
    expect(db.$transaction).toHaveBeenCalled()
  })
  it('rechaza mezclas de modos, importes inválidos, metadatos y cambios de origen', async () => {
    db.customer.findUnique.mockResolvedValue({ id: 'customer-1', fullName: 'Ana', phone: '1155550000' })
    const legacy = { customerId: 'customer-1', isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0 }
    for (const patch of [{ isLegacy: 'true' }, { advance: 10 }, { isSimpleService: true }, { isExternal: true }, { price: -1 }, { price: '' }, { previousReceivedOn: '2021-02-29' }]) expect((await post('/orders', { ...legacy, ...patch })).status).toBe(400)
    expect((await put('/orders/order-1', { isLegacy: true })).status).toBe(400)
    expect(db.order.create).not.toHaveBeenCalled()
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('recepción edita datos mínimos, trabajo y saldo de un equipo anterior con control de versión', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ isLegacy: true, status: 'terminado', deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0, advance: 0, customer: { fullName: 'Ana', phone: '1155550000' }, previousReceivedOn: null, previousOrderNumber: null }))
    const result = await put('/orders/order-1', { fix: 'Módulo', price: 2000, previousOrderNumber: 'Papel 199', expected: { price: 0, fix: 'Limpieza', previousOrderNumber: null, status: 'terminado' } })
    expect(result.status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({ fix: 'Módulo', price: 2000, previousOrderNumber: 'Papel 199' })
  })
  it('el acceso usa el perfil y la contraseña, sin correo', async () => {
    expect((await post('/auth/login', { email: user.email, password })).status).toBe(400)
    const login = await post('/auth/login', { profileId: user.id, password })
    expect(login.status).toBe(200)
    expect(login.body.user).not.toHaveProperty('email')
  })
  it('guarda condiciones con mayúscula inicial y conserva las siglas', async () => {
    expect((await put('/orders/order-1', { conditions: 'No Se Pudo Probar Funciones Básicas, SIN BANDEJA SIM' })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data.conditions).toBe('No se pudo probar funciones básicas, Sin bandeja SIM')
    expect((await put('/catalog/lists', { conditions: ['No Se Pudo Probar Funciones Básicas', 'no se pudo probar funciones básicas'] })).status).toBe(200)
    expect(db.catalogCondition.createMany).toHaveBeenCalledWith({ data: [{ name: 'No se pudo probar funciones básicas' }] })
  })
  it('registra los cambios del formulario completo y protege los secretos de acceso', async () => {
    db.order.findUnique.mockResolvedValue(order({ brand: 'Samsung', model: 'A15', accessories: 'Funda', advance: 100, pin: '1111', noPin: false, pattern: [0, 1, 2] }))
    expect((await put('/orders/order-1', { brand: 'Motorola', model: 'G20', accessories: 'Cargador', advance: 500, pin: '4321', expected: { brand: 'Samsung', model: 'A15', accessories: 'Funda', advance: 100, pin: '1111' } })).status).toBe(200)
    const history = db.order.update.mock.calls[0][0].data.history.create
    const note = history.map((entry) => entry.note).join(' ')
    for (const change of ['Marca: Samsung → Motorola', 'Modelo: A15 → G20', 'Accesorios: Funda → Cargador', 'Seña: 100 → 500', 'PIN / contraseña actualizado']) expect(note).toContain(change)
    for (const entry of history) expect(entry).toMatchObject({ at: expect.any(Date), by: user.id })
    expect(note).not.toContain('1111')
    expect(note).not.toContain('4321')
  })
  it('guarda cambios del cliente y la orden en la misma transacción e historial', async () => {
    db.customer.findUnique.mockResolvedValue({ id: 'customer-1', fullName: 'Ana', dni: '30123456', phone: '1100000001', phone2: '', phone3: '', email: '', address: 'Calle 123', deletedAt: null })
    db.order.findUnique.mockResolvedValue(order({ model: 'A15' }))
    expect((await put('/orders/order-1', { model: 'A16', customer: { phone: '1100000002', dni: '30123457' }, expected: { model: 'A15' }, expectedCustomer: { phone: '1100000001', dni: '30123456' } })).status).toBe(200)
    expect(db.$transaction).toHaveBeenCalledTimes(1)
    expect(db.customer.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phone: '1100000002' }) }))
    expect(db.customer.create).not.toHaveBeenCalled()
    const note = db.order.update.mock.calls[0][0].data.history.create.map((entry) => entry.note).join(' ')
    expect(note).toContain('Teléfono: 1100000001 → 1100000002')
    expect(note).toContain('Modelo: A15 → A16')
  })
  it('rechaza un conflicto de cliente antes de aplicar la edición de la orden', async () => {
    db.customer.findUnique.mockResolvedValue({ id: 'customer-1', fullName: 'Ana', dni: '30123456', phone: '1199999999' })
    expect((await put('/orders/order-1', { model: 'A16', customer: { phone: '1100000002' }, expectedCustomer: { phone: '1100000001' } })).status).toBe(409)
    expect(db.customer.updateMany).not.toHaveBeenCalled()
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('crea el nuevo cliente y conserva la identidad de la orden al reasignarla', async () => {
    expect((await put('/orders/order-1', { customerId: null, customer: { fullName: 'Nuevo Cliente', dni: '32123456', phone: '1100000001', address: 'Calle 123' }, expected: { customerId: 'customer-1' } })).status).toBe(200)
    const customerId = db.customer.create.mock.calls[0][0].data.id
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'order-1' }, data: expect.objectContaining({ customerId }) }))
    expect(db.order.create).not.toHaveBeenCalled()
  })
  it('protege las ediciones de cliente, señas y servicio simple', async () => {
    user.role = 'tecnico'
    expect((await put('/orders/order-1', { customer: { fullName: 'Intruso' } })).status).toBe(403)
    expect((await put('/orders/order-1', { advance: 100 })).status).toBe(403)
    user.role = 'admin'
    expect((await put('/orders/order-1', { advance: -1 })).status).toBe(400)
    expect((await put('/orders/order-1', { isSimpleService: 'false' })).status).toBe(400)
    expect((await put('/orders/order-1', { customerId: null })).status).toBe(400)
    expect((await put('/orders/order-1', { customer: { admin: true } })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it.each(['admin', 'recepcion'])('%s cambia un ingreso de revisión a reparación con módulo y presupuesto', async (role) => {
    user.role = role
    for (const status of ['recibido', 'en_revision']) {
      db.order.findUnique.mockResolvedValue(order({ status, diagnosisType: 'revision', fix: '', price: 0, assignedTo: status === 'en_revision' ? 'other-tech' : null }))
      expect((await put('/orders/order-1', { diagnosisType: 'visible', fix: 'Módulo', price: 45000, expected: { diagnosisType: 'revision', fix: '', price: 0 } })).status).toBe(200)
      expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ diagnosisType: 'visible', fix: 'Módulo', price: 45000, history: { create: expect.arrayContaining([expect.objectContaining({ note: 'Tipo de ingreso: Reparación' })]) } }) }))
      expect(db.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status, diagnosisType: 'revision' }) }))
    }
  })
  it('valida el tipo de ingreso, el arreglo y su presupuesto al corregir una revisión', async () => {
    db.order.findUnique.mockResolvedValue(order({ diagnosisType: 'revision', fix: '', price: 0 }))
    for (const fields of [{ diagnosisType: 'otro' }, { diagnosisType: null }, { diagnosisType: 'visible', price: 100 }, { diagnosisType: 'visible', fix: 'Módulo', price: 0 }]) expect((await put('/orders/order-1', fields)).status).toBe(400)
    user.role = 'tecnico'
    expect((await put('/orders/order-1', { diagnosisType: 'visible', fix: 'Módulo', price: 45000 })).status).toBe(403)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('conserva el control de versión y quita el presupuesto al volver un ingreso a revisión', async () => {
    db.order.findUnique.mockResolvedValue(order({ diagnosisType: 'visible', fix: 'Módulo', price: 45000 }))
    expect((await put('/orders/order-1', { diagnosisType: 'revision', expected: { diagnosisType: 'visible' } })).status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    expect(data.diagnosisType).toBe('revision')
    expect(data.price).toBe(0)
    expect(data).not.toHaveProperty('status')
    expect(data.fix).toBe('')
    expect(data.history.create).toEqual(expect.arrayContaining([expect.objectContaining({ note: 'Arreglo: sin definir (anterior: Módulo)' })]))
    expect(db.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ fix: 'Módulo', price: 45000 }) }))
    db.order.update.mockClear()
    expect((await put('/orders/order-1', { diagnosisType: 'revision', expected: { diagnosisType: 'revision' } })).status).toBe(409)
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await put('/orders/order-1', { diagnosisType: 'revision' })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('recepción limpia el trabajo al cambiar a revisión aunque un cliente antiguo envíe el arreglo previo', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ diagnosisType: 'visible', fix: 'Módulo', price: 45000 }))
    expect((await put('/orders/order-1', { diagnosisType: 'revision', fix: 'Módulo', price: 45000 })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({ diagnosisType: 'revision', fix: '', price: 0 })
  })
  it('conserva el diagnóstico del técnico al editar una orden que ya era de revisión', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_revision', diagnosisType: 'revision', fix: 'Módulo', price: 45000, assignedTo: 'tech' }))
    expect((await put('/orders/order-1', { diagnosisType: 'revision', issue: 'Nota corregida' })).status).toBe(200)
    expect(db.order.update.mock.calls[0][0].data).not.toHaveProperty('fix')
  })
  it.each(['admin', 'recepcion'])('%s puede corregir la marca de servicio externo al editar el ingreso', async (role) => {
    user.role = role
    db.order.findUnique.mockResolvedValue(order({ isExternal: true }))
    expect((await put('/orders/order-1', { isExternal: false, issue: 'Dato corregido', expected: { isExternal: true } })).status).toBe(200)
    expect(db.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'recibido', isExternal: true }) }))
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      isExternal: false, issue: 'Dato corregido',
      history: { create: expect.arrayContaining([expect.objectContaining({ status: 'recibido', by: 'admin', note: 'Servicio externo desmarcado' })]) },
    }) }))
  })
  it('permite marcar un ingreso para externo y registra el cambio', async () => {
    db.order.findUnique.mockResolvedValue(order({ isExternal: false }))
    expect((await put('/orders/order-1', { isExternal: true })).status).toBe(200)
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ isExternal: true }) }))
  })
  it('protege la corrección de servicio externo ante cambios simultáneos', async () => {
    db.order.findUnique.mockResolvedValue(order({ isExternal: false }))
    expect((await put('/orders/order-1', { isExternal: false, expected: { isExternal: true } })).status).toBe(409)
    db.order.findUnique.mockResolvedValue(order({ isExternal: true }))
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await put('/orders/order-1', { isExternal: false })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('valida el perfil, el valor y el estado al editar servicio externo', async () => {
    db.order.findUnique.mockResolvedValue(order({ isExternal: true }))
    user.role = 'tecnico'
    expect((await put('/orders/order-1', { isExternal: false })).status).toBe(403)
    user.role = 'admin'
    for (const isExternal of ['false', null, 0, []]) expect((await put('/orders/order-1', { isExternal })).status).toBe(400)
    for (const status of ['en_tercero', 'entregado', 'en_reparacion']) {
      db.order.findUnique.mockResolvedValue(order({ status, isExternal: true }))
      expect((await put('/orders/order-1', { isExternal: false })).status).toBe(400)
    }
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it.each(['admin', 'recepcion'])('%s recibe del externo en recepción y decide su destino', async (role) => {
    user.role = role
    for (const status of ['recibido', 'devuelto_externo']) {
      db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', assignedTo: 'tech', externalTech: 'Laboratorio' }))
      expect((await post('/orders/order-1/status', { status })).status).toBe(200)
      expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'devuelto_externo', assignedTo: null, acceptedAt: null, externalReturnAt: expect.any(Date) }) }))
    }
    for (const status of ['terminado', 'recibido', 'en_tercero']) {
      db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', externalTech: 'Laboratorio' }))
      expect((await post('/orders/order-1/status', { status, ...(status === 'en_tercero' ? { externalTech: 'Otro laboratorio' } : {}) })).status).toBe(400)
    }
  })
  it.each(['admin', 'recepcion'])('%s devuelve un equipo listo y sin avisar a taller sin asignación', async role => {
    user.role = role
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: false, assignedTo: 'old-tech', acceptedAt: new Date(), isSimpleService: true, isExternal: true, price: 15000, advance: 5000 }))
    expect((await post('/orders/order-1/status', { status: 'recibido' })).status).toBe(200)
    expect(db.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'terminado', assignedTo: 'old-tech', notified: false }) }))
    const { data } = db.order.update.mock.calls.at(-1)[0]
    expect(data).toMatchObject({ status: 'recibido', assignedTo: null, acceptedAt: null, isSimpleService: false, isExternal: false, notified: false, notifiedAt: null, notifiedBy: null, history: { create: { note: 'Devuelto al taller sin técnico asignado' } } })
    for (const key of ['price', 'advance', 'repairedBy', 'notes', 'spareParts']) expect(data).not.toHaveProperty(key)
  })
  it('reserva la devolución de listos a recepción y exige desmarcar un aviso previo', async () => {
    user.role = 'tecnico'
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', assignedTo: user.id, notified: false }))
    expect((await post('/orders/order-1/status', { status: 'recibido' })).status).toBe(403)
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: true }))
    expect((await post('/orders/order-1/status', { status: 'recibido' })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('un aviso simultáneo impide devolver un equipo como si aún no estuviera avisado', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: false }))
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/status', { status: 'recibido' })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('un cambio de estado simultáneo impide guardar un aviso sobre el estado anterior', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: false }))
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await post('/orders/order-1/notified', { notified: true })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('impide al técnico tomar o resolver un regreso pendiente de recepción', async () => {
    user.role = 'tecnico'
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo' }))
    for (const status of ['recibido', 'terminado', 'en_tercero']) expect((await post('/orders/order-1/status', { status, externalTech: 'Laboratorio' })).status).toBe(403)
    expect((await post('/orders/order-1/assign', { userId: user.id })).status).toBe(403)
  })
  it('permite a recepción definir el trabajo y registrar la respuesta del externo', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'devuelto_externo', diagnosisType: 'revision', fix: '' }))
    expect((await put('/orders/order-1', { fix: 'Módulo', note: 'El externo cambió el módulo' })).status).toBe(200)
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fix: 'Módulo' }) }))
  })
  it('conserva la cancelación explícita de un envío marcado por error', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_tercero', externalTech: 'Laboratorio' }))
    expect((await post('/orders/order-1/status', { status: 'recibido', cancelExternal: true })).status).toBe(200)
    const { data } = db.order.update.mock.calls.at(-1)[0]
    expect(data.status).toBe('recibido')
    expect(data.externalReturnAt).toBeNull()
    expect(data.history.create.note).toBe('Envío a técnico externo cancelado')
  })
  it.each(['admin', 'recepcion'])('%s deriva a externo un equipo del taller', async (role) => {
    user.role = role
    for (const status of ['en_revision', 'en_reparacion', 'falta_repuestos']) {
      db.order.findUnique.mockResolvedValue(order({ status, assignedTo: 'tech', acceptedAt: new Date() }))
      expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Externo de prueba' })).status).toBe(200)
      expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'en_tercero', externalTech: 'Externo de prueba', externalSentAt: expect.any(Date), assignedTo: null, acceptedAt: null }) }))
    }
  })
  it('la derivación pendiente a externo también quita al técnico interno aunque el pedido incluya una asignación', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_reparacion', assignedTo: 'tech', acceptedAt: new Date() }))
    db.user.findFirst.mockResolvedValue({ id: 'tech', role: 'tecnico', active: true })
    expect((await post('/orders/order-1/status', { status: 'en_tercero', assignedTo: 'tech' })).status).toBe(200)
    const data = db.order.update.mock.calls.at(-1)[0].data
    expect(data).toMatchObject({ status: 'en_tercero', assignedTo: null, acceptedAt: null, externalTech: '', externalSentAt: null })
    expect(db.order.updateMany.mock.calls.at(-1)[0].where).toMatchObject({ assignedTo: 'tech' })
    expect(data.history.create).toMatchObject({ status: 'en_tercero', by: user.id, note: expect.stringContaining('externo') })
  })
  it('rechaza datos de externo inválidos y conserva los permisos del taller', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_reparacion', assignedTo: 'tech' }))
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 123 })).status).toBe(400)
    user.role = 'tecnico'
    expect((await post('/orders/order-1/status', { status: 'en_tercero', externalTech: 'Externo de prueba' })).status).toBe(403)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it.each(['admin', 'recepcion'])('%s genera e imprime la plantilla con los términos vigentes', async (role) => {
    user.role = role
    db.config.findUnique.mockResolvedValue({ value: { terms: ['Condiciones del local'] } })
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-plantilla'))
    printPdf.mockResolvedValue({ ok: true })
    const result = await request('/order-template/pdf')
    expect(result.status).toBe(200)
    expect(result.body).toBe('%PDF-plantilla')
    expect(result.headers.get('content-disposition')).toContain('orden-plantilla.pdf')
    expect(htmlToPdf.mock.calls[0][0].includes('<div class="order-num">&nbsp;</div>')).toBe(true)
    expect(htmlToPdf.mock.calls[0][0].includes('Condiciones del local')).toBe(true)
    expect((await post('/order-template/print', { printer: 'Mostrador A4' })).body).toEqual({ ok: true, status: 'submitted' })
    expect(printPdf).toHaveBeenCalledWith(Buffer.from('%PDF-plantilla'), 'Mostrador A4', { copies: 2 })
    expect(sendLabel).not.toHaveBeenCalled()
    expect(db.order.findUnique).not.toHaveBeenCalled()
    expect(db.customer.findUnique).not.toHaveBeenCalled()
    expect(db.order.create).not.toHaveBeenCalled()
  })
  it('protege la plantilla con los permisos de impresión', async () => {
    expect((await request('/order-template/pdf', { auth: null })).status).toBe(401)
    expect((await request('/order-template/print', { method: 'POST', body: {}, auth: null })).status).toBe(401)
    user.role = 'tecnico'
    expect((await request('/order-template/pdf')).status).toBe(403)
    expect((await post('/order-template/print', {})).status).toBe(403)
    expect(htmlToPdf).not.toHaveBeenCalled()
    expect(printPdf).not.toHaveBeenCalled()
  })
  it('informa un fallo de la impresora al imprimir una plantilla', async () => {
    db.config.findUnique.mockResolvedValue(null)
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-plantilla'))
    printPdf.mockResolvedValue({ ok: false, error: 'Impresora sin conexión' })
    const result = await post('/order-template/print', {})
    expect(result.status).toBe(502)
    expect(result.body.error).toBe('Impresora sin conexión')
  })
  it('los mismos handlers siguen generando e imprimiendo órdenes cargadas', async () => {
    db.config.findUnique.mockResolvedValue(null)
    db.customer.findUnique.mockResolvedValue({ fullName: 'Ana Pérez' })
    db.user.findMany.mockResolvedValue([])
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-orden'))
    printPdf.mockResolvedValue({ ok: true })
    const result = await request('/orders/order-1/pdf')
    expect(result.status).toBe(200)
    expect(result.headers.get('content-disposition')).toContain('orden-OS0001.pdf')
    const html = htmlToPdf.mock.calls[0][0]
    expect(html.includes('OS0001')).toBe(true)
    expect(html.includes('Ana Pérez')).toBe(true)
    expect(html.includes('class="page blank"')).toBe(false)
    expect((await post('/orders/order-1/print', {})).body).toEqual({ ok: true, status: 'submitted' })
    expect(printPdf).toHaveBeenCalledWith(Buffer.from('%PDF-orden'), null, { copies: 2 })
    expect(sendLabel).toHaveBeenCalledTimes(1)
    expect(sendLabel).toHaveBeenCalledWith(expect.objectContaining({ id: 'order-1' }), expect.objectContaining({ fullName: 'Ana Pérez' }), expect.any(Object))
  })
  it.each(['/orders/order-1/print', '/order-template/print'])('envía la cantidad elegida de copias en %s', async (path) => {
    db.config.findUnique.mockResolvedValue(null)
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-orden'))
    printPdf.mockResolvedValue({ ok: true })
    expect((await post(path, { copies: 3 })).status).toBe(200)
    expect(printPdf).toHaveBeenCalledWith(Buffer.from('%PDF-orden'), null, { copies: 3 })
    expect(sendLabel).toHaveBeenCalledTimes(path.includes('/orders/') ? 1 : 0)
  })
  it.each([0, -1, 1.5, 100, '2', null, true])('rechaza copias inválidas antes de imprimir (%j)', async (copies) => {
    expect((await post('/orders/order-1/print', { copies })).status).toBe(400)
    expect(printPdf).not.toHaveBeenCalled()
    expect(sendLabel).not.toHaveBeenCalled()
    expect(htmlToPdf).not.toHaveBeenCalled()
  })
  it('no envía la etiqueta si falla la impresión de la orden', async () => {
    db.config.findUnique.mockResolvedValue(null)
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-orden'))
    printPdf.mockResolvedValue({ ok: false, error: 'Cola A4 sin conexión' })
    expect((await post('/orders/order-1/print', { copies: 2 })).status).toBe(502)
    expect(sendLabel).not.toHaveBeenCalled()
  })
  it.each([false, true])('confirma la orden enviada aunque falle su etiqueta (excepción: %j)', async (throws) => {
    db.config.findUnique.mockResolvedValue(null)
    htmlToPdf.mockResolvedValue(Buffer.from('%PDF-orden'))
    printPdf.mockResolvedValue({ ok: true })
    if (throws) sendLabel.mockRejectedValue(new Error('Fallo del componente'))
    else sendLabel.mockResolvedValue({ ok: false, error: 'Etiquetadora sin conexión' })
    const result = await post('/orders/order-1/print', { copies: 2 })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ ok: true, status: 'submitted', labelError: expect.any(String) })
    expect(printPdf).toHaveBeenCalledTimes(1)
    expect(sendLabel).toHaveBeenCalledTimes(1)
  })
  it.each([null, order({ deletedAt: new Date() })])('rechaza imprimir una orden inexistente o eliminada (%j)', async (value) => {
    db.order.findUnique.mockResolvedValue(value)
    expect((await request('/orders/order-1/pdf')).status).toBe(404)
    expect((await post('/orders/order-1/print', {})).status).toBe(404)
    expect(htmlToPdf).not.toHaveBeenCalled()
    expect(printPdf).not.toHaveBeenCalled()
  })
  it('rechaza el ingreso sin teléfono cuando no se eligió comunicación presencial', async () => {
    db.customer.findUnique.mockResolvedValue({ id: 'customer-1', fullName: 'Ana', dni: '30123456', address: 'Calle 123', phone: '', phone2: '', phone3: '' })
    const result = await post('/orders', { customerId: 'customer-1', deviceType: 'Celular', brand: 'Samsung', model: 'A15', noPin: true, diagnosisType: 'revision', conditions: 'Sin observaciones', accessories: 'Sin accesorios', issue: 'Revisar carga' })
    expect(result.status).toBe(400)
    expect(result.body.error).toMatch(/teléfono/)
    expect(db.$transaction).not.toHaveBeenCalled()
  })
  it.each([undefined, 'Conector con humedad'])('guarda el diagnóstico y sus notas opcionales por separado (%j)', async (note) => {
    user.role = 'tecnico'
    db.order.findUnique.mockResolvedValue(order({ status: 'en_revision', diagnosisType: 'revision', assignedTo: user.id, fix: '' }))
    const result = await put('/orders/order-1', { fix: 'Módulo, Batería', ...(note ? { note } : {}), expected: { fix: '' } })
    expect(result.status).toBe(200)
    const data = db.order.update.mock.calls[0][0].data
    expect(data.fix).toBe('Módulo, Batería')
    if (note) expect(data.notes.create).toEqual([{ by: user.id, byName: user.name, text: note }])
    else expect(data.notes.create).toBeUndefined()
  })
  it('el cambio de trabajo vuelve a presupuesto dentro de la misma transacción', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'en_reparacion', price: 45000, confirmed: true, notified: true }))
    expect((await put('/orders/order-1', { fix: 'Carga', expected: { fix: 'Limpieza' }, sendToBudget: true })).status).toBe(200)
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fix: 'Carga', status: 'presupuesto', confirmed: false, notified: false }) }))
  })
  it('un técnico no toma trabajos ajenos ni acepta en nombre de otro', async () => {
    user.role = 'tecnico'
    db.order.findUnique.mockResolvedValue(order({ assignedTo: 'other', status: 'en_revision' }))
    expect((await post('/orders/order-1/status', { status: 'presupuesto', assignedTo: user.id })).status).toBe(403)
    expect((await post('/orders/order-1/assign', { userId: user.id, accept: true })).status).toBe(403)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('registra rechazo sin entregar y conserva presupuesto y seña', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 45000, advance: 5000, notified: true }))
    const result = await post('/orders/order-1/status', { status: 'presupuesto_rechazado', rejectedCharge: 0 })
    expect(result.status).toBe(200)
    const data = db.order.update.mock.calls.at(-1)[0].data
    expect(data).toMatchObject({ status: 'presupuesto_rechazado', rejectedCharge: 0, rejectedBy: 'admin' })
    expect(data.rejectedAt).toBeInstanceOf(Date)
    expect(data).not.toHaveProperty('price')
    expect(data).not.toHaveProperty('advance')
    expect(data).not.toHaveProperty('deliveredAt')
  })
  it('rechaza importes vacíos, negativos y permisos del técnico', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 45000, notified: true }))
    for (const value of [undefined, null, '', -1, 'abc', true, []]) expect((await post('/orders/order-1/status', { status: 'presupuesto_rechazado', rejectedCharge: value })).status).toBe(400)
    user.role = 'tecnico'
    expect((await post('/orders/order-1/status', { status: 'presupuesto_rechazado', rejectedCharge: 0 })).status).toBe(403)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('conserva el presupuesto original después del rechazo', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto_rechazado', price: 45000, rejectedAt: new Date(), rejectedCharge: 3500 }))
    expect((await put('/orders/order-1', { price: 0 })).status).toBe(400)
    expect((await put('/orders/order-1', { fix: 'Otro trabajo' })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('protege los borradores ante una versión distinta y conflictos transaccionales', async () => {
    expect((await put('/orders/order-1', { fix: 'Nuevo', expected: { fix: 'Anterior' } })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
    db.order.updateMany.mockResolvedValue({ count: 0 })
    expect((await put('/orders/order-1', { fix: 'Nuevo', expected: { fix: 'Limpieza' } })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('el cliente anterior debe actualizarse para registrar cantidades de repuestos', async () => {
    user.role = 'recepcion'
    db.order.findUnique.mockResolvedValue(order({ status: 'falta_repuestos', spareParts: [{ id: 'part-1', by: 'tech', status: 'necesario' }] }))
    expect((await put('/orders/order-1', { editSparePart: { id: 'part-1', status: 'pedido' } })).status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('solo administradores pueden configurar impresoras o enviar pruebas', async () => {
    user.role = 'tecnico'
    expect((await request('/printing/config')).status).toBe(403)
    expect((await put('/printing/config', {})).status).toBe(403)
    expect((await post('/printing/test', { kind: 'order' })).status).toBe(403)
  })
  it('bloquea el acceso sin sesión y no filtra hashes', async () => {
    const result = await request('/orders/order-1', { auth: null })
    expect(result.status).toBe(401)
    const login = await post('/auth/login', { profileId: user.id, password })
    expect(login.body.user).not.toHaveProperty('password')
  })
  it('exige cambiar la contraseña inicial también desde la API', async () => {
    user.password = bcrypt.hashSync('admin123', 4)
    token = (await post('/auth/login', { profileId: user.id, password: 'admin123' })).body.token
    expect((await request('/orders/order-1')).status).toBe(403)
    const changed = await post('/auth/change-password', { currentPassword: 'admin123', newPassword: password })
    expect(changed.status).toBe(200)
    expect(changed.body.token).toBeTypeOf('string')
    expect((await request('/orders/order-1')).status).toBe(401)
    token = changed.body.token
    expect((await request('/orders/order-1')).status).toBe(200)
  })
  it('permite crear varios usuarios sin email', async () => {
    const fields = { name: 'Recepción', password, role: 'recepcion' }
    expect((await post('/users', fields)).status).toBe(200)
    expect((await post('/users', fields)).status).toBe(200)
    for (const [args] of db.user.create.mock.calls) expect(args.data).not.toHaveProperty('email')
  })
  it('edita el nombre del perfil sin cambiar su contraseña ni exponerla', async () => {
    const result = await put('/users/admin', { name: 'nuevo nombre' })
    expect(result.status).toBe(200)
    expect(result.body.user).toMatchObject({ id: 'admin', name: 'Nuevo Nombre' })
    expect(result.body.user).not.toHaveProperty('password')
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'admin' }, data: { name: 'Nuevo Nombre' } })
    expect(db.auditLog.create.mock.calls.at(-1)[0].data.details).toContain('Admin → Nuevo Nombre')
  })
  it('cambia la contraseña del perfil e invalida las sesiones anteriores', async () => {
    const result = await put('/users/admin', { password: 'Profile-updated-2026' })
    expect(result.status).toBe(200)
    expect(await bcrypt.compare('Profile-updated-2026', user.password)).toBe(true)
    expect(JSON.stringify(result.body)).not.toContain('Profile-updated-2026')
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain('Profile-updated-2026')
    expect((await put('/users/admin', { name: 'Otro' })).status).toBe(401)
    const renewed = await post('/auth/login', { profileId: 'admin', password: 'Profile-updated-2026' })
    expect((await request('/users/admin', { method: 'PUT', body: { name: '' }, auth: renewed.body.token })).status).toBe(400)
  })
  it('protege la edición de perfiles por rol y valida nombres y contraseñas', async () => {
    user.role = 'recepcion'
    expect((await put('/users/admin', { name: 'Otro' })).status).toBe(403)
    user.role = 'admin'
    for (const body of [{ name: '' }, { name: 123 }, { password: '' }, { password: 'corta' }, { password: 'admin123' }, { role: 'admin' }]) expect((await put('/users/admin', body)).status).toBe(400)
    expect(db.user.update).not.toHaveBeenCalled()
  })
  it('los técnicos no pueden administrar usuarios o registrar retiros', async () => {
    user.role = 'tecnico'
    expect((await post('/users', { name: 'Otro', password, role: 'admin' })).status).toBe(403)
    expect((await post('/orders/order-1/pickup', { pickupBy: 'client' })).status).toBe(403)
  })
  it('editar un arreglo utiliza el cliente de catálogo correcto', async () => {
    const result = await put('/orders/order-1', { fix: 'Cambio de batería' })
    expect(result.status).toBe(200)
    expect(db.catalogFix.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { name: 'Batería' } }))
  })
  it('reutiliza el arreglo existente al escribir variantes sin acento o en mayúsculas', async () => {
    db.catalogFix.findMany.mockResolvedValue([{ name: 'Módulo', usage: 5 }])
    expect((await put('/orders/order-1', { fix: 'MODULO, módulo, Cambio de modulo' })).status).toBe(200)
    expect(db.catalogFix.upsert).toHaveBeenCalledTimes(1)
    expect(db.catalogFix.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { name: 'Módulo' }, update: { usage: { increment: 1 } } }))
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fix: 'Modulo' }) }))
    expect(db.$queryRaw).toHaveBeenCalled()
  })
  it('guarda las listas de arreglos sin duplicados aunque la API reciba acentos y mayúsculas diferentes', async () => {
    const result = await put('/catalog/lists', { fixes: ['Cambio de módulo', 'MODULO', 'MÓDULO', 'Batería', 'BATERIA'] })
    expect(result.status).toBe(200)
    expect(db.catalogFix.createMany).toHaveBeenCalledWith({ data: [{ name: 'Módulo' }, { name: 'Batería' }] })
  })
  it('cambiar un presupuesto exige volver a avisar y aprobar', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'presupuesto', price: 1000, confirmed: true, notified: true }))
    expect((await put('/orders/order-1', { price: 2000 })).status).toBe(200)
    expect(db.order.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ confirmed: false, notified: false }) }))
  })
  it('rechaza mezclar cambios de notas con el antiguo formato de repuestos', async () => {
    db.order.findUnique.mockResolvedValue(order({
      notes: [{ id: 'note-1', by: 'admin', text: 'Anterior' }], spareParts: [{ id: 'part-1', by: 'admin', name: 'Batería' }],
    }))
    const result = await put('/orders/order-1', {
      note: 'Nueva nota', editNote: { id: 'note-1', text: 'Corregida' },
      addSparePart: { name: 'Pantalla', quantity: 1 }, editSparePart: { id: 'part-1', status: 'pedido' },
    })
    expect(result.status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('entrega y datos de retiro se guardan en la misma transacción', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: true }))
    const pickup = { pickupBy: 'third', pickupName: 'Persona Autorizada', pickupDni: '30123456' }
    expect((await post('/orders/order-1/status', { status: 'entregado', pickup })).status).toBe(200)
    expect(db.$transaction).toHaveBeenCalled()
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      status: 'entregado', ...pickup, deliveredAt: expect.any(Date),
    }) }))
  })
  it('un retiro inválido no modifica la orden', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'terminado', notified: true }))
    const result = await post('/orders/order-1/status', { status: 'entregado', pickup: { pickupBy: 'third', pickupName: 'Persona', pickupDni: 'abc' } })
    expect(result.status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('reingresar por garantía limpia la entrega y aprobación anteriores', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'entregado' }))
    expect((await post('/orders/order-1/status', { status: 'recibido' })).status).toBe(200)
    expect(db.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      warrantyReturn: true, deliveredAt: null, deliveredBy: null, pickupBy: '', notified: false, confirmed: false,
    }) }))
  })
  it('detecta transiciones concurrentes y devuelve un conflicto', async () => {
    db.order.updateMany.mockResolvedValue({ count: 0 })
    const result = await post('/orders/order-1/status', { status: 'entregado', retiro: true })
    expect(result.status).toBe(409)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('filtrar terminados sin avisar no incluye presupuestos', async () => {
    db.$queryRaw.mockResolvedValue([{ ids: [], total: 0 }])
    const result = await request('/orders?status=terminado&onlyNotNotified=1')
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ orders: [], total: 0 })
    const query = db.$queryRaw.mock.calls[0][0]
    expect(query.sql).toContain('o."status" = ?')
    expect(query.values).toEqual([false, 'terminado', 50, 0])
    expect(db.order.findMany).not.toHaveBeenCalled()
  })
  it.each([
    'sortKey=advance', 'sortKey=', 'sortKey=__proto__', 'sortKey=price&sortKey=status',
    'sortKey[]=price', 'sortKey[key]=price', 'sortDir=ASC', 'sortDir=',
    'sortDir=asc&sortDir=desc', 'sortDir[]=asc', 'sortDir[value]=asc',
  ])('rechaza ordenación inválida antes de consultar órdenes: %s', async query => {
    db.order.count.mockResolvedValue(0)
    db.order.findMany.mockResolvedValue([])
    const result = await request(`/orders?${query}`)
    expect(result.status).toBe(400)
    expect(db.order.findMany).not.toHaveBeenCalled()
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
  it('devuelve solamente la página seleccionada por la base, en el mismo orden', async () => {
    db.$queryRaw.mockResolvedValue([{ ids: ['order-2', 'order-1'], total: 125 }])
    db.order.count.mockResolvedValue(125)
    db.order.findMany.mockResolvedValue([order(), order({ id: 'order-2', orderNumber: 'OS0002' })])
    const result = await request('/orders?sortKey=price&sortDir=asc&limit=2&offset=50')
    expect(result.status).toBe(200)
    expect(result.body.total).toBe(125)
    expect(result.body.orders.map(row => row.id)).toEqual(['order-2', 'order-1'])
    expect(result.body.orders[0].customerName).toBe('Cliente')
    expect(db.order.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['order-2', 'order-1'] } }, include: expect.objectContaining({ customer: true }) }))
  })
  it('valida fechas e importes antes de escribir', async () => {
    expect((await request('/orders?to=no-es-fecha')).status).toBe(400)
    expect((await put('/orders/order-1', { price: -100 })).status).toBe(400)
    expect(db.order.update).not.toHaveBeenCalled()
  })
  it('rechazos async producen JSON y no dejan peticiones colgadas', async () => {
    db.order.findUnique.mockRejectedValue(new Error('database offline'))
    const result = await request('/orders/order-1')
    expect(result.status).toBe(500)
    expect(result.body).toEqual({ error: 'Error interno del servidor.' })
  })
})
