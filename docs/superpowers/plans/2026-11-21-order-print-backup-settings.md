# Orden, impresión y destino de respaldos

## Alcance

- `OrderDetail`: mostrar Reasignar técnico cuando hay encargado, quitar el acceso duplicado a editar presupuesto.
- `OrderQueue`: mostrar encargado únicamente en En trabajo.
- `PrintOrderPanel`, `utils/print`, API de impresión: checkbox Imprimir etiqueta activado inicialmente; `includeLabel` booleano con valor predeterminado true para compatibilidad. Las plantillas nunca generan etiqueta.
- `backups.js`: reutilizar exportación cifrada y respaldo interno; destino configurable en Config, con fallback al entorno existente.
- Ajustes: sección Copias de seguridad con selector de carpetas del servidor. Solo administración puede explorar y guardar destinos.
- La carpeta elegida contiene un subdirectorio ServiceCenter para evitar rotar archivos ajenos. Validar carpeta absoluta, existencia y escritura antes de persistir; mantener respaldo interno si falla la exportación.

## Verificación

1. Agregar regresiones de menú, cola e impresión; comprobar fallos y aplicar cambios.
2. Probar destino con directorios temporales, rechazo de rutas inválidas y copia adicional; comprobar permisos HTTP de los nuevos endpoints.
3. Probar navegador con datos ficticios: asignación, checkbox activado/desactivado y selección de carpeta.
4. Ejecutar pruebas pertinentes, lint, compilación y diff check. Reiniciar solo desarrollo para probar API actualizada.

No desplegar, imprimir físicamente ni elegir una carpeta real de Drive sin la selección del usuario.
