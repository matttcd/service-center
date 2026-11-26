# Llegada neutral de técnico externo

**Objetivo:** registrar primero la llegada física, siempre en devuelto_externo (Regresó de externo), y decidir después. Reutilizar el estado y la operación de regreso existentes; sin estados ni columnas nuevas.

- Registrar regreso guarda fecha, responsable e historial y quita la asignación interna; conserva trabajo, presupuesto y aprobación previos como referencia. Nunca decide Listo ni entrega física automáticamente.
- Desde el estado neutral: enviar a otro externo para revisión/cotización, volver al taller sin asignar, preparar retiro reparado/sin reparar o actualizar presupuesto. Cerrar la ventana mantiene la decisión pendiente.
- Otro externo queda pendiente de elegir destinatario y confirmar salida; no inventar fecha de salida. La llegada anterior queda en el historial. Nuevo presupuesto requiere nuevo aviso y aprobación; un presupuesto pendiente durante el envío no queda aprobado al recibirlo.
- Preparar retiro no registra una entrega física ni un cobro. Retiro sin reparar solicita un cargo explícito, incluido cero.
- Proteger versión del presupuesto y del envío (nombre y fechas del externo), roles e idempotencia de la llegada. Resolución no reescribe la fecha de llegada.

## Trabajo

- [x] Pruebas rojas de llegada neutral, resolución posterior, preservación de datos/fecha y salto de estados rechazado.
- [x] Separar llegada y resolución en servicio/FSM; selector de siguiente paso antes de preguntar resultado de reparación.
- [x] Pruebas unitarias, PostgreSQL y navegador para reenvío a otro externo, retiro y taller.
- [x] Revisión y paquete 1.2.24 actualizado junto con entrega directa de repuestos. Sin instalar ni tocar equipos reales.

## Restricciones

Preservar el checkout compartido, sin commits/reset. Nunca tools/apply-maintenance.ps1. Producción continúa en 1.2.23 hasta que el usuario autorice instalar.

## Verificación final

- `npm test`: 788 pruebas aprobadas. `npm run build` y `npm run lint`: salida 0 (lint conserva advertencias de archivos previos y herramientas del skill).
- `node scripts/verify-local.mjs --reception --external-return`: 20 pruebas PostgreSQL, regreso externo con versión por envío, reintento idéntico, historial, aprobación, retiro y navegador de recepción/móvil aprobados. También restauración de base anterior y entrega directa de repuestos. Base y procesos descartables cerrados.
- `node tests/integration/external-quote-browser.mjs`: diagnóstico externo, selección explícita y nuevo presupuesto al regresar aprobados.
- Revisión independiente final: sin bloqueos. Se corrigieron la ruta antigua de llegada, el reintento con versión previa, el borrador de otra versión y la mezcla de presupuesto con retiro.
- Volver al taller sin precio implica revisión antes de reparar. Un presupuesto revisado durante el envío conserva su aprobación pendiente al llegar y al decidir el destino.
- Paquete pendiente `1.2.24-1f615cdd501d`; fuentes comparadas con el checkout y archivos ajenos comparados con el paquete 1.2.23. Sin instalación.
- `node scripts/windows/verify-package.mjs --integrity-only`: aprobado; extracción, actualización selectiva, conservación de archivos ajenos, integridad y exclusión de secretos verificadas en directorios de prueba.
