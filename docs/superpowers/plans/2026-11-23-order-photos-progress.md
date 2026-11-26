# Fotos por orden — implementación en desarrollo

## Contador y navegación móvil

La API de órdenes incluye photoCount mediante _count.photos, sin leer bytes ni cargar galerías. Botón Fotos con badge numérico coherente con Notas/Repuestos; SSE actualiza cantidad al subir/eliminar incluso si la orden viene de una consulta individual. Prueba API RED→GREEN y prueba navegador del contador inicial, incremento y decremento.

Órdenes en celulares de borde a borde mediante flex nativo para repartir la altura bajo la barra móvil, sin altura fija de encabezado ni márgenes externos del contenedor. Se mantienen espacios interiores de lectura. Taller móvil reutiliza /ordenes/:id al seleccionar un equipo y conserva modo técnico por estado de navegación (también administrador); React Router crea la entrada de historial. Atrás vuelve a la lista, conserva búsqueda/pestaña/scroll de WorkspaceContext y Adelante reabre la orden. Flecha de la orden vuelve a la lista. Escritorio conserva vista de dos paneles. Pruebas reales de navegación nativa y de flecha, búsqueda conservada y administrador técnico.

Solicitud adicional explícita: TODOS los modales en móvil a pantalla completa. Se centraliza en Modal.css y se retira la excepción de fotos. Altura visualViewport/teclado y áreas seguras siguen a cargo de Modal; no se modifica el comportamiento de escritorio. Se prueban Notas, Fotos, subida, ampliación, confirmación y selector de carpeta; se actualizan las expectativas antiguas de diálogos compactos en mobile-browser.mjs. Continúa solo en desarrollo, sin preparar paquete ni despliegue.

## Ajuste posterior: pantalla completa y controles simples

Galería, carga y ampliación usan todo el viewport visible en celulares (hasta700px), respetan áreas seguras y altura del teclado mediante el mecanismo visualViewport existente de Modal. Escritorio conserva sus tamaños. Filas de fotos sin borde; Eliminar se mueve al menú de tres puntos existente, en filas y ampliación, con los permisos y confirmación roja anteriores. Un único selector múltiple Seleccionar fotos, sin botón Tomar foto/capture. En vista previa individual se quita la segunda X; para selección múltiple se conserva acción textual Quitar.

Prueba navegador RED: dos selectores en vez de uno. GREEN: selector único, modales a altura visible completa, una X, miniaturas1:1, descripción lateral, filas sin bordes, menú y eliminación/cancelación. Se detectó que el menú compartido se cerraba al recibir scroll pendiente del contenedor tras abrir: ahora recalcula posición mientras su botón siga visible, mantiene foco sin desplazar y cierra cuando el botón sale del viewport. Se comprueba scroll explícito en prueba móvil, además del recorrido existente de acciones de órdenes. Se limpian exclusivamente imágenes generadas por los tests mediante su huella binaria, autor y orden de desarrollo; se conservan imágenes cargadas por el usuario. Este ajuste solo modifica frontend y pruebas; no se crea paquete ni se actualiza producción.

## Ajuste 2026-11-23: filas, vista previa y reconexión

Solicitud posterior: seguir únicamente en desarrollo. Miniatura visual cuadrada 1:1 recortada con object-fit:cover; fila por imagen con descripción al lado; imagen completa al ampliar. Selección abre modal separado con vista previa completa y mensaje opcional por foto, cancelación y envío. Se conserva carga múltiple, permisos, idempotencia, retorno de cámara y auditoría. No se cambió el formato de imágenes almacenadas. Se liberan también las URLs de vistas previas al reconciliar una carga confirmada cuya respuesta se perdió.

Error informado: logs de desarrollo mostraban P1001 en bootstrap (conexión de base interrumpida); la carga se reproduce correctamente en el entorno actual. Bootstrap y autenticación informan indisponibilidad temporal con 503/DATABASE_UNAVAILABLE; el cliente repite solo la consulta bootstrap una vez tras 1 segundo. No se repite la carga POST. Otros errores permanecen visibles. Prueba HTTP RED→GREEN (antes500, ahora503), prueba navegador con fallo503 inyectado tras guardar y recuperación sin toast de error ni carga duplicada.

