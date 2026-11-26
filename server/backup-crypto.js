import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'

const MAGIC = Buffer.from('SCBACKUP1')

export function backupKey(value) {
  if (!/^[a-f0-9]{64}$/i.test(value || '')) throw new Error('BACKUP_ENCRYPTION_KEY debe contener 64 caracteres hexadecimales.')
  return Buffer.from(value, 'hex')
}

export function encryptBackup(data, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', backupKey(key), iv)
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted])
}

export function decryptBackup(data, key) {
  // Compatibilidad de lectura con los respaldos anteriores de pg_dump.
  if (data.subarray(0, 5).toString() === 'PGDMP') return data
  if (!data.subarray(0, MAGIC.length).equals(MAGIC) || data.length < MAGIC.length + 28) {
    throw new Error('El archivo no es un respaldo válido.')
  }
  try {
    const offset = MAGIC.length
    const decipher = createDecipheriv('aes-256-gcm', backupKey(key), data.subarray(offset, offset + 12))
    decipher.setAuthTag(data.subarray(offset + 12, offset + 28))
    return Buffer.concat([decipher.update(data.subarray(offset + 28)), decipher.final()])
  } catch {
    throw new Error('No se pudo verificar el respaldo: la clave es incorrecta o el archivo está dañado.')
  }
}

export async function encryptBackupFile(source, destination, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', backupKey(key), iv)
  try {
    await fs.promises.writeFile(destination, Buffer.concat([MAGIC, iv, Buffer.alloc(16)]), { mode: 0o600 })
    await pipeline(fs.createReadStream(source), cipher, fs.createWriteStream(destination, { flags: 'r+', start: MAGIC.length + 28 }))
    const file = await fs.promises.open(destination, 'r+')
    try { await file.write(cipher.getAuthTag(), 0, 16, MAGIC.length + 12) }
    finally { await file.close() }
  } catch (error) { await fs.promises.rm(destination, { force: true }); throw error }
}

export async function decryptBackupFile(source, destination, key) {
  const file = await fs.promises.open(source, 'r')
  const header = Buffer.alloc(MAGIC.length + 28)
  let bytesRead
  try { ({ bytesRead } = await file.read(header, 0, header.length, 0)) }
  finally { await file.close() }
  try {
    if (header.subarray(0, 5).toString() === 'PGDMP') {
      await pipeline(fs.createReadStream(source), fs.createWriteStream(destination, { mode: 0o600 }))
      return
    }
    if (bytesRead !== header.length || !header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('header')
    const decipher = createDecipheriv('aes-256-gcm', backupKey(key), header.subarray(MAGIC.length, MAGIC.length + 12))
    decipher.setAuthTag(header.subarray(MAGIC.length + 12))
    // Only a completed, authenticated temporary file may be passed to pg_restore.
    await pipeline(fs.createReadStream(source, { start: header.length }), decipher, fs.createWriteStream(destination, { mode: 0o600 }))
  } catch {
    await fs.promises.rm(destination, { force: true })
    throw new Error('No se pudo verificar el respaldo: la clave es incorrecta o el archivo está dañado.')
  }
}

export function postgresConnection(databaseUrl) {
  const url = new URL(databaseUrl)
  url.searchParams.delete('schema')
  // Las credenciales van en el entorno del proceso, nunca en sus argumentos.
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    ...(url.searchParams.has('sslmode') ? { PGSSLMODE: url.searchParams.get('sslmode') } : {}),
  }
}
