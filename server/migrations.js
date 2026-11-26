import { execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { prisma } from './db.js'

const serverDir = path.dirname(fileURLToPath(import.meta.url))
const cli = path.join(serverDir, 'node_modules/prisma/build/index.js')
function migrate(...args) {
  // Prisma crea una caché incluso con sus motores incluidos en el instalador.
  const env = { ...process.env, CACHE_DIR: path.join(process.env.DATA_DIR || path.join(serverDir, 'data'), '.cache') }
  return execFileSync(process.execPath, [cli, ...args], { cwd: serverDir, env, stdio: 'inherit', windowsHide: true })
}

export async function ensureSchema() {
  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  const existing = tables.map((row) => row.tablename)
  if (existing.length && !existing.includes('_prisma_migrations')) {
    let applied = ['20261019000000_initial']
    try {
      migrate('migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma', '--to-schema-datamodel', 'prisma/baseline.prisma', '--exit-code')
    } catch (error) {
      if (error.status !== 2) throw error
      // Algunas copias perdieron el historial aunque conservan el esquema actual.
      migrate('migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma', '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code')
      applied = fs.readdirSync(path.join(serverDir, 'prisma/migrations'), { withFileTypes: true })
        // Esta migración cambia datos; comparar el esquema no demuestra que se aplicó.
        // Las restricciones SQL tampoco están representadas en el esquema Prisma.
        .filter((entry) => entry.isDirectory() && !['20261120010000_external_return_reception', '20261125000000_direct_parts_handoff'].includes(entry.name)).map((entry) => entry.name).sort()
    }
    for (const migration of applied) migrate('migrate', 'resolve', '--applied', migration)
  }
  migrate('migrate', 'deploy')
}
