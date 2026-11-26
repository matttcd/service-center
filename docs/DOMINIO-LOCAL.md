# Dominio privado del taller

Dirección: `https://taller.gringocelulares.com`.

El Huawei HG8145X6-10 del local tiene una entrada en **Network Application → DNS Configuration**: `taller.gringocelulares.com` apunta a `192.168.0.88`. Los dispositivos deben usar el DNS del router `192.168.0.1`. No se agregaron registros DNS públicos ni reglas de acceso desde Internet. El dominio público y la tienda siguen administrados por Empretienda.

El servidor reutiliza la autoridad certificadora local existente de Service Center. Caddy conserva también los accesos por IP, localhost y HTTP del local. La configuración está en `C:\ProgramData\ServiceCenter\config\Caddyfile`; la dirección principal se registra en `installation.json` y en el registro de instalación.

## Otros dispositivos

Instalar una sola vez el **certificado público** `service-center-root.crt` del local, usando un medio de confianza. La copia original está en `C:\ProgramData\ServiceCenter\public`; se entrega otra copia en `release\service-center-root.crt` del proyecto. Nunca compartir la carpeta `tls`, archivos de claves privadas ni `config\service.json`.

- Windows: importar en **Entidades de certificación raíz de confianza**. La PC servidora ya confía en este certificado.
- Android: usar la opción del sistema para instalar un **certificado CA**. La ubicación cambia según el fabricante.
- iPhone/iPad: instalar el perfil y habilitar la confianza en **Ajustes → General → Información → Ajustes de confianza de certificados**. Para Web Push, agregar el sistema a la pantalla de inicio y abrirlo desde ese ícono.

El nuevo dominio es un origen distinto de la dirección IP: iniciar sesión y activar los avisos desde la campana en ese nuevo enlace. Los datos de las órdenes siguen en la misma base.

## Comprobación y mantenimiento

`Resolve-DnsName taller.gringocelulares.com -Server 192.168.0.1` debe devolver `192.168.0.88`. HTTPS debe abrir sin advertencias una vez instalado el certificado. No omitir las advertencias del navegador como sustituto de instalar correctamente el certificado.

El script `tools\enable-workshop-domain.ps1` respalda los archivos de configuración en `config\network-backup-FECHA`, valida Caddy, reinicia solo el servicio HTTPS, comprueba el certificado y restaura la configuración anterior si falla. No modifica órdenes, clientes, contraseñas ni la base de datos.

Verificación del 25/11/2026: DNS del router devuelve `192.168.0.88`; el DNS público devuelve NXDOMAIN para este subdominio. HTTPS validó el certificado en Windows y abrió el ingreso del sistema en Edge. Continúan funcionando IP, localhost y HTTP 8088. Se conservó la misma CA y el firewall privado con alcance LocalSubnet.

La interfaz Wi-Fi usa DHCP. La reserva de `192.168.0.88` en el router quedó sin confirmar: se detuvo esa comprobación secundaria al detectarse uso simultáneo del navegador. No afirmar que la reserva esté creada hasta revisar la lista de asignaciones estáticas.
