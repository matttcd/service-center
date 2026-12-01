# Actualizaciones preparadas y arranque rápido

**Objetivo:** que GitHub compruebe y prepare el instalador Windows antes de actualizar el local; arrancar sin lanzar la CLI de Prisma cuando las migraciones ya están aplicadas exactamente.

**Arquitectura:** extender el workflow existente con cancelación de ejecuciones anteriores, cachés verificadas de dependencias/runtimes y un trabajo Windows dependiente de las pruebas. Entregar únicamente instalador, manifiesto y SHA-256 como artefacto. Conservar el instalador actual y su respaldo, reutilización selectiva, migraciones y comprobación de salud. No habilitar acceso a la red local ni subir datos, claves o configuración de producción.

**Arranque:** consultar el historial de Prisma y compararlo con nombres y checksums de los SQL incluidos. Evitar la CLI solo si el historial completo coincide y no hay migraciones fallidas/incompletas. Bases vacías, anteriores, restauradas, con diferencias o con errores conservan el procedimiento de Prisma. Aceptar diferencias exclusivamente de finales de línea LF/CRLF de Git. Sin modificar el historial para acelerar.

**Entrega:** usar la rama actual y subir únicamente archivos de este trabajo; preservar los demás cambios compartidos. GitHub prepara versiones de main/codex/integracion-ui y ejecuciones manuales. La actualización de producción sigue siendo una acción local con respaldo, no una instalación disparada por cada push. No instalar durante esta tarea.

- [x] Prueba roja/verde de arranque sin CLI: historial completo, restauración, fallos, SQL diferente y LF/CRLF.
- [ ] CI/CD Windows con cachés, comprobaciones completas, instalador verificado y artefacto descargable.
- [ ] Verificar arranque/reinicio y restauración en PostgreSQL descartable; medir la diferencia; comprobar el paquete.
- [ ] Revisión independiente, documentación, commit acotado y ejecución real en GitHub. Informar cualquier impedimento externo.

## Verificación y decisiones

- `npm run check`: 826 pruebas aprobadas, lint sin errores y compilación correcta. Tres advertencias existentes en archivos ajenos a esta tarea.
- Pruebas Python de impresión: 22 aprobadas.
- `node scripts/verify-local.mjs --api-only`: 21 pruebas de integración aprobadas, adopción de base anterior y restauración cifrada comprobadas con PostgreSQL descartable.
- Revisión independiente de `/root/review_direct_parts`: detectó que el atajo debía validar también el proveedor de `migration_lock.toml`. Corregido; tres regresiones primero fallaron y luego pasaron en la suite completa.
- El CI anterior fallaba porque faltaba generar el cliente Prisma después de instalar dependencias. Se agrega la generación explícita antes de las pruebas en ambos sistemas.
- Primera ejecución real (`46071788700`): generación Prisma correcta; una prueba de métricas detectó que el runner usaba UTC. Se fija `TZ=America/Argentina/Buenos_Aires`, igual que la instalación. Verificación enfocada: 196 pruebas API/migraciones aprobadas.
- Medición con nueve migraciones en PostgreSQL descartable, tres repeticiones: mediana de 2059 ms para Prisma CLI y 7 ms para la comprobación rápida. El historial completo quedó idéntico; no representa el tiempo total de inicio de Windows.
- Decisión: conservar la actualización como acción local y entregar un artefacto, sin publicación automática de releases ni acceso remoto al taller. Mantiene el control del momento de interrupción.
- La segunda ejecución (`46076814836`) aprobó código e impresión y detectó avisos de seguridad en Vite/Vitest y `effect`, dependencia interna de Prisma. Se actualizan solo versiones de parche: Vite 8.2.6, Vitest 5.0.5 y override `effect` 3.22.1, conservando Prisma 6.19.3. Auditorías raíz/servidor: cero vulnerabilidades. `npm run check` con esas dependencias: 826 pruebas y compilación aprobadas.
- Decisión: incluir la corrección mínima de dependencias necesaria para pasar el control existente, sin rebajar ni omitir la auditoría. El incremento local de versión de otro trabajo permanece fuera del commit.
- Ejecución `46184811764`: CI Linux completo aprobado (incluidos Docker e integración). Windows descargó y verificó todos los runtimes, pero `Expand-Archive` cargó el módulo de PowerShell 7 desde Windows PowerShell 5 y falló por incompatibilidad .NET. Se usa `python -m zipfile` con el Python ya requerido. Prueba real con el ZIP fijado: NSIS extraído y `makensis /VERSION` devuelve `v3.11`.
- Ejecución `46186164245`: instalador compilado; integridad, extracción/reutilización NSIS, PostgreSQL/Node propios, impresión autónoma, respaldo mayor a 256 MB y restauraciones aprobados. Se detuvo en una prueba de navegador que aún esperaba «Conservar mi importe», botón retirado del flujo de conflicto. Se adapta al cierre/reapertura y se comprueba explícitamente el rechazo HTTP 409 de la edición anterior.
- Ese circuito reprodujo además un defecto real: reabrir un presupuesto conservaba la referencia y el importe del borrador anterior. Regresión observada: «Reabrir muestra la versión actual de la orden». Se descarta ese borrador solo al abrir de nuevo una operación financiera y si cambió el trabajo o presupuesto. Se mantienen los controles de concurrencia del servidor. `npm run check` tras la corrección: 829 pruebas y compilación aprobadas.
- Se actualizaron selectores ambiguos de las pruebas (respuesta/destino, Otro modelo/tipo de equipo, casillas/textos de error), esperas de renderizado y expectativas móviles: ficha en página propia, menú cerrado al redimensionar y encabezado dentro del contenido. Se mantienen las comprobaciones de autorización, concurrencia, duplicados, estados, accesibilidad y desbordamientos; no se retiraron escenarios.
- Navegador local con PostgreSQL descartable: todos los scripts del circuito Windows fueron comprobados por grupos. La regresión del presupuesto pasó; móvil, confirmación/reintento, ingreso, equipos anteriores, regresos externos, las doce pestañas en ambos temas/tres tamaños y cuentas/impresión terminaron correctamente. Evidencia final: `test-results/fast-updates-browser-last.log`, más los circuitos previos de workspace, respuesta, móvil y UX. Sin impresiones físicas ni cambios en producción.
