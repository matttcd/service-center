import { afterAll, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as crypto from '../../server/backup-crypto.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'service-backup-stream-'))
const key = '12'.repeat(32)
afterAll(() => { if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('service-backup-stream-')) throw new Error('Ruta de prueba inválida'); fs.rmSync(root, { recursive: true, force: true }) })

it('archivos cifrados por streaming conservan compatibilidad con SCBACKUP1', async () => {
  const source = path.join(root, 'original'), encrypted = path.join(root, 'encrypted'), restored = path.join(root, 'restored')
  const input = Buffer.from('PGDMP contenido del respaldo con fotos')
  fs.writeFileSync(source, input)
  await crypto.encryptBackupFile(source, encrypted, key)
  expect(crypto.decryptBackup(fs.readFileSync(encrypted), key)).toEqual(input)
  fs.writeFileSync(encrypted, crypto.encryptBackup(input, key))
  await crypto.decryptBackupFile(encrypted, restored, key)
  expect(fs.readFileSync(restored)).toEqual(input)
  await crypto.decryptBackupFile(source, restored, key)
  expect(fs.readFileSync(restored)).toEqual(input)
})

it('no deja un archivo utilizable si el respaldo fue adulterado o la clave es incorrecta', async () => {
  const encrypted = path.join(root, 'damaged'), restored = path.join(root, 'should-not-exist')
  const bytes = crypto.encryptBackup(Buffer.from('PGDMP datos privados'), key)
  bytes[bytes.length - 1] ^= 1
  fs.writeFileSync(encrypted, bytes)
  await expect(crypto.decryptBackupFile(encrypted, restored, key)).rejects.toThrow(/verificar/)
  expect(fs.existsSync(restored)).toBe(false)
  fs.writeFileSync(encrypted, crypto.encryptBackup(Buffer.from('PGDMP datos privados'), key))
  await expect(crypto.decryptBackupFile(encrypted, restored, '34'.repeat(32))).rejects.toThrow(/verificar/)
  expect(fs.existsSync(restored)).toBe(false)
})
