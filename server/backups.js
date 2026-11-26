import { ensureSchema } from './migrations.js'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { prisma, notifyChange } from './db.js'
import { isValidBackupName } from './security.js'
import { backupKey, encryptBackupFile, decryptBackupFile, postgresConnection } from './backup-crypto.js'
import { getBackupDestination } from './backup-destination.js'

const serverDir = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || path.join(serverDir, 'data')
export const BACKUP_DIR = path.join(DATA_DIR, 'backups')
export const BACKUP_ENCRYPTION_KEY = process.env.BACKUP_ENCRYPTION_KEY
const NODE_ENV = process.env.NODE_ENV || 'development'
const status = { lastAttemptAt: null, lastSuccessAt: null, lastError: null, exportLastSuccessAt: null, exportError: null }
let restoring = false
let lastBackupStamp = 0
export const isRestoring = () => restoring
export async function getBackupStatus() {
  const { destination } = await getBackupDestination()
  return { ...status, lastSuccessAt: status.lastSuccessAt || listBackups()[0]?.mtime || null, exportConfigured: !!destination, exportDirectory: destination }
}

// ---------- Copias de seguridad (solo admin) ----------
// Localiza el ejecutable de PostgreSQL (pg_dump / pg_restore) en PATH o en rutas estándar de Windows.
function findPgBinary(binName) {
  const exe = process.platform === 'win32' ? `${binName}.exe` : binName
  if (process.env.PG_BIN_DIR) return path.join(process.env.PG_BIN_DIR, exe)
  if (process.platform === 'win32') {
    const versions = ['16', '17', '18', '15', '14', '13', '12']
    const roots = [
      process.env['ProgramFiles'] || 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    ]
    for (const root of roots) {
      for (const ver of versions) {
        const full = path.join(root, 'PostgreSQL', ver, 'bin', exe)
        if (fs.existsSync(full)) return full
      }
    }
  }
  return binName
}

function runPgDump(destination) {
  const bin = findPgBinary('pg_dump')
  const env = { ...process.env, ...postgresConnection(process.env.DATABASE_URL) }
  return new Promise((resolve, reject) => {
    // 1. Intenta ejecutar pg_dump directamente (ej: en host con PostgreSQL o contenedor con postgresql-client)
    execFile(bin, ['--format=custom', '--file', destination], { env, windowsHide: true }, (err) => {
      if (!err) return resolve()
      reject(new Error(err?.code === 'ENOENT' ? 'No se encontró pg_dump. Configurá PG_BIN_DIR con las herramientas de PostgreSQL.' : 'pg_dump no pudo crear la copia. Revisá la conexión y la versión del cliente PostgreSQL.'))
    })
  })
}

export async function createBackup({ preserve } = {}) {
  status.lastAttemptAt = new Date().toISOString()
  const dir = BACKUP_DIR
  fs.mkdirSync(dir, { recursive: true })
  lastBackupStamp = Math.max(Date.now(), lastBackupStamp + 1)
  const name = `db-${lastBackupStamp}.dump`
  const work = fs.mkdtempSync(path.join(dir, '.create-'))
  try {
    if (NODE_ENV === 'production') backupKey(BACKUP_ENCRYPTION_KEY)
    const dump = path.join(work, 'database.dump')
    await runPgDump(dump)
    const file = fs.openSync(dump, 'r')
    const magic = Buffer.alloc(5)
    try { fs.readSync(file, magic, 0, 5, 0) } finally { fs.closeSync(file) }
    if (!magic.equals(Buffer.from('PGDMP'))) throw new Error('pg_dump no generó un respaldo válido.')
    const temporary = path.join(work, 'finished.dump')
    if (BACKUP_ENCRYPTION_KEY) await encryptBackupFile(dump, temporary, BACKUP_ENCRYPTION_KEY)
    else fs.renameSync(dump, temporary)
    fs.renameSync(temporary, path.join(dir, name))
    status.lastSuccessAt = new Date().toISOString()
    status.lastError = null
    try {
      const { destination } = await getBackupDestination()
      if (destination) {
        fs.mkdirSync(destination, { recursive: true })
        const exported = path.join(destination, name)
        fs.copyFileSync(path.join(dir, name), `${exported}.tmp`)
        fs.renameSync(`${exported}.tmp`, exported)
        status.exportLastSuccessAt = new Date().toISOString()
        status.exportError = null
        const copies = fs.readdirSync(destination).filter(isValidBackupName).sort().reverse()
        const keep = Math.max(2, Math.floor(Number(process.env.MAX_EXPORTED_BACKUPS) || 90))
        for (const old of copies.slice(keep)) fs.unlinkSync(path.join(destination, old))
      }
    } catch {
      status.exportError = 'La copia interna se creó, pero no se pudo guardar la copia adicional. Revisá la carpeta y los permisos de la cuenta del servicio.'
      console.error(status.exportError)
    }
    pruneBackups(preserve)
    return name
  } catch (e) {
    status.lastError = e.message
    console.error('Error creando backup:', e.message)
    return null
  } finally { removeWork(work, '.create-') }
}

function removeWork(work, prefix) {
  const resolved = path.resolve(work)
  if (path.dirname(resolved) !== path.resolve(BACKUP_DIR) || !path.basename(resolved).startsWith(prefix)) throw new Error('Directorio temporal de respaldo inválido.')
  fs.rmSync(resolved, { recursive: true, force: true })
}

