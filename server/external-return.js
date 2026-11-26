import { normalizeRepairs } from '../shared/intake.js'
import { money } from './validation.js'
import { isExternalDispatchPending, hasPendingExternalReturn } from '../shared/order-workspace.js'

const invalid = message => { throw Object.assign(new Error(message), { status: 400 }) }

export function planExternalReturn(order, input, by) {
  if (isExternalDispatchPending(order)) invalid('Asigná el técnico externo y confirmá el envío antes de registrar un regreso.')
  if (!hasPendingExternalReturn(order)) invalid('El equipo no tiene un regreso de externo pendiente.')
  if (input.decision === 'receive') {
    if (['repaired', 'fix', 'price', 'budgetDestination', 'rejectedCharge'].some(key => input[key] !== undefined)) invalid('Registrá primero la llegada y elegí el siguiente paso después. Actualizá la página.')
    if (order.status === 'devuelto_externo' && order.externalReturnAt) return { unchanged: true }
    return {
      data: { status: 'devuelto_externo', isExternal: false, assignedTo: null, acceptedAt: null, externalReturnAt: new Date() },
      note: `Llegada registrada de ${order.externalTech || 'técnico externo'}. Pendiente de decisión de recepción.`,
    }
  }
  if (order.status !== 'devuelto_externo') invalid('Registrá primero el regreso del equipo y luego elegí el siguiente paso.')
  if (!order.externalReturnAt) invalid('Registrá primero la llegada física del equipo.')
  if (!['external', 'workshop', 'pickup', 'budget'].includes(input.decision)) invalid('Elegí el siguiente paso del equipo.')
  if (input.decision !== 'pickup' && input.repaired !== undefined && input.repaired !== false) invalid('El resultado de reparación solo corresponde a preparar el retiro.')
  if (input.decision === 'pickup' && typeof input.repaired !== 'boolean') invalid('Indicá si el equipo regresó reparado o sin reparar.')
  if (input.fix !== undefined && typeof input.fix !== 'string') invalid('El trabajo debe ser un texto.')
  if (input.price !== undefined && (!['number', 'string'].includes(typeof input.price) || String(input.price).trim() === '')) invalid('Ingresá un presupuesto válido.')
  const data = {
    isExternal: false, assignedTo: null, acceptedAt: null,
    externalReturnAt: order.externalReturnAt,
    notified: false, notifiedAt: null, notifiedBy: null,
    confirmed: false, confirmedAt: null, confirmedBy: null,
  }
  // La llegada cambia el estado, pero no convierte una cotización de este envío en un precio aceptado.
  const pendingBudget = !order.confirmed && (order.history || []).some(entry => entry.status === 'presupuesto' && (!order.externalSentAt || new Date(entry.at) >= new Date(order.externalSentAt)))
  let note = `Decisión de recepción tras la llegada de ${order.externalTech || 'técnico externo'}.`
  if (input.decision === 'pickup' && input.repaired || input.decision === 'budget') {
    note += input.repaired ? ' Equipo reparado.' : ' Equipo sin reparar.'
    const fix = normalizeRepairs(input.fix ?? order.fix)
    const price = money(input.price ?? order.price, 'El presupuesto')
    const changed = fix !== normalizeRepairs(order.fix) || price !== Number(order.price || 0)
    if (!input.repaired || changed || price <= 0) {
      if (!fix || !input.repaired && price <= 0) invalid('Indicá el trabajo y un presupuesto mayor a cero.')
      const destination = input.repaired ? 'retiro' : input.budgetDestination
      if (!input.repaired && !['taller', 'externo'].includes(destination)) invalid('Elegí si la reparación continuará en el taller o con otro externo.')
      Object.assign(data, { status: 'presupuesto', fix, price, budgetDestination: destination, isSimpleService: false })
      note += price > 0
        ? ` Nuevo presupuesto: $${Number(order.price || 0)} → $${price}. Trabajo: ${fix}. Continuación: ${destination}. Requiere nuevo aviso y aprobación.`
        : ' Reparación terminada sin presupuesto definido. Recepción debe presupuestar, avisar y registrar la aprobación antes de dejarlo listo para retirar.'
    } else if (pendingBudget) {
      Object.assign(data, { status: 'presupuesto', budgetDestination: 'retiro', notified: order.notified, notifiedAt: order.notifiedAt, notifiedBy: order.notifiedBy })
      note += ' Se conserva el presupuesto pendiente de aprobación; el equipo ya está reparado.'
    } else data.status = 'terminado'
  } else if (input.decision === 'workshop') {
    Object.assign(data, { status: pendingBudget ? 'presupuesto' : 'recibido', isSimpleService: false, budgetDestination: 'taller' })
    if (!pendingBudget && !order.price) data.diagnosisType = 'revision'
    if (pendingBudget) Object.assign(data, { notified: order.notified, notifiedAt: order.notifiedAt, notifiedBy: order.notifiedBy })
    note += pendingBudget ? ' Continuará en el taller sin técnico asignado, después de aprobar el presupuesto pendiente.' : ' Recepción lo envió al taller sin técnico asignado.'
  } else if (input.decision === 'external') {
    Object.assign(data, { status: 'en_tercero', externalTech: '', externalSentAt: null, price: 0, budgetDestination: 'externo', isSimpleService: false })
    note += ` Derivado a otro externo para revisión y presupuesto; pendiente de asignar y confirmar salida. Presupuesto anterior: $${Number(order.price || 0)} → $0. La reparación requiere aprobación del cliente.`
  } else if (input.decision === 'pickup') {
    if (!['number', 'string'].includes(typeof input.rejectedCharge) || String(input.rejectedCharge).trim() === '') invalid('Ingresá el importe de retiro, incluso si es cero.')
    Object.assign(data, { status: 'presupuesto_rechazado', rejectedCharge: money(input.rejectedCharge, 'El importe de retiro'), rejectedAt: new Date(), rejectedBy: by })
    note += ` Pendiente de retiro sin reparar. Importe de retiro: $${data.rejectedCharge}.`
  } else invalid('Elegí cómo continuar con el equipo que regresó sin reparar.')
  return { data, note }
}
