# Mejoras de usabilidad — plan aprobado en el chat

Ámbito: cinco mejoras autorizadas, primero desarrollo; no desplegar producción. Reutilizar codex/integracion-ui y conservar los cambios locales anteriores. Sin commits, dependencias o migraciones nuevas.

- [x] Identidad de colas y navegación móvil accesible (implementación principal).
- [x] Lista móvil, filtros y ordenamiento frontend (orders_mobile_ui).
- [x] Ordenamiento global de servidor y pruebas SQL reales (orders_server_sort).
- [x] Validación orientada a campos y etiquetas del formulario (intake_form_ux).
- [x] Integración, pruebas en entorno PostgreSQL descartable, capturas y revisión final.

Contrato compartido: GET /api/orders acepta sortKey (orderNumber, customerName, model, diagnosisType, price, status, notified, createdAt) y sortDir (asc/desc); respuesta {orders,total} existente. Ambos parámetros forman parte de la clave de caché y CSV.

Decisión: preservar el checkout actual porque contiene toda la versión de desarrollo aprobada; un checkout limpio perdería cambios anteriores aún no integrados. No tocar servicios ni datos de producción.

Decisión: en móvil <=700px lista compacta; escritorio tabla. Sidebar móvil <1024px. Mantener modales móviles completos, avisos5s abajo derecha, spinner central y acciones inmediatas.

## Verificación final

- `npm test`: 53 archivos y 683 pruebas aprobadas. Registro: test-results/usability/unit-tests.log.
- Compilación aprobada. Registro: test-results/usability/build.log.
- Lint general sin errores (avisos de contextos React previos y código de Impeccable instalado); lint de archivos modificados limpio.
- `node scripts/verify-usability.mjs`: aprobado con PostgreSQL16 descartable, API8183 y Vite5176; servidor/base temporales cerrados al terminar. Registro: test-results/usability/integration.log.
- Veinte pruebas SQL/HTTP: ocho columnas en ambos sentidos, números naturales, mayúsculas/acentos/Ñ en localeC, filtros anteriores y 125 órdenes en páginas50/50/25 sin huecos ni duplicados.
- Navegador: foco del menú, prioridad de diálogo de perfiles, filtros conservados al redimensionar/cerrar, orden por teclado y reinicio de página, identidad de equipos repetidos y regreso móvil con búsqueda, galería móvil completa, error junto a campo sin saltos, aviso de5s y error de servidor que conserva mensaje y borrador.
- Capturas claras/oscuras en390×844,360×640,1600×900 y1920×1080: test-results/usability/ordenes-*, taller-* y alta-errores-390.png, alta-error-servidor-390.png. Primera orden antes de400px en390×844 con filtros cerrados.
- Revisión independiente detectó pérdida del mensaje del servidor; corregida y cubierta por pruebas. También se añadió enlace nativo al número de orden en escritorio para completar el recorrido con teclado.

Decisión: el ordenamiento numérico y las etiquetas se resuelven en una consulta SQL parametrizada con filtro compartido para conteo/página; solo se enriquecen las filas paginadas. No se transfieren todas las órdenes al navegador.

Decisión: utilizar pg_ctl para arrancar PostgreSQL de pruebas en Windows; el arranque directo bajo cuenta administrativa es rechazado. El runner limita las rutas temporales al directorio tools del proyecto y conserva el código de salida.

Desarrollo disponible: http://192.168.0.88:5173 (Vite5173 y backend4000; base de desarrollo existente55439). Se aplicó únicamente una migración previamente existente y pendiente en desarrollo; no se creó ninguna migración nueva. Producción no se actualizó.

Limitación: navegador Chrome con viewport móvil emulado, sin prueba en Android físico ni impresión física. No se generó instalador, commit ni publicación.

## Corrección posterior: arranque JSX de desarrollo

Reproducción real del error informado: `tests/integration/development-runtime.mjs` falló con `_jsxDEV is not a function`. La caché compartida node_modules/.vite contenía react-jsx-dev-runtime.production.js (jsxDEV undefined), mientras main.jsx estaba transformado en modo desarrollo. El frontend de la verificación heredaba NODE_ENV=production del backend y reemplazaba la caché utilizada por el Vite del usuario.

Corrección: el frontend de pruebas recibe NODE_ENV=development y VITE_CACHE_DIR dentro de su directorio temporal; vite.config.js respeta esta caché opcional, dejando la habitual para el servidor del usuario. La modificación reinició automáticamente Vite y regeneró correctamente el runtime de desarrollo.

Prueba RED→GREEN en navegador. Se repitió el recorrido aislado completo (20 pruebas SQL/HTTP y escenarios de navegador), seguido por el acceso al Vite del usuario en5173: todo aprobado y sin error de React. La compilación también aprobó. El runner comprueba adicionalmente el arranque del desarrollo después de las pruebas cuando5173 está disponible.

## Cambio posterior: derivación pendiente y aviso de presupuesto

Solicitud: Enviar a tercero debe mover a en_tercero/Externos sin seleccionar aún al técnico externo; asignación y fecha de salida se confirman luego desde Externos. Cambios reales de presupuesto de órdenes activas reabren presupuesto y limpian aviso/aprobación. Aclaración explícita: noContact conserva la cola Respuesta.

Implementado sin migraciones ni dependencias: el estado existente en_tercero admite derivación pendiente (externalTech vacío y externalSentAt nulo) y confirmación posterior del envío con CAS de los datos externos. Se impide registrar regreso antes de asignar/enviar; cancelación no inventa fechas de regreso y limpia el envío activo. Las llamadas anteriores con técnico indicado siguen admitiendo envío inmediato.

