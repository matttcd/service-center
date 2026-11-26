import { expect, it, vi } from 'vitest'
import { printRawLabel } from '../../server/printing.js'
import { sendLabel } from '../../server/print-routes.js'

vi.mock('../../server/db.js', () => ({ prisma: {} }))
vi.mock('../../server/printing.js', async (importOriginal) => ({ ...await importOriginal(), printRawLabel: vi.fn() }))

it('envía a la impresora RAW la fecha DD/MM/AAAA del local', async () => {
  await sendLabel({ orderNumber: 'OS0010', brand: 'Samsung', model: 'A10', createdAt: '2026-11-20T01:30:00Z' }, { fullName: 'Ana' }, { labelFormat: 'zpl', labelPrinter: 'Etiquetas' })
  expect(printRawLabel).toHaveBeenCalledWith(expect.objectContaining({ date: '19/11/2026' }), 'Etiquetas')
})