Pruebas actuales: 626 unitarias aprobadas, lint con solo dos avisos React preexistentes, compilación aprobada. Prueba real en HTTP LAN móvil: modal separado, retorno de cámara, miniatura cuadrada con texto al lado, foto completa, carga única ante fallo transitorio y eliminación propia. Capturas verificadas visualmente. Únicamente se reinicia el servidor de desarrollo; no se genera paquete ni se despliega producción en este ajuste.

Plan aprobado en el chat: galería de ingreso y seguimiento, PC y celular, PostgreSQL, recepción/admin/técnico asignado cargan, solo admin elimina; 10 fotos/orden, entrada 10 MiB, salida JPEG 2560 px/2 MiB, JPG/PNG/WebP, descripción 500 caracteres. Miniatura 320 px. Fotos autenticadas y carga idempotente. Respaldos SCBACKUP1 por streaming y restauración de respaldos previos a fotos. No actualizar producción.

- [x] API, procesamiento y migración; pruebas de formato, permisos, concurrencia e idempotencia.
- [x] Galería y selección/cámara móvil; pruebas de interfaz.
- [x] Respaldos por streaming y compatibilidad de restauración; pruebas reales aisladas.
- [x] Verificación, revisión y servidor de desarrollo LAN.

Decisiones: reutilizar checkout codex/integracion-ui y preservar cambios locales anteriores. No commit ni push. Servidor y PostgreSQL de desarrollo existentes en tools/development, totalmente separados de producción. Nuevas rutas registradas como módulo como trash.js. Implementación propia en este chat; revisión independiente al finalizar.

Validación pendiente: cámara física debe probarla el usuario desde su teléfono; se automatizará carga móvil y visualización.

Pruebas: 620 unitarias aprobadas, compilación correcta y lint con solo dos avisos React anteriores. Pruebas reales de permisos, reintentos, límite concurrente y papelera aprobadas en PostgreSQL de Windows empaquetado. La primera navegación del navegador esperaba networkidle0, incompatible con SSE permanente: cambiada a domcontentloaded y espera del detalle renderizado. El verificador local antiguo basado en embedded-postgres falla al iniciar su servidor; se está usando el verificador Windows nativo existente.

Revisión independiente: una incidencia importante, APNG no figura como multipágina en Sharp. Prueba con APNG real falló (aceptado indebidamente); se agregó rechazo por chunk acTL y se verificará RED→GREEN. Incidencia menor diferida: al recuperar una carga cuya respuesta se perdió, su vista previa se libera al cerrar la galería en vez de inmediatamente; retención temporal acotada a los archivos seleccionados, sin persistencia fuera del modal. Las imágenes normales abortan y liberan sus URLs al cerrar.

Actualización del usuario: Android/Chrome recargaba al volver de Tomar foto. Reproducción RED en HTTP LAN mediante pagehide/pageshow persisted, borraba archivo y descripción. Causa: DataContext forzaba location.reload. AuthContext ahora sincroniza la sesión sin reemplazar el mismo usuario; DataContext reconecta SSE y refresca en silencio. GREEN en navegador móvil: modal/archivo/descripción conservados y carga correcta después del retorno. Se preserva limpieza al cambiar de usuario.

Cambio expresamente autorizado por el usuario: administrador Y autor pueden eliminar una foto. API comprueba autor dentro de la transacción y mantiene auditoría; botones en galería y vista ampliada. Pruebas de recepción/técnico autor RED→GREEN y prueba real con Técnico Fotos: carga, cancelar y eliminar desde ampliación, sin eliminar fotos del usuario.

Verificación final: 623/623 unitarias, build aprobado, solo 2 avisos React preexistentes. Paquete Windows con PostgreSQL real aprobado (flujo19 subcasos, fotos/roles/reintentos/concurrencia/papelera, escritorio/móvil, respaldo cifrado >256MiB, rollback de archivo incompleto y restauración antigua, herramientas nativas, recuperación y navegador completo). Correcciones posteriores de cámara, autor y APNG verificadas con pruebas específicas y suite completa; se sincroniza el payload sin instalarlo. Producción intacta. Dev en http://192.168.0.88:5175; perfiles Admin Fotos / Recepción Fotos / Técnico Fotos con Fotos2026!, orden OS0017. Servidor PID9580, Vite10920; ambos iniciados ocultos; PostgreSQL solo loopback55439.
