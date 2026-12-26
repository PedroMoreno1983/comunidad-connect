# Respaldo del catálogo de Líder

GitHub conserva el horario de los minutos 41 de cada hora par UTC. Supabase Cron ejecuta
`lider_ops.tick()` cada 15 minutos. Se da preferencia al turno normal durante 15 minutos
tras las dos horas mínimas desde el último inicio. No se recuperan turnos acumulados.

## Instalación

1. Aplicar la migración `20261226045000_lider_rotation_watchdog.sql` en Supabase.
   Al instalar, el primer intervalo de dos horas queda reservado por precaución.
2. Publicar el workflow y el script de reserva en master.
3. Guardar en Vault un token detallado con Actions de lectura y escritura limitado
   a comunidad-connect, con el nombre `lider_rotation_github_token`. Renovarlo antes de que venza.
   Nunca incluir la credencial en SQL versionado, comandos de cron ni entradas de Actions.

El respaldo usa una reserva de un solo uso. La fila se bloquea tanto al pedir un
workflow como al autorizar el rastreo. Un inicio normal invalida la reserva pendiente.
Dos eventos de GitHub pueden crear dos registros en Actions, pero solo uno puede consultar
la tienda. Una nueva ejecución de un job anterior también se omite. La pausa se mantiene
aunque falle la ingesta. La caché de departamentos y el límite por turno no cambian.

## Verificación

Ejecutar `node scripts/test-lider-watchdog.mjs` en la raíz para probar sin red.
Con permisos de administrador se puede consultar el estado sin mostrar el token.

```sql
select checked_at, last_start, last_run, result, dispatched_at, pending is not null as pending
from lider_ops.rotation;
select d.start_time, d.status from cron.job_run_details d join cron.job j using(jobid)
where j.jobname='lider-rotation-watchdog' order by d.start_time desc limit 10;
```

`missing_token` indica que falta la credencial. `github_401` y `github_403` requieren revisar
vigencia y permisos. Ante una respuesta incierta se conserva la reserva dos horas.
Una reserva aceptada por GitHub no acredita la ingesta. Verificar el paso de rastreo
y los productos guardados en Actions. Para detener solo el respaldo ejecutar
`select cron.unschedule('lider-rotation-watchdog');`. Conservar la función de reserva
mientras el workflow la use.
