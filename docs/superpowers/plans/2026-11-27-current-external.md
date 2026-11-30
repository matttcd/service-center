# Externo actual y reasignación de OS0038

Solicitud: enviar Xiaomi Redmi14c OS0038 a otro externo sin preparar retiro; mostrar solo el externo actual arriba y conservar envíos/regresos en Historial. Usuario eligió Isaac.

Producción1.2.23: OS0038 ya estaba devuelto_externo con llegada de Elias registrada. Se utilizó la transición normal de la API con el perfil Mateo, versión esperada de presupuesto y destino en_tercero/Isaac. Verificado por lectura posterior: sin retiro, presupuesto49000 y seña0 conservados, todos los eventos anteriores idénticos y evento nuevo de Isaac por Mateo. No se alteraron otras órdenes ni se autorizaron reparaciones.

Desarrollo1.2.24: ExternalReturnFields ya permite elegir Enviar a otro técnico externo como siguiente paso, sin resultado de reparación ni importe de retiro; se reutiliza. Se corrigió OrderSheet para mostrar solo el nombre de la asignación externa vigente, sin fechas de salida/regreso y sin presentar al externo anterior después de una llegada. Los eventos existentes conservan esas fechas en el historial. No se borran datos de seguimiento necesarios para el flujo.

Verificación RED/GREEN: seis fallos reproducidos antes del cambio; doce pruebas focalizadas aprobadas después, incluyendo el flujo directo existente. Suite completa:811 pruebas en64 archivos, compilación y lint de archivos modificados aprobados. Registros: test-results/external-assignment-{red,green,tests,build}.log. Sin nuevas dependencias ni migraciones.

Los cambios de interfaz siguen en desarrollo; no se publicó el paquete pendiente ni los demás cambios locales. La asignación real de OS0038 sí está aplicada en producción.
