// ============================================
// Listas editables para badges del formulario de órdenes
// (accesorios y arreglos comunes; marcas/modelos vienen del catálogo en BD)
// ============================================

// Accesorios que el cliente puede dejar con el equipo.
export const COMMON_ACCESSORIES = [
  'Funda',
  'Cargador',
  'Vidrio templado',
  'SIM',
  'SD',
  'Auriculares',
]

// Estado en que entra el equipo (se pueden marcar varias condiciones).
export const COMMON_CONDITIONS = [
  'Apagado',
  'Mojado',
  'Golpeado',
  'Display Roto',
  'No se pudo probar funciones básicas',
]

// Arreglos más comunes (cuando el problema se ve a simple vista).
export const COMMON_FIXES = [
  'Pantalla',
  'Módulo',
  'Batería',
  'Pin de carga',
  'Micrófono',
  'Parlante',
  'Botón de encendido',
  'Flex',
  'Software',
  'Limpieza',
]

// Cuántos badges se muestran por defecto (el resto queda en "otro").
export const BRAND_BADGE_COUNT = 5
export const MODEL_BADGE_COUNT = 10

// Días de garantía que se imprimen en la orden.
export const WARRANTY_DAYS = 30

export const CHIP_SELECTED = 'inline-flex items-center gap-1 rounded-full bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-700'
export const CHIP_IDLE = 'inline-flex items-center gap-1 rounded-full border border-slate-400 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
export const CHIP_ADD = 'inline-flex items-center gap-1 rounded-full border border-dashed border-primary-400 px-3 py-1.5 text-xs font-semibold text-primary-600 transition hover:bg-primary-50 dark:border-primary-500/40 dark:text-primary-400 dark:hover:bg-primary-500/10'
