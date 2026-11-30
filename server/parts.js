import { createHash, randomUUID } from 'node:crypto'
import { partName, partProgress, partStatus, validPartQuantities, partHasHistory, canManageParts } from '../shared/parts.js'
import { repairKey } from '../shared/intake.js'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export function movePart(part, kind, quantity) {
  if (kind !== 'entrega' || !Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > 2147483647) fail(400, 'Cantidad o entrega de repuestos inválida.')
  const next = { ...part, handedQty: partProgress(part).handed + quantity }
  if (!validPartQuantities(next)) fail(409, 'La entrega supera lo solicitado o las cantidades cambiaron. Actualizá la lista.')
  return { handedQty: next.handedQty, status: partStatus(next) }
}

export function createPartsService({ commit, audit, orderInclude, decorateOrder }) {
  async function execute(orderId, user, action, input = {}) {
    const updated = await commit(async db => {
      await db.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
      const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude })
      if (!order || order.deletedAt) fail(404, 'Orden no encontrada.')
      const reception = ['admin', 'recepcion'].includes(user.role)
      const own = user.role === 'admin' || user.role === 'tecnico' && order.assignedTo === user.id
      if (!reception && !own) fail(403, 'Solo el técnico asignado puede gestionar sus repuestos.')
      if (!canManageParts(order)) fail(409, 'Esta orden ya no admite movimientos de repuestos.')
      const history = async note => {
        await db.order.update({ where: { id: orderId }, data: { history: { create: { status: order.status, by: user.id, note } } } })
        await audit('update', 'order-parts', orderId, user.id, note, db)
      }
      const recordMovement = async (part, movement, recipient) => {
        const data = movePart(part, movement.kind, movement.quantity)
        await db.orderSparePart.update({ where: { id: part.id }, data })
        await db.sparePartMovement.create({ data: { id: movement.id, partId: part.id, kind: movement.kind, quantity: movement.quantity, by: user.id, byName: user.name, recipientId: recipient?.id || null, recipientName: recipient?.name || null, reversesId: movement.reversesId || null } })
        return data
      }
      if (action === 'request') {
        if (!own) fail(403, 'Solo el técnico asignado puede solicitar repuestos.')
        if (!uuid(input.requestId)) fail(400, 'Identificador de solicitud inválido.')
        if (!Array.isArray(input.parts) || input.parts.length < 1 || input.parts.length > 8) fail(400, 'Elegí entre uno y ocho repuestos.')
        const parts = input.parts.map(p => ({ name: partName(p?.name), quantity: p?.quantity }))
        if (parts.some(p => !p.name || !Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 999) || new Set(parts.map(p => repairKey(p.name))).size !== parts.length) fail(400, 'Revisá los nombres y cantidades de repuestos.')
        const fingerprint = createHash('sha256').update(JSON.stringify(parts)).digest('hex')
        const previous = await db.orderPartsRequest.findUnique({ where: { id: input.requestId } })
        if (previous) {
          if (previous.orderId !== orderId || previous.userId !== user.id || previous.fingerprint !== fingerprint) fail(409, 'La solicitud ya se utilizó con otros datos.')
          return order
        }
        if (!['en_revision', 'en_reparacion', 'falta_repuestos'].includes(order.status)) fail(409, 'Iniciá la revisión o la reparación antes de solicitar repuestos.')
        const added = []
        for (const part of parts) {
          const existing = order.spareParts.find(p => !p.archived && p.handedQty !== p.quantity && repairKey(p.name) === repairKey(part.name))
          if (existing) {
            if (existing.quantity !== part.quantity) fail(409, `Ya solicitaste ${existing.name}. Editá su cantidad en la lista.`)
            continue
          }
          await db.orderSparePart.create({ data: { orderId, ...part, by: user.id, byName: user.name, status: 'necesario' } })
          added.push(`${part.name} (${part.quantity})`)
        }
        await db.orderPartsRequest.create({ data: { id: input.requestId, orderId, userId: user.id, fingerprint } })
        // En revisión la orden sigue su curso; solo se detiene la reparación ya iniciada.
        if (order.status === 'en_reparacion') {
          await db.order.update({ where: { id: orderId }, data: { status: 'falta_repuestos' } })
          order.status = 'falta_repuestos'
        }
        if (added.length) await history(`Repuestos solicitados: ${added.join(', ')}`)
      } else if (action === 'handoff') {
        if (!reception) fail(403, 'Solo recepción o administración pueden confirmar la entrega.')
        if (typeof input.recipientId !== 'string' || !Array.isArray(input.parts) || !input.parts.length || input.parts.length > 1000) fail(400, 'Entrega de repuestos inválida.')
        const parts = input.parts
        if (parts.some(p => !p || typeof p.partId !== 'string' || !uuid(p.id) || typeof p.name !== 'string' || !Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 2147483647 || !Number.isInteger(p.handedQty) || p.handedQty < 0 || p.handedQty >= p.quantity) || new Set(parts.map(p => p.partId)).size !== parts.length || new Set(parts.map(p => p.id)).size !== parts.length) fail(400, 'Revisá los repuestos de la entrega.')
        let recorded = 0
        for (const p of parts) {
          const previous = await db.sparePartMovement.findUnique({ where: { id: p.id } })
          if (!previous) continue
          if (previous.partId !== p.partId || previous.by !== user.id || previous.kind !== 'entrega' || previous.quantity !== p.quantity - p.handedQty || previous.recipientId !== input.recipientId || previous.reversesId || !order.spareParts.some(part => part.id === p.partId)) fail(409, 'La entrega ya se utilizó con otros datos.')
          recorded++
        }
        if (recorded === parts.length) return order
        if (recorded) fail(409, 'La entrega cambió. Actualizá la lista antes de confirmar.')
        if (!order.assignedTo || order.assignedTo !== input.recipientId) fail(409, 'Cambió el técnico asignado. Revisá quién recibe los repuestos.')
        const recipient = await db.user.findUnique({ where: { id: order.assignedTo } })
        if (!recipient?.active || recipient.role !== 'tecnico') fail(409, 'Asigná un técnico activo antes de registrar la entrega.')
        const pending = order.spareParts.filter(p => !p.archived && partProgress(p).pending > 0)
        if (pending.length !== parts.length || parts.some(p => !pending.some(current => current.id === p.partId && current.name === p.name && current.quantity === p.quantity && partProgress(current).handed === p.handedQty))) fail(409, 'Cambiaron los repuestos o sus cantidades. Actualizá la lista antes de confirmar.')
        for (const p of parts) await recordMovement(pending.find(part => part.id === p.partId), { id: p.id, kind: 'entrega', quantity: p.quantity - p.handedQty }, recipient)
        await history(`Repuestos entregados al técnico: ${parts.map(p => `${p.name} (${p.quantity - p.handedQty})`).join(', ')} · ${recipient.name}`)
      } else {
        const part = order.spareParts.find(p => p.id === input.partId)
        if (!part || part.archived) fail(404, 'Solicitud de repuesto no encontrada.')
        if (action === 'movement') {
          if (!reception) fail(403, 'Solo recepción o administración pueden registrar entregas al técnico.')
          if (!uuid(input.id)) fail(400, 'Identificador de movimiento inválido.')
          if (input.reversesId !== undefined && !uuid(input.reversesId) || input.recipientId !== undefined && typeof input.recipientId !== 'string') fail(400, 'Referencia de movimiento o técnico inválida.')
          if (input.kind !== 'entrega' || !Number.isInteger(input.quantity) || !input.quantity || Math.abs(input.quantity) > 2147483647) fail(400, 'Solo se registra la entrega al técnico con una cantidad válida. Actualizá la página.')
          const previous = await db.sparePartMovement.findUnique({ where: { id: input.id } })
          if (previous) {
            if (previous.partId !== part.id || previous.by !== user.id || previous.kind !== input.kind || previous.quantity !== input.quantity || (previous.recipientId || null) !== (input.recipientId || null) || (previous.reversesId || null) !== (input.reversesId || null)) fail(409, 'El movimiento ya se registró con otros datos.')
            return order
          }
          let recipient = null
          if (input.kind === 'entrega' && !input.reversesId) {
            if (!order.assignedTo || input.recipientId !== order.assignedTo) fail(409, 'Confirmá el técnico asignado antes de entregar el repuesto.')
            recipient = await db.user.findUnique({ where: { id: order.assignedTo } })
            if (!recipient?.active || recipient.role !== 'tecnico') fail(409, 'Asigná un técnico activo antes de registrar la entrega.')
          }
          if (input.reversesId) {
            const source = await db.sparePartMovement.findUnique({ where: { id: input.reversesId } })
            if (!source || source.partId !== part.id || source.reversesId || source.kind !== input.kind || source.quantity !== -input.quantity) fail(400, 'Corrección inválida. Elegí el movimiento original.')
            if (await db.sparePartMovement.findUnique({ where: { reversesId: source.id } })) fail(409, 'Ese movimiento ya fue corregido.')
          } else if (input.quantity <= 0) fail(400, 'La cantidad debe ser positiva.')
          const data = await recordMovement(part, input, recipient)
          const waitingAgain = input.reversesId && order.status === 'en_reparacion' && partProgress({ ...part, ...data }).pending > 0
          if (waitingAgain) {
            await db.order.update({ where: { id: orderId }, data: { status: 'falta_repuestos' } })
            order.status = 'falta_repuestos'
          }
          await history(`${input.reversesId ? 'Corrección · ' : ''}Entregado al técnico: ${part.name} (${input.quantity})${recipient ? ` · ${recipient.name}` : ''}${waitingAgain ? ' · La reparación vuelve a esperar repuestos' : ''}`)
        } else {
          if (!own || user.role !== 'admin' && part.by !== user.id) fail(403, 'Solo el autor asignado o administración pueden editar esta solicitud.')
          const progress = partProgress(part)
          if (progress.handed) fail(409, 'Corregí las entregas antes de editar o quitar la solicitud.')
          if (input.expected && (input.expected.name !== part.name || input.expected.quantity !== part.quantity)) fail(409, 'La solicitud cambió. Actualizá la lista antes de editarla.')
          if (action === 'remove') {
            await db.orderSparePart.update({ where: { id: part.id }, data: { archived: true } })
            await history(`Solicitud quitada: ${part.name} (${part.quantity})`)
          } else {
            let name = partName(input.name ?? part.name)
            const quantity = input.quantity ?? part.quantity
            if (!name || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) fail(400, 'Nombre o cantidad de repuesto inválido.')
            if (partHasHistory(part)) {
              if (repairKey(name) !== repairKey(part.name)) fail(409, 'Este repuesto tiene historial. Podés cambiar la cantidad o quitar la solicitud; el nombre se conserva.')
              name = part.name
            }
            if (order.spareParts.some(p => p.id !== part.id && !p.archived && p.handedQty !== p.quantity && repairKey(p.name) === repairKey(name))) fail(409, 'Ese repuesto ya tiene una solicitud pendiente.')
            await db.orderSparePart.update({ where: { id: part.id }, data: { name, quantity, status: partStatus({ ...part, quantity }) } })
            await history(`Solicitud editada: ${part.name} (${part.quantity}) → ${name} (${quantity})`)
          }
        }
      }
      return db.order.findUnique({ where: { id: orderId }, include: orderInclude })
    }, { useTransaction: true, actorId: user.id })
    return { ok: true, order: await decorateOrder(updated) }
  }
  const handler = fn => async (req, res) => {
    try { res.json(await fn(req)) }
    catch (error) { if (!error.status) throw error; res.status(error.status).json({ error: error.message }) }
  }
  function register(app, auth) {
    app.post('/api/orders/:id/parts/request', auth, handler(req => execute(req.params.id, req.user, 'request', req.body)))
    app.post('/api/orders/:id/parts/handoff', auth, handler(req => execute(req.params.id, req.user, 'handoff', req.body)))
    app.post('/api/orders/:id/parts/:partId/movements', auth, handler(req => execute(req.params.id, req.user, 'movement', { ...req.body, partId: req.params.partId })))
    app.put('/api/orders/:id/parts/:partId', auth, handler(req => execute(req.params.id, req.user, 'edit', { ...req.body, partId: req.params.partId })))
    app.delete('/api/orders/:id/parts/:partId', auth, handler(req => execute(req.params.id, req.user, 'remove', { ...req.body, partId: req.params.partId })))
  }
  const legacy = handler(async req => {
    const { addSparePart, editSparePart, deleteSparePart } = req.body
    if (Object.keys(req.body).length !== 1) fail(400, 'Guardá los repuestos por separado de los demás cambios de la orden.')
    if (addSparePart) return execute(req.params.id, req.user, 'request', { requestId: randomUUID(), parts: [{ name: addSparePart.name, quantity: Number(addSparePart.quantity ?? 1) }] })
    if (deleteSparePart) return execute(req.params.id, req.user, 'remove', { partId: deleteSparePart.id })
    if (!editSparePart) fail(400, 'Solicitud de repuestos inválida.')
    if (editSparePart.status) fail(409, 'Actualizá la página para registrar la entrega al técnico con su cantidad.')
    return execute(req.params.id, req.user, 'edit', { ...editSparePart, partId: editSparePart.id })
  })
  return { register, execute, legacy }
}
