import { describe, expect, it } from 'vitest'
import { planExternalReturn } from '../../server/external-return.js'

const away = { status: 'en_tercero', fix: 'Cuenta', price: 45000, externalTech: 'Elias', externalSentAt: new Date('2026-11-25T12:00:00Z') }
const order = { ...away, status: 'devuelto_externo', externalReturnAt: new Date('2026-11-26T12:00:00Z') }
describe('decisión de regreso externo', () => {
  it('volver al taller no permite reparar un presupuesto nuevo todavía sin aprobar', () => {
    const pending = { ...order, notified: true, confirmed: false, history: [{ status: 'presupuesto', at: new Date('2026-11-25T13:00:00Z') }] }
    const { data } = planExternalReturn(pending, { decision: 'workshop' }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', budgetDestination: 'taller', confirmed: false, notified: true, assignedTo: null })
  })
  it('rechaza clientes antiguos que intentan recibir y decidir al mismo tiempo', () => {
    expect(() => planExternalReturn(away, { decision: 'receive', repaired: true }, 'counter')).toThrow(/primero la llegada/)
  })
  it('un presupuesto nunca se procesa como retiro reparado', () => {
    expect(() => planExternalReturn(order, { decision: 'budget', repaired: true, price: 45000 }, 'counter')).toThrow(/solo corresponde/)
  })
  it('volver sin presupuesto al taller requiere revisión antes de reparar', () => {
    const { data } = planExternalReturn({ ...order, price: 0, diagnosisType: 'visible' }, { decision: 'workshop' }, 'counter')
    expect(data).toMatchObject({ status: 'recibido', diagnosisType: 'revision' })
  })
  it('registra primero la llegada neutral sin pedir un resultado ni modificar el presupuesto', () => {
    const previous = { ...away, assignedTo: 'tech', price: 65000, advance: 5000, confirmed: true, confirmedAt: new Date(), confirmedBy: 'counter', notified: true }
    const { data, note } = planExternalReturn(previous, { decision: 'receive' }, 'counter')
    expect(data).toMatchObject({ status: 'devuelto_externo', externalReturnAt: expect.any(Date), assignedTo: null, acceptedAt: null })
    for (const key of ['price', 'advance', 'fix', 'confirmed', 'confirmedAt', 'confirmedBy', 'notified']) expect(data).not.toHaveProperty(key)
    expect(note).toContain('Elias')
    expect(note).toMatch(/pendiente de decisión/i)
  })
  it('no permite resolver o dejar listo un equipo que todavía no registró su llegada', () => {
    expect(() => planExternalReturn(away, { decision: 'pickup', repaired: true }, 'counter')).toThrow(/primero.*regreso|primero.*llegada/i)
  })
  it('permite mandar a otro externo sin precio y conserva la llegada hasta confirmar una salida nueva', () => {
    const arrivedAt = new Date('2026-11-26T12:00:00Z')
    const received = { ...order, status: 'devuelto_externo', externalReturnAt: arrivedAt, confirmed: true }
    const { data } = planExternalReturn(received, { decision: 'external' }, 'counter')
    expect(data).toMatchObject({ status: 'en_tercero', price: 0, confirmed: false, notified: false, externalTech: '', externalSentAt: null, externalReturnAt: arrivedAt, assignedTo: null, budgetDestination: 'externo' })
    expect(data).not.toHaveProperty('deliveredAt')
  })
  it('volver a registrar la misma llegada neutral no cambia la fecha ni crea otra decisión', () => {
    const received = { ...order, status: 'devuelto_externo', externalReturnAt: new Date() }
    expect(planExternalReturn(received, { decision: 'receive' }, 'counter').unchanged).toBe(true)
  })
  it('el regreso de una cotización permite cargar el precio nuevo y sigue esperando aprobación', () => {
    const pending = { ...order, price: 0, confirmed: false, budgetDestination: 'externo' }
    const { data } = planExternalReturn(pending, { repaired: false, decision: 'budget', price: 65000, fix: 'Placa', budgetDestination: 'externo' }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', price: 65000, fix: 'Placa', notified: false, confirmed: false, budgetDestination: 'externo' })
    expect(data).not.toHaveProperty('externalSentAt')
  })
  it('registra un regreso reparado sin precio en Presupuestar y no lo deja listo automáticamente', () => {
    const pending = { ...order, price: 0, confirmed: false }
    const { data } = planExternalReturn(pending, { decision: 'pickup', repaired: true }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', price: 0, budgetDestination: 'retiro', notified: false, confirmed: false })
  })
  it.each([false, true])('registra el regreso físico durante un presupuesto pendiente sin aprobarlo (avisado: %s)', notified => {
    const pending = { ...order, history: [{ status: 'presupuesto', at: new Date('2026-11-25T13:00:00Z') }], confirmed: false, notified, notifiedAt: notified ? new Date('2026-01-02') : null, notifiedBy: notified ? 'counter' : null }
    const { data } = planExternalReturn(pending, { decision: 'pickup', repaired: true }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', budgetDestination: 'retiro', confirmed: false, notified, externalReturnAt: expect.any(Date) })
    expect(data.notifiedAt).toEqual(pending.notifiedAt)
  })
  it('exige elegir el resultado y la continuación', () => {
    for (const input of [{}, { repaired: 'false' }, { repaired: false }, { repaired: false, decision: 'ready' }, { decision: 'pickup', repaired: true, price: true }, { decision: 'pickup', repaired: true, price: null }, { decision: 'pickup', repaired: true, fix: {} }]) expect(() => planExternalReturn(order, input, 'counter')).toThrow()
  })
  it('reparado sin cambios queda listo, reparado con otro importe requiere aprobación para retiro', () => {
    expect(planExternalReturn(order, { decision: 'pickup', repaired: true }, 'counter').data.status).toBe('terminado')
    const { data } = planExternalReturn(order, { decision: 'pickup', repaired: true, price: 65000, fix: 'Cuenta' }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', budgetDestination: 'retiro', price: 65000, notified: false, confirmed: false })
  })
  it('no reparado crea el nuevo presupuesto sin enviar el equipo', () => {
    const { data } = planExternalReturn(order, { repaired: false, decision: 'budget', price: 65000, fix: 'Cuenta', budgetDestination: 'externo' }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto', budgetDestination: 'externo', price: 65000, assignedTo: null, notified: false, confirmed: false })
    expect(data).not.toHaveProperty('externalSentAt')
    expect(data).not.toHaveProperty('repairedBy')
    for (const patch of [{ fix: '' }, { price: -1 }, { price: 0 }, { budgetDestination: 'retiro' }, { budgetDestination: 'invalido' }]) expect(() => planExternalReturn(order, { repaired: false, decision: 'budget', price: 65000, fix: 'Cuenta', budgetDestination: 'externo', ...patch }, 'counter')).toThrow()
  })
  it('retirar sin reparar conserva presupuesto y exige cargo explícito, incluso cero', () => {
    expect(() => planExternalReturn(order, { repaired: false, decision: 'pickup' }, 'counter')).toThrow()
    const { data } = planExternalReturn(order, { repaired: false, decision: 'pickup', rejectedCharge: 0 }, 'counter')
    expect(data).toMatchObject({ status: 'presupuesto_rechazado', rejectedCharge: 0, rejectedBy: 'counter', confirmed: false })
    expect(data).not.toHaveProperty('price')
  })
  it('permite pasar al taller sin inventar importes', () => {
    const returned = { ...order, status: 'devuelto_externo', externalReturnAt: new Date('2026-11-23T12:00:00Z') }
    const { data } = planExternalReturn(returned, { repaired: false, decision: 'workshop' }, 'counter')
    expect(data).toMatchObject({ status: 'recibido', isExternal: false, isSimpleService: false, assignedTo: null, externalReturnAt: returned.externalReturnAt })
    expect(data).not.toHaveProperty('price')
  })
})
