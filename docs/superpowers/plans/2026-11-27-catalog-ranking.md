# Ranking del formulario y Métricas

Solicitud: al seleccionar una marca, ordenar los modelos con el mismo criterio del ranking de Métricas.

Causa comprobada en producción: Métricas cuenta órdenes no eliminadas, mientras el catálogo ordenaba por usage acumulado al crear ingresos. Las bajas y correcciones de modelo no ajustaban esos contadores. Ejemplo: Galaxy A22 acumulaba4 usos y tenía3 órdenes vigentes.

Corrección en desarrollo: loadCatalog obtiene las frecuencias desde Order mediante groupBy, con deletedAt nulo y el tipo de dispositivo solicitado. Mantiene la identidad marca/modelo/tipo, los modelos de catálogo sin usos y el desempate alfabético. El formulario conserva su selección de marca y sus diez modelos frecuentes. Sin migraciones ni cambios de datos históricos.

Pruebas: dos fallos RED reproducidos;178 pruebas del servidor y813 de la suite completa aprobadas. Compilación y lint aprobados. Se añadió una prueba en PostgreSQL descartable que crea3 ingresos Popular y1 Nuevo, elimina y corrige ingresos para invertir el ranking y restaura una baja para verificar el empate y el conteo de Métricas. Verificación local de API, migraciones, restauración cifrada y repuestos anteriores completada. Se añadió --api-only al verificador existente para omitir recorridos de navegador en pruebas de servidor.

Registros: test-results/catalog-ranking-{red,green,tests,build,integration}.log. Producción1.2.23 no se actualizó; solo se consultaron sus rankings para diagnosticar. No se modificaron órdenes reales ni se regeneró el paquete pendiente.
