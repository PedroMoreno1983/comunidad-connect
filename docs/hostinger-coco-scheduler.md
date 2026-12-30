# Scheduler de CoCo en el VPS de Hostinger

Vercel Hobby solo permite un cron al día. La revisión diaria sigue en
`vercel.json` (`0 12 * * *`, 09:00 en Chile). Para que los recordatorios y las
propuestas proactivas se miren cada 15 minutos, el VPS llama al mismo endpoint.

## Secreto

El endpoint acepta `Authorization: Bearer`. Sirve `SCHEDULER_SECRET` o, si no
está, `CRON_SECRET` (el que ya usa Vercel). No hace falta un secreto nuevo.

En el VPS, un archivo que solo lee root:

```bash
sudo install -m 600 /dev/null /etc/convive/scheduler.env
sudoedit /etc/convive/scheduler.env
```

Contenido, sin commitearlo:

```bash
SCHEDULER_SECRET=el mismo valor que CRON_SECRET en Vercel
SITE_URL=https://conviveconnect.com
```

En Vercel, si quieres un secreto distinto para el VPS, define `SCHEDULER_SECRET`.
El cron de Vercel sigue enviando `CRON_SECRET` y también es válido.

## Script

Copia `docs/scripts/coco-scheduler.sh` a `/opt/convive/coco-scheduler.sh` y
dale permiso de ejecución (`chmod 755`). El script no imprime el secreto ni la
respuesta. Copiarlo con LF, no CRLF: con CRLF el shebang falla y cron no avisa
(`.gitattributes` lo fuerza para los `.sh`).

Cada ejecución deja una línea en `/var/log/coco-scheduler.log` con la hora UTC,
el código HTTP y la duración; `/etc/logrotate.d/coco-scheduler` lo rota cada mes.
Para ver si está sano: `tail /var/log/coco-scheduler.log` y buscar algo que no
sea `200`.

## Crontab

```cron
*/15 * * * * /opt/convive/coco-scheduler.sh
```

`mode=all` evalúa las reglas ya vencidas (recordatorios incluidos) y, además,
deja propuestas al administrador: gastos vencidos y reservas pendientes. No
avisa a residentes ni aprueba reservas. Si el curl se repite dentro de los
mismos 15 minutos, la segunda llamada responde sin volver a trabajar.

Las propuestas se confirman o se descartan en `/admin/coco-actividad`.

### Reintento de rutinas

Un fallo al leer asambleas o reservas no se interpreta como cero. El scheduler deja el turno pendiente y lo cuenta en `routines.pendingRetry`. La migración `20261207033500_coco_routine_delivery.sql` confirma el aviso en la app junto con el próximo horario; si la inserción falla se reintenta desde el mismo turno y, si ya se confirmó, no duplica el aviso. Aplicar la migración antes de activar el nuevo servicio.
