import { describe, expect, it } from 'vitest'
import { customerMatchesQuery, deviceModels, intakeError, intakeIssues, repairName, repairKey, uniqueRepairs, normalizeRepairs } from '../../shared/intake.js'
import { receptionQueue } from '../../shared/order-workspace.js'

const customer = { fullName: 'Ana Pérez', dni: '12.345.678', address: 'San Martín 123', phone: '', phone2: '11-5555-1234', phone3: '11 5555 9999' }
const order = { deviceType: 'Celular', brand: 'Samsung', model: 'A15', conditions: 'Sin observaciones', accessories: 'Sin accesorios', issue: 'No carga', noPin: true, diagnosisType: 'revision' }

describe('Ingreso real', () => {
  it('devuelve todos los problemas por campo en el orden de validación y mantiene el primer mensaje compatible', () => {
    const issues = intakeIssues({ diagnosisType: 'visible' }, {})
    expect(Object.keys(issues)).toEqual(['fullName', 'dni', 'address', 'phone', 'deviceType', 'brand', 'model', 'conditions', 'accessories', 'pin', 'issue', 'fix', 'price'])
    expect(issues).toMatchObject({ fullName: 'Ingresá el nombre del cliente.', pin: 'Ingresá la contraseña, el patrón o indicá que el cliente no dejó contraseña.', price: 'Ingresá el presupuesto del arreglo.' })
    expect(intakeError({ diagnosisType: 'visible' }, {})).toBe('Ingresá el nombre del cliente.')
    expect(intakeIssues(order, customer)).toEqual({})
  })
  it('actualiza alternativas de teléfono y acceso sin exigir campos de reparación para revisión', () => {
    expect(intakeIssues({ ...order, noPin: false }, { ...customer, phone2: '', phone3: '' })).toEqual({ phone: 'Ingresá un teléfono o marcá Sin medio de comunicación.', pin: 'Ingresá la contraseña, el patrón o indicá que el cliente no dejó contraseña.' })
    expect(intakeIssues({ ...order, noPin: false, pattern: [0, 1, 2], noContact: true }, { ...customer, phone2: '', phone3: '' })).toEqual({})
  })
  it('asocia errores de equipos anteriores al saldo y a los dos campos históricos', () => {
    expect(intakeIssues({ isLegacy: true, deviceType: 'Radio', brand: 'Sony', model: 'X', price: '', previousReceivedOn: 'ayer', previousOrderNumber: 'x'.repeat(101) }, { fullName: 'Ana', phone: '123' })).toEqual({ price: 'Ingresá un saldo pendiente válido, incluso si es cero.', previousReceivedOn: 'Ingresá una fecha anterior válida.', previousOrderNumber: 'El número de orden anterior admite hasta 100 caracteres.' })
  })
  it('carga equipos anteriores con datos mínimos y saldo cero sin relajar una orden nueva', () => {
    const legacy = { isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0 }
    const minimal = { fullName: 'Ana', phone: '1155550000' }
    expect(intakeError(legacy, minimal)).toBeNull()
    expect(intakeError({ ...legacy, isLegacy: false }, minimal)).toMatch(/DNI/)
    expect(intakeError(legacy, { ...minimal, phone: '' })).toMatch(/teléfono/)
    expect(intakeError({ ...legacy, noContact: true }, { ...minimal, phone: '' })).toBeNull()
    expect(intakeError(legacy, { ...minimal, dni: 'abc' })).toMatch(/DNI/)
    for (const price of ['', null, undefined, -1, Infinity, 'abc']) expect(intakeError({ ...legacy, price }, minimal)).toMatch(/saldo/i)
    expect(intakeError({ ...legacy, previousReceivedOn: '2020-02-29', previousOrderNumber: 'Papel 199' }, minimal)).toBeNull()
    for (const date of ['2021-02-29', '2020-13-01', '2099-01-01', 'ayer']) expect(intakeError({ ...legacy, previousReceivedOn: date }, minimal)).toMatch(/fecha/i)
    expect(intakeError({ ...legacy, previousOrderNumber: 'x'.repeat(101) }, minimal)).toMatch(/orden anterior/i)
  })
  it('exige los datos del cliente y al menos un teléfono', () => {
    expect(intakeError(order, customer)).toBeNull()
    for (const key of ['fullName', 'dni', 'address']) expect(intakeError(order, { ...customer, [key]: '' })).toBeTruthy()
    expect(intakeError(order, { ...customer, dni: 'abc' })).toMatch(/DNI/)
  })
  it('permite omitir los teléfonos solo al marcar la comunicación presencial', () => {
    const withoutPhone = { ...customer, phone: ' ', phone2: '', phone3: '' }
    expect(intakeError(order, withoutPhone)).toMatch(/teléfono/)
    expect(intakeError({ ...order, noContact: true }, withoutPhone)).toBeNull()
    for (const key of ['phone', 'phone2', 'phone3']) {
      expect(intakeError(order, { ...withoutPhone, [key]: '1155551234' })).toBeNull()
    }
  })
  it('quita el prefijo de arreglos antiguos sin alterar las descripciones personalizadas', () => {
    expect(repairName('Cambio de módulo')).toBe('Módulo')
    expect(repairName('CAMBIO DE batería')).toBe('Batería')
    expect(repairName('Pin de carga')).toBe('Pin de carga')
    expect(repairName('Revisar cambio de color')).toBe('Revisar cambio de color')
  })
  it('compara arreglos sin distinguir acentos, mayúsculas, espacios ni el prefijo antiguo', () => {
    for (const name of ['Módulo', 'MODULO', 'módulo', '  cambio DE   MÓDULO  ']) expect(repairKey(name)).toBe('modulo')
    expect(repairKey('Pin   de CARGA')).toBe(repairKey('pin de carga'))
    expect(uniqueRepairs(['Módulo', 'modulo', 'Cambio de MÓDULO', 'Batería', 'BATERIA', ''])).toEqual(['Módulo', 'Batería'])
    expect(normalizeRepairs('cambio de módulo, MODULO, batería, BATERIA')).toBe('Módulo, Batería')
  })
  it('exige los datos del equipo y permite las alternativas de acceso', () => {
    for (const key of ['deviceType', 'brand', 'model', 'conditions', 'accessories', 'issue']) {
      expect(intakeError({ ...order, [key]: '' }, customer)).toBeTruthy()
      expect(intakeError({ ...order, [key]: [] }, customer)).toBeTruthy()
    }
    expect(intakeError({ ...order, noPin: false }, customer)).toMatch(/contraseña/)
    expect(intakeError({ ...order, noPin: false, pin: '1234' }, customer)).toBeNull()
    expect(intakeError({ ...order, noPin: false, pattern: [0, 1, 2] }, customer)).toBeNull()
  })
  it('solo una reparación definida requiere trabajo y precio al ingresar', () => {
    expect(intakeError({ ...order, diagnosisType: 'visible' }, customer)).toMatch(/trabajo/)
    expect(intakeError({ ...order, diagnosisType: 'visible', fix: 'Cambio de módulo' }, customer)).toMatch(/presupuesto/)
    expect(intakeError({ ...order, diagnosisType: 'visible', fix: 'Cambio de módulo', price: 45000 }, customer)).toBeNull()
  })
  it('busca nombres, DNI con puntos y todos los teléfonos sin devolver coincidencias vacías', () => {
    for (const query of ['ana', '12.345.678', '12345678', '1155551234', '55559999']) expect(customerMatchesQuery(customer, query)).toBe(true)
    for (const query of ['', ' ', 'inexistente', '8888']) expect(customerMatchesQuery(customer, query)).toBe(false)
  })
  it('separa modelos de la misma marca por dispositivo, incluso con el mismo nombre', () => {
    const models = [{ name: 'A15', brand: 'Samsung', deviceType: 'Celular' }, { name: 'A15', brand: 'Samsung', deviceType: 'Tablet' }, { name: 'A15', brand: 'Otra', deviceType: 'Celular' }]
    expect(deviceModels(models, 'Samsung', 'Celular')).toEqual([models[0]])
    expect(deviceModels(models, 'Samsung', 'Consola')).toEqual([])
  })
  it('espera la respuesta presencial sin inventar un aviso telefónico', () => {
    expect(receptionQueue({ status: 'presupuesto', noContact: true, price: 45000 })).toBe('respuesta')
    expect(receptionQueue({ status: 'presupuesto', noContact: true, price: 0 })).toBe('presupuestar')
    expect(receptionQueue({ status: 'presupuesto', noContact: true, price: 45000, confirmed: true })).toBeNull()
    expect(receptionQueue({ status: 'terminado', noContact: true })).toBe('retiros')
    expect(receptionQueue({ status: 'terminado', noContact: false })).toBe('avisar')
  })
})
