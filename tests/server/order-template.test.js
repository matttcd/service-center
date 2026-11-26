import { describe, expect, it } from 'vitest'
import { buildOrderHtml } from '../../server/pdf/orderTemplate.js'
import { buildPickupHtml } from '../../server/pdf/pickupTemplate.js'

describe('plantilla de orden para completar a mano', () => {
  it('presenta las condiciones antiguas con mayúscula inicial en ambos comprobantes', () => {
    for (const render of [buildOrderHtml, buildPickupHtml]) {
      const html = render({ conditions: 'No se Pudo Probar Funciones Básicas, Sin Bandeja SIM' }, {})
      expect(html).toContain('No se pudo probar funciones básicas')
      expect(html).toContain('Sin bandeja SIM')
      expect(html).not.toContain('No se Pudo Probar')
    }
  })
  it('deja espacios para todos los datos y un patrón sin trazar', () => {
    const html = buildOrderHtml(null, null)
    expect(html).toContain('<div class="page">')
    expect(html).toContain('<div class="order-num">&nbsp;</div>')
    expect(html).toContain('<div class="order-date">&nbsp;</div>')
    expect(html).toContain('Marca / Modelo')
    expect(html).toContain('Sena recibida')
    expect(html.match(/<circle /g)).toHaveLength(9)
    expect(html).not.toContain('<line x1=')
    for (const text of ['Sin datos', 'Sin patron', 'Celular ·', 'El cliente no proporcionó']) expect(html).not.toContain(text)
    expect(html).toContain('Terminos y condiciones')
    expect(html).toContain('Firma')
    expect(html).toContain('<div class="signatures">')
  })

  it('mantiene las mismas etiquetas y secciones de la orden del sistema', () => {
    const template = buildOrderHtml(null, null)
    const order = buildOrderHtml({ advance: 1 }, {})
    const labels = (html) => [...html.matchAll(/<(?:h2|div class="lbl")>([^<]+)</g)].map((match) => match[1])
    expect(labels(template)).toEqual(labels(order))
    expect(template.match(/<style>([\s\S]*?)<\/style>/)[1]).toBe(order.match(/<style>([\s\S]*?)<\/style>/)[1])
    for (const extra of ['.blank', 'blank-order', 'box-shadow: inset', 'N.º __________', 'Fecha: ___/___/______']) expect(template.includes(extra)).toBe(false)
  })

  it('usa los términos configurados con la limpieza habitual', () => {
    const html = buildOrderHtml(null, null, ['Garantía <strong>vigente</strong><script>alert(1)</script>'])
    expect(html).toContain('Garantía <strong>vigente</strong>')
    expect(html).not.toContain('<script>')
  })

  it('conserva los datos y el formato de las órdenes cargadas', () => {
    const html = buildOrderHtml({ orderNumber: 'OS0042', brand: 'Samsung', model: 'A15', pin: '1234', advance: 5000 }, { fullName: 'Ana Pérez' })
    for (const text of ['OS0042', 'Samsung A15', '1234', 'Ana Pérez', 'Sena recibida']) expect(html).toContain(text)
    expect(html).not.toContain('class="page blank"')
    expect(html).not.toContain('N.º __________')
    expect(html).not.toContain('<circle ')
  })

  it.each([null, { orderNumber: 'OS0042' }])('elimina el recuadro de sello conservando las firmas y la fecha de retiro (%j)', (order) => {
    const html = buildOrderHtml(order, {})
    expect(html.includes('sig-sello')).toBe(false)
    expect(html.includes('>Sello<')).toBe(false)
    expect(html.match(/class="sig-label">Firma</g)).toHaveLength(2)
    expect(html.match(/class="sig-label">Aclaracion</g)).toHaveLength(2)
    expect(html.match(/class="sig-label">DNI</g)).toHaveLength(2)
    expect(html).toContain('Se retira en la fecha:')
  })
})