El precio cambiado en órdenes activas reutiliza una única transición atómica a presupuesto; guardar el mismo importe no invalida aviso/aprobación. Saldo de equipo anterior y registros entregados no se reabren. Sin importe continúa Presupuestar. Los servicios simples vuelven a su tarea al aprobar, sin quedar fuera de las colas.

Se preserva el seguimiento físico: nuevo importe mientras está afuera requiere aviso/aprobación sin borrar técnico/fecha; aprobación devuelve a Externos sin registrar otra salida. Se puede registrar regreso desde Acciones mientras el presupuesto aún espera respuesta, conservando esa aprobación pendiente. Confirmación y regreso comparan también la versión del envío para evitar sobrescrituras concurrentes.

Verificado: 702 pruebas unitarias en54 archivos; compilación y lint de archivos afectados aprobados. `scripts/verify-usability.mjs` aprobó las20 pruebas SQL/HTTP, los recorridos previos y `tests/integration/external-pending-browser.mjs` con selección diferida, cambio de presupuesto, excepciones, regreso durante aprobación pendiente y cancelación sin reactivar al externo anterior. Captura móvil: test-results/usability/externo-pendiente-390.png. Dos hallazgos de revisión independiente corregidos y comprobados.

Backend4000 y Vite5173 de desarrollo iniciados con la nueva lógica; acceso al desarrollo verificado después de las pruebas. No se actualizó producción ni se cambiaron órdenes reales para probar este comportamiento.

## Producción autorizada y actualizada — 24/11/2026

Solicitud posterior explícita: pasar a producción todos los cambios anteriores. Instalada 1.2.20, entrega `1.2.20-78ec37deeee7`, partiendo de 1.2.19. El paquete copia todo el servidor, shared y la compilación actual; dependencias y esquema coinciden con la entrega anterior. Sin nuevas migraciones ni dependencias.

Verificación: 702 pruebas unitarias aprobadas; compilación correcta; integridad de 10.102 archivos; 20 pruebas de flujo PostgreSQL; fotos y restauración cifrada de más de256MB; recuperación administrativa y actualización desde1.1.4; navegador de órdenes, externos, ajustes e impresión; HTTPS empaquetado. Se actualizaron las expectativas de pruebas antiguas para el paso automático a presupuesto y los selectores accesibles de modelo. Registros: test-results/update-1.2.20-tests.log, update-1.2.20-build.log, update-1.2.20-package.log (comprobaciones de datos aprobadas; su navegador inicial usaba un selector antiguo), update-1.2.20-browser-package.log (repetición del navegador aprobada).

Respaldo obligatorio previo: db-1795558331699.dump. Comparación antes/después aprobada:61 órdenes,74 clientes,8 usuarios,6 fotos y todo el historial, notas, repuestos, catálogos y configuración conservados; sin cambios de claves, contador ni acceso. Evidencia: test-results/update-1.2.20-data.verified.json y update-1.2.20-deploy.log. Los tres servicios quedaron Running y HTTP8088/HTTPS443 respondieron versión1.2.20.

Revisión final de producción aprobada, sin modificar órdenes ni imprimir: paquete publicado correcto, lista390×844 con primera orden antes400px, tabla1600×900, fotos a pantalla completa y regreso del Taller a la lista. Capturas: test-results/update-1.2.20-prod-mobile.png y update-1.2.20-prod-desktop.png. Registro: test-results/update-1.2.20-readonly.log. El script limita la sesión inyectada al documento principal para no tocar marcos internos sin acceso a localStorage.

Límite: sin impresión física ni Android físico. No se generó EXE, commit ni publicación en GitHub en esta entrega.

## Corrección de Reparación a Revisión — producción1.2.21

Caso confirmado por el usuario: Editar orden → Tipo de ingreso, Samsung Galaxy A04e OS0061. El formulario conservaba original.fix al convertir visible a revision y el servidor tampoco lo retiraba. Ambos ahora limpian el trabajo activo solo en esa conversión; no borran diagnósticos al editar órdenes que ya eran de revisión ni trabajos de equipos anteriores. El servidor conserva el arreglo anterior en el historial y bloquea cambios concurrentes de trabajo/importes. Presupuesto y seña se mantienen.

Reproducción RED con tres pruebas fallidas y GREEN con148 pruebas focalizadas. Suite completa705 aprobadas; compilación, lint, integridad10102 archivos y recorrido completo del editor aprobados. En ese recorrido también se actualizó el selector de Respuesta para distinguirlo del selector de continuación del presupuesto. Registros: test-results/revision-reset-{red,green,all-tests,build,browser,integrity}.log.

OS0061 corregida mediante API normal con comprobación de versión y auditoría; importe, seña, estado, técnico y cliente preservados; trabajo anterior en historial. Evidencia: test-results/revision-reset-OS0061.log. No se modificaron otras órdenes para corregir datos anteriores.

Instalada1.2.21, entrega1.2.21-2b7002bd453d, con respaldodb-1795560470354.dump. Comparación antes/después aprobada:62 órdenes,75 clientes y6 fotos, además de todo el historial y configuración. Los servicios y HTTP/HTTPS funcionan. Verificación visual de producción aprobada: OS0061 muestra Revisión en la cola del Taller; lista móvil, tabla de escritorio, fotos completas y regreso a la lista operativos. Registros: test-results/revision-reset-deploy.log, update-1.2.21-data.verified.json y revision-reset-production.log. Sin nuevas dependencias ni migraciones.