export function listBackups() {
  try {
    return fs
      .readdirSync(BACKUP_DIR)
      .filter(isValidBackupName)
      .map((name) => {
        const st = fs.statSync(path.join(BACKUP_DIR, name))
        return { name, size: st.size, mtime: st.mtime.toISOString() }
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime))
  } catch {
    return []
  }
}

const MAX_BACKUPS = Math.max(2, Math.floor(Number(process.env.MAX_BACKUPS) || 30))
function pruneBackups(preserve) {
  const files = listBackups().map((b) => b.name).filter((name) => name !== preserve).sort()
  while (files.length > MAX_BACKUPS) {
    const toRemove = files.shift()
    try {
      fs.unlinkSync(path.join(BACKUP_DIR, toRemove))
    } catch {
      // ignora errores
    }
  }
}

export async function restoreBackup(name, { key = BACKUP_ENCRYPTION_KEY } = {}) {
  if (restoring) throw new Error('Ya hay una restauración en curso.')
  if (!isValidBackupName(name)) throw new Error('Nombre de copia inválido.')
  const full = path.join(BACKUP_DIR, name)
  if (!fs.existsSync(full)) throw new Error('Copia no encontrada.')
  const env = { ...process.env, ...postgresConnection(process.env.DATABASE_URL) }
  const bin = findPgBinary('pg_restore')
  const work = fs.mkdtempSync(path.join(BACKUP_DIR, '.restore-'))
  const dump = path.join(work, 'database.dump')
  restoring = true
  try {
    // Authentication finishes before listing SQL or touching the database.
    await decryptBackupFile(full, dump, key)
    const listing = await new Promise((resolve, reject) => {
      execFile(bin, ['--list', dump], { env, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
        if (error) reject(new Error('La copia no contiene un archivo PostgreSQL válido.'))
        else resolve(stdout)
      })
    })
    if (!['User', 'Customer', 'Order', 'Config', 'OrderCounter'].every((table) =>
      new RegExp(`\\bTABLE public ${table}\\s`).test(listing))) {
      throw new Error('La copia no contiene las tablas necesarias del sistema. No se modificaron los datos.')
    }
    const execute = (binary, args) => new Promise((resolve, reject) => {
      execFile(binary, args, { env, windowsHide: true }, err => err ? reject(new Error('No se pudo restaurar la copia. La transacción fue cancelada.')) : resolve())
    })
    const common = ['--clean', '--if-exists', '--no-owner', '--no-privileges']
    const absentTables = ['SparePartMovement', 'OrderPartsRequest', 'OrderPhoto', 'PushDelivery', 'PushSubscription', 'ReceptionTaskRead', 'ReceptionTask'].filter(table => !new RegExp(`\\bTABLE public ${table}\\s`).test(listing))
    if (absentTables.length) {
      // A pre-photo archive cannot drop Order while the new FK still exists.
      // New dependent tables need the same treatment for backups predating parts tracking.
      // psql wraps both removal and restoration in ONE transaction, including failure.
      const sql = path.join(work, 'restore.sql')
      await execute(bin, [...common, '--file', sql, dump])
      await execute(findPgBinary('psql'), ['--single-transaction', '--set=ON_ERROR_STOP=1', '--dbname', env.PGDATABASE,
        '--command', absentTables.map(table => `DROP TABLE IF EXISTS public."${table}";`).join('\n'), '--file', sql])
    } else await execute(bin, ['--single-transaction', ...common, '--dbname', env.PGDATABASE, dump])
    // pg_restore no elimina tablas ausentes del archivo, como el registro de
    // migraciones que no existía en copias antiguas creadas con db push.
    if (!/\bTABLE public _prisma_migrations\b/.test(listing)) await prisma.$executeRaw`DROP TABLE IF EXISTS "_prisma_migrations"`
    // Una copia anterior puede restaurar un esquema más viejo que la aplicación.
    try { await ensureSchema() } catch { throw new Error('La copia se restauró, pero falló su actualización de esquema. Conservá la copia previa para recuperación.') }
  } finally { restoring = false; removeWork(work, '.restore-') }
  notifyChange()
  return true
}

// Copias de seguridad automáticas
const BACKUP_HOUR = Number(process.env.BACKUP_HOUR ?? 3)
const PAPELERA_RETENTION_DAYS = Number(process.env.PAPELERA_RETENTION_DAYS ?? 30)

export function scheduleBackups() {
  const run = async () => {
    try {
      const name = await createBackup()
      if (name) console.log(`Copia de seguridad creada: ${name}`)
    } catch (e) {
      console.error('No se pudo crear la copia de seguridad:', e)
    }
    try {
      const cutoff = new Date(Date.now() - PAPELERA_RETENTION_DAYS * 86400000)
      await prisma.$transaction([
        prisma.order.deleteMany({ where: { deletedAt: { lt: cutoff } } }),
        prisma.customer.deleteMany({ where: { deletedAt: { lt: cutoff } } }),
      ])
      console.log(`Papelera: purgados registros antiguos.`)
    } catch (e) {
      console.error('No se pudo purgar la papelera:', e)
    }
  }
  const arm = () => {
    const now = new Date()
    const next = new Date(now)
    next.setHours(BACKUP_HOUR, 0, 0, 0)
    if (next <= now) next.setDate(next.getDate() + 1)
    setTimeout(() => {
      run()
      arm()
    }, next - now)
  }
  run()
  arm()
}
