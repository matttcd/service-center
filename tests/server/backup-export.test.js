import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { decryptBackup } from '../../server/backup-crypto.js'

const db = vi.hoisted(() => ({ config: { findUnique: vi.fn() } }))
vi.mock('../../server/db.js', () => ({ prisma: db, notifyChange: vi.fn() }))
vi.mock('../../server/migrations.js', () => ({ ensureSchema: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: vi.fn((_bin, args, _options, callback) => { fs.writeFileSync(args[args.indexOf('--file') + 1], Buffer.from('PGDMP respaldo de prueba')); callback(null) }) }))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'service-backup-export-'))
const key = '1a'.repeat(32)
let backups
beforeAll(async () => {
  vi.stubEnv('DATA_DIR', path.join(root, 'internal'))
  vi.stubEnv('BACKUP_ENCRYPTION_KEY', key)
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@localhost:5432/isolated')
  backups = await import('../../server/backups.js')
})
beforeEach(() => { vi.restoreAllMocks(); db.config.findUnique.mockResolvedValue({ value: { directory: path.join(root, 'Drive') } }) })
afterAll(() => {
  vi.unstubAllEnvs()
  expect(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)).toBe(true)
  expect(path.basename(root).startsWith('service-backup-export-')).toBe(true)
  fs.rmSync(root, { recursive: true, force: true })
})

it('exporta el mismo respaldo cifrado a la carpeta elegida y conserva los archivos ajenos', async () => {
  fs.mkdirSync(path.join(root, 'Drive'), { recursive: true })
  const unrelated = path.join(root, 'Drive', 'db-1.dump')
  fs.writeFileSync(unrelated, 'Archivo ajeno')
  const name = await backups.createBackup()
  expect(name).toMatch(/^db-\d+\.dump$/)
  const internal = fs.readFileSync(path.join(backups.BACKUP_DIR, name))
  expect(fs.readFileSync(path.join(root, 'Drive', 'ServiceCenter', name))).toEqual(internal)
  expect(internal.includes(Buffer.from('PGDMP'))).toBe(false)
  expect(decryptBackup(internal, key).toString()).toBe('PGDMP respaldo de prueba')
  expect(fs.readFileSync(unrelated, 'utf8')).toBe('Archivo ajeno')
  expect((await backups.getBackupStatus()).exportError).toBe(null)
})

it('conserva la copia interna e informa el fallo si la carpeta adicional deja de estar disponible', async () => {
  vi.spyOn(fs, 'copyFileSync').mockImplementation(() => { throw new Error('Unidad no disponible') })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const name = await backups.createBackup()
  expect(fs.existsSync(path.join(backups.BACKUP_DIR, name))).toBe(true)
  const status = await backups.getBackupStatus()
  expect(status.lastError).toBe(null)
  expect(status.exportError).toContain('La copia interna se creó')
})
