# Entrega directa de repuestos al técnico

**Objetivo:** recepción registra solamente la entrega al técnico, sin pedidos al proveedor ni llegadas al local. Mantener solicitudes, cantidades parciales, responsable, destinatario, correcciones e historial.

**Diseño:** quantity es lo solicitado y handedQty lo entregado. Los contadores y movimientos antiguos de proveedor se conservan como historia; no cuentan como entrega al técnico. Cambiar la restricción SQL para permitir entrega directa hasta quantity. Reutilizar el movimiento entrega, su idempotencia y el bloqueo transaccional de la orden. No agregar estados ni dependencias.

El técnico puede retomar cuando no hay cantidades pendientes de entregar. Revalidar bajo el bloqueo de la orden para evitar carreras con correcciones. Si se corrige una entrega luego de retomar, la orden vuelve a Falta de repuestos conservando técnico y presupuesto.

- [x] Pruebas rojas de entrega directa/parcial/corrección, compatibilidad histórica, aviso único y controles de recepción/técnico.
- [x] Migración no destructiva, dominio compartido y servicio de repuestos; bloqueo de reanudación y control de concurrencia.
- [x] Simplificar listado y grupos a solicitados/pendientes/entregados; mantener historial anterior de lectura y corregir entregas.
- [x] Pruebas unitarias, lint/build, circuito de PostgreSQL y navegador con base aislada. No tocar órdenes reales.
- [x] Preparar paquete posterior a 1.2.23. La instalación es un paso aparte y necesita autorización del usuario.

## Restricciones

- Conservar checkout y cambios existentes; sin commits ni limpieza.
- Nunca ejecutar tools/apply-maintenance.ps1.
- Las migraciones de restricciones SQL deben ejecutarse también al adoptar un esquema cuyo historial de migraciones se perdió.
- No convertir llegadas antiguas en entregas ficticias. Ninguna reescritura masiva de saldos o movimientos históricos.

## Verificación

- npm run check: 767 pruebas aprobadas, lint sin errores y build correcto.
- PostgreSQL temporal: 20 comprobaciones del circuito completo aprobadas, incluidos entrega directa y bloqueo para retomar antes de la entrega.
- Adopción/restauración de copia antigua aprobadas. Movimientos y saldos de proveedor conservados. Prueba SQL nativa: permite entregar sin existencias registradas y rechaza entregar más que lo solicitado; transacción de prueba revertida.
- API y navegador reales del entorno temporal: parciales, reintentos concurrentes, idempotencia, roles, destinatario, corrección tras retomar y resolución del aviso de recepción aprobados. Recepción entrega desde el listado y el técnico retoma luego, sin pasos de proveedor.
- Capturas revisadas: test-results/reception/parts-desktop.png y parts-mobile.png. Datos sintéticos; sin desbordes de pantalla.
- Se actualizó la prueba antigua que intentaba corregir movimientos de proveedor: ahora verifica que permanezcan de lectura y se conserven, según el flujo nuevo. La primera corrida se detuvo allí; la corrida final completa pasó y cerró sus procesos y base descartables.
- La comparación antes/después de una futura instalación incluye SparePartMovement y OrderPartsRequest, además de las demás tablas de negocio.
- Producción permanece en 1.2.23. No se modificaron equipos reales ni se ejecutó una instalación durante este cambio.
- Revisión independiente: se detectaron y corrigieron dos casos. La entrada a en_reparacion ahora exige las entregas desde cualquier estado, también tras cambiar/aprobar presupuesto, con nueva lectura bajo bloqueo. Se permite resolver la entrega tras devolver al taller. Los nombres con historial no se cambian; archivar conserva el registro visible de lectura en la orden.
- Revisión posterior de las correcciones sin bloqueos. Se conserva el comportamiento existente al reasignar técnicos; no se agregó otro circuito de traspaso físico entre técnicos. Producción y datos reales quedaron fuera de la revisión y no se modificaron.
- Verificación final: 775 pruebas, lint y build aprobados. Se repitió PostgreSQL/navegador completos con presupuesto revisado/aprobado y repuestos pendientes, nombre histórico inmutable y movimientos accesibles tras archivar: todo aprobado. El entorno temporal se cerró correctamente.
- Candidato Windows 1.2.24 preparado en tools/windows-build-EUldfU/payload, metadatos release/direct-parts-build.json. La revisión inicial del paquete fue sustituida con tools/finalize-direct-parts-update.mjs después de resolver los hallazgos. Se compararon SHA-256 de servidor, dominio, migración, HTML compilado y documentación con los archivos actuales. No ejecutar el finalizador otra vez: su guarda corresponde al candidato anterior.
- No se preparó ni ejecutó un comando de instalación de 1.2.24. Al pedir el usuario instalar, usar release/direct-parts-build.json y comprobar la versión instalada actual. No volver a ejecutar la corrección de OS0064 del despliegue anterior.
