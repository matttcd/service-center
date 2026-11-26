import { beforeEach, expect, it, vi } from 'vitest'

const { execFile, findUnique, bridge, payloads } = vi.hoisted(() => ({ execFile: vi.fn(), findUnique: vi.fn(), bridge: vi.fn(), payloads: [] }))
vi.mock('node:child_process', () => ({ execFile }))
vi.mock('../../server/db.js', () => ({ prisma: { config: { findUnique } } }))
vi.mock('../../server/printer/pdf_bridge_client.js', () => ({ printPdfToBridge: bridge, listBridgePrinters: vi.fn() }))
import { printPdf } from '../../server/printing.js'

beforeEach(() => {
  vi.resetAllMocks()
  payloads.length = 0
  vi.stubEnv('PRINT_TRANSPORT', 'windows')
  vi.stubEnv('WINDOWS_PRINT_HELPER', 'ServiceCenterPrint.exe')
  findUnique.mockResolvedValue({ value: { orderPrinter: 'A4', labelPrinter: 'Etiquetas' } })
  execFile.mockImplementation((_file, _args, _options, done) => ({ stdin: {
    on: vi.fn(), end: (raw) => { payloads.push(JSON.parse(raw)); done(null, '{"ok":true}') },
  } }))
})

it('envía varias copias A4 en un solo trabajo y mantiene una copia por etiqueta', async () => {
  await printPdf(Buffer.from('%PDF'), null, { copies: 3 })
  await printPdf(Buffer.from('%PDF'), null, { label: true })
  expect(payloads).toMatchObject([
    { action: 'pdf', printer: 'A4', settings: 'fit', copies: 3 },
    { action: 'pdf', printer: 'Etiquetas', settings: 'noscale', copies: 1 },
  ])
  expect(execFile).toHaveBeenCalledTimes(2)
})

it('conserva la cantidad de copias al usar el transporte bridge', async () => {
  vi.stubEnv('PRINT_TRANSPORT', 'bridge')
  bridge.mockResolvedValue({ ok: true })
  await printPdf(Buffer.from('%PDF'), null, { copies: 2 })
  expect(bridge).toHaveBeenCalledWith(Buffer.from('%PDF'), 'A4', 2)
})
