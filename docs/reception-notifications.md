# Avisos de recepción

La campana muestra tareas operativas de las órdenes activas. Recepción y administración tienen acceso; los técnicos no reciben estos avisos. La campana consulta el servidor del local y funciona sin Internet.

Una tarea leída sigue pendiente hasta resolver su causa en la orden. La lectura corresponde al perfil actual. Un presupuesto nuevo o un cambio de cantidades puede generar una tarea nueva. No se muestran datos del cliente, PIN, patrón ni notas en el aviso del sistema operativo.

Los repuestos generan una tarea de entrega al técnico por las cantidades todavía pendientes. Recepción registra la entrega directamente, sin marcar pedidos al proveedor ni llegadas al local. La tarea se resuelve al entregar todas las piezas. Los registros anteriores se conservan en el historial y no se convierten en entregas al técnico.

Quitar una solicitud retira su pendiente, pero el registro anterior sigue visible en la orden. Los repuestos con historial conservan su nombre. Aprobar un presupuesto nuevo no omite las entregas pendientes antes de comenzar la reparación.

## Avisos fuera del sistema

Se activan voluntariamente desde la campana para el perfil y dispositivo actuales. Se necesitan HTTPS, un navegador compatible y conexión a Internet desde el servidor y el dispositivo. En iPhone/iPad, primero agregar el sitio a la pantalla de inicio y abrirlo desde ese ícono. Si el navegador deniega el permiso, habilitarlo en los permisos del sitio.

La aplicación tiene un manifiesto y un trabajador de notificaciones. No guarda páginas ni respuestas autenticadas para trabajar sin conexión. El trabajador no contiene ni guarda credenciales de sesión.

Cerrar sesión o cambiar correctamente de perfil desactiva los avisos del dispositivo antes de cambiar la sesión. Un intento fallido de cambiar de perfil conserva la suscripción anterior. El nuevo perfil debe volver a activar los avisos. La autorización local del trabajador guarda solamente el identificador del perfil y si activó los avisos; los mensajes dirigidos a otro perfil se descartan.

## Persistencia y mantenimiento

Las tareas, lecturas y entregas se guardan en PostgreSQL. La primera reconciliación registra las tareas existentes como línea base sin enviar un aluvión de avisos anteriores. Las tareas posteriores se encolan una vez por suscripción. Reiniciar el servidor o reconectar la página conserva las lecturas y no vuelve a crear las mismas entregas. Cada aviso usa una etiqueta estable para que el navegador reemplace una entrega repetida en caso de una interrupción durante el envío.

El proceso vuelve a comprobar cada tarea, perfil, rol, actividad y versión de contraseña antes de enviar. Omite las tareas resueltas, las que ya leyó el destinatario y las suscripciones del actor que originó el cambio. Los errores de red se reintentan con espera creciente hasta una hora; los endpoints vencidos se eliminan. Una entrega antigua nunca se transfiere al perfil siguiente que use el mismo endpoint.

Las claves VAPID se generan una sola vez en la entrada privada `Config.reception-push-vapid`, separada de la configuración pública. No borrar ni copiar estas claves a la interfaz. Se valida que la clave pública corresponda a la privada. Los endpoints aceptados corresponden exclusivamente a los proveedores HTTPS de Chrome, Firefox, Safari y Windows; se rechazan direcciones arbitrarias, red local, puertos personalizados y credenciales en URL.

El proceso se inicia explícitamente al arrancar el servidor, comprueba pendientes cada 15 segundos y se detiene al cerrar el servidor. Las pruebas importan el módulo sin iniciar temporizadores. Durante una restauración debe pausarse mediante `isPaused`.

## Comprobación manual

1. Abrir la campana con recepción: verificar el número sin leer y las tareas pendientes.
2. Leer una tarea: desaparece del contador sin leer y sigue visible como pendiente.
3. Resolverla desde la orden: desaparece de la campana.
4. Activar avisos con HTTPS; crear desde otro perfil un presupuesto nuevo. El aviso abre la orden y pide iniciar sesión cuando corresponde.
5. Cerrar sesión o cambiar de perfil: no deben seguir apareciendo avisos del perfil anterior. Probar también una contraseña incorrecta al cambiar de perfil.
6. Desconectar Internet: la campana debe seguir funcionando dentro de la red local; al volver la conexión, solamente se envían tareas que todavía estén pendientes.

El envío real depende de permisos y servicios del navegador. Las pruebas automáticas cubren reglas, línea base, repetición/reinicio, reintento, resolución, lectura, revocación de perfil, cambio de propietario y validación de claves y endpoints. No sustituyen una prueba con un teléfono real.
