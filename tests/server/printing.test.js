import { describe, expect, it } from 'vitest'
import { validatePrintConfig, PRINT_DEFAULTS } from '../../server/printing.js'
import { buildLabelHtml } from '../../server/pdf/labelTemplate.js'

describe('impresión nativa y etiquetas', () => {
  it('conserva colas UNC y normaliza las medidas', () => {
    const value = validatePrintConfig({ ...PRINT_DEFAULTS, orderPrinter: '\\\\mostrador\\A4', labelWidthMm: 60.04 })
    expect(value.orderPrinter).toBe('\\\\mostrador\\A4')
    expect(value.labelWidthMm).toBe(60)
  })
  it('rechaza impresoras con controles y tamaños inválidos', () => {
    for (const changes of [{ orderPrinter: 'HP\ncmd' }, { labelWidthMm: 0 }, { labelHeightMm: Infinity }, { labelFormat: 'comando' }]) {
      expect(() => validatePrintConfig({ ...PRINT_DEFAULTS, ...changes })).toThrow()
    }
  })
  it('la etiqueta usa tamaño físico y escapa el contenido del cliente', () => {
    const html = buildLabelHtml({ orderNumber: 'OS0001', brand: '<script>', model: 'A15', createdAt: '2026-10-19' }, { fullName: 'A & B' }, PRINT_DEFAULTS)
    expect(html).toContain('size: 60mm 40mm')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('A &amp; B')
    expect(html).toContain('<svg')
    expect(html).not.toContain('<script>')
  })

  it.each([
    ['revision', 'Revisión'],
    ['visible', 'Reparación'],
  ])('ordena cliente, modelo, tipo de ingreso y fecha para %s', (diagnosisType, intake) => {
    const html = buildLabelHtml({ orderNumber: 'OS0001', brand: 'Samsung', model: 'A15', diagnosisType, createdAt: '2026-11-17' }, { fullName: 'Ana Pérez' }, { labelWidthMm: 55, labelHeightMm: 44 })
    const content = html.slice(html.indexOf('<div class="label">'))
    expect(content).toMatch(new RegExp(`^<div class="label"><strong>Ana Pérez</strong><p>Samsung A15</p><p class="work">${intake}</p>`))
    expect(content).toContain('<svg')
    expect(content).toContain('OS0001')
    expect(content).toMatch(/<small>17\/11\/2026<\/small><\/div><\/html>$/)
    expect(html).toContain('size: 55mm 44mm')
  })

  it.each(['visible', 'revision'])('incluye el arreglo definido en la etiqueta aunque haya ingresado para %s', (diagnosisType) => {
    const html = buildLabelHtml({ orderNumber: 'OS0001', brand: 'Samsung', model: 'A15', diagnosisType, fix: 'Cambio de módulo, batería', createdAt: '2026-11-19' }, { fullName: 'Ana Pérez' }, { labelWidthMm: 55, labelHeightMm: 44 })
    expect(html).toContain('<p class="work">Módulo, Batería</p>')
    expect(html).not.toContain('Reparación:')
    expect(html).not.toContain('Cambio de')
    expect(html).toContain('white-space: normal')
  })

  it('escapa también el texto del arreglo en la etiqueta', () => {
    const html = buildLabelHtml({ orderNumber: 'OS0001', fix: '<script>alert(1)</script>' }, null, PRINT_DEFAULTS)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;')
  })
  it.each([
    ['2026-11-20', '20/11/2026'],
    ['2026-11-20T01:30:00Z', '19/11/2026'],
    [new Date('2026-11-20T12:00:00Z'), '20/11/2026'],
  ])('formatea la fecha de etiqueta con día primero y zona del local (%s)', (createdAt, expected) => {
    const html = buildLabelHtml({ orderNumber: 'OS0001', createdAt }, null, PRINT_DEFAULTS)
    expect(html).toContain(`<small>${expected}</small></div></html>`)
  })
})
