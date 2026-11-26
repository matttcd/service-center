import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const db = vi.hoisted(() => ({ config: { findUnique: vi.fn() } }))
vi.mock('../../server/db.js', () => ({ prisma: db }))
import { getBackupDestination, browseBackupFolders, prepareBackupDestination } from '../../server/backup-destination.js'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'service-backup-folder-'))
afterAll(async () => {
  expect(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)).toBe(true)
  expect(path.basename(root).startsWith('service-backup-folder-')).toBe(true)
  await fs.rm(root, { recursive: true, force: true })
})
beforeEach(() => { vi.restoreAllMocks(); db.config.findUnique.mockResolvedValue(null) })

it('permite elegir una carpeta existente y reserva su subcarpeta para respaldos', async () => {
  const selected = await prepareBackupDestination(root)
  expect(selected).toEqual({ directory: await fs.realpath(root), destination: path.join(await fs.realpath(root), 'ServiceCenter') })
  expect(await fs.readdir(selected.destination)).toEqual([])
  db.config.findUnique.mockResolvedValue({ value: { directory: selected.directory } })
  expect(await getBackupDestination()).toEqual(selected)
})

it('sin elección conserva el destino definido por el instalador', async () => {
  const directory = process.env.BACKUP_EXPORT_DIR || ''
  expect(await getBackupDestination()).toEqual({ directory, destination: directory })
})

it('el explorador devuelve carpetas y el padre, sin exponer archivos', async () => {
  await fs.mkdir(path.join(root, 'Drive'), { recursive: true })
  await fs.writeFile(path.join(root, 'privado.txt'), 'no mostrar')
  const result = await browseBackupFolders(root)
  expect(result.path).toBe(await fs.realpath(root))
  expect(result.folders.some(item => item.name === 'Drive')).toBe(true)
  expect(result.folders.some(item => item.name === 'privado.txt')).toBe(false)
  expect(result.parent).toBe(path.dirname(result.path))
})

it.each([null, 123, '', '../relativa', 'C:relativa', 'ruta\0invalida'])('rechaza un destino inválido (%j)', async value => {
  await expect(prepareBackupDestination(value)).rejects.toMatchObject({ status: 400 })
})

it('rechaza carpetas inexistentes y destinos sin permiso de escritura', async () => {
  await expect(prepareBackupDestination(path.join(root, 'inexistente'))).rejects.toMatchObject({ status: 400 })
  vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('Acceso denegado'), { code: 'EACCES' }))
  await expect(prepareBackupDestination(root)).rejects.toMatchObject({ status: 400 })
})
