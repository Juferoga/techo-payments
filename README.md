# techo-payments

Servicio de Techo, una plataforma de arriendos para estudiantes. Maneja las cuentas de cobro, los pagos
simulados, la mora y los recibos. Escucha en el puerto 8202 y usa NestJS, TypeScript y Node.

> Proyecto académico con datos falsos. No es un canal oficial de la Universidad Distrital, no mueve dinero
> real y sus recibos no tienen validez legal ni contable.

## Cómo se corre

El servicio no crea tablas: necesita el esquema `payments` ya migrado por `techo-db`, además de las colas,
el almacenamiento S3 y `contracts`. Las variables están en [.env.example](.env.example), con los nombres
que se usan dentro de la red de Compose.

```sh
docker build -t techo/payments:dev .
docker run --rm --env-file .env --network <red-de-compose> -p 127.0.0.1:8202:8202 techo/payments:dev
```

Responde `GET /health` y `GET /metrics`. El resto de la interfaz está en
[openapi/openapi.yaml](openapi/openapi.yaml). `/health` solo dice si el proceso responde: no comprueba la
base, las colas ni `contracts`.

## Cómo se prueba

```sh
docker build --target test .
```

La etapa revisa los tipos, corre Vitest y falla si baja la cobertura (85 % de líneas, sentencias y
funciones, y 80 % de ramas). Las pruebas usan dobles para Postgres, las colas, S3 y `contracts`. Los dobles
no ejecutan SQL: tras cambiar un repositorio o un bloqueo, pruébalo contra un Postgres desechable con las
migraciones de `techo-db`.

Después de cambiar `package.json`, genera de nuevo el lockfile:

```sh
docker build --target lockfile --output type=local,dest=. .
```

Se usa Vitest porque `cockatiel` 4.0.0 se publica solo como módulo ES y Vitest lo carga sin transformarlo.

## Reglas que conviene saber

El contrato HTTP manda. Donde no dice nada, el servicio hace esto:

| Tema | Comportamiento |
| --- | --- |
| Generación | Un contrato activo cuya vigencia no toca el periodo no se cobra y cuenta en `skipped`, igual que uno ya cobrado. No se prorratea. Cada cuenta se guarda en su propia transacción |
| `dueWithinDays` | Cuentas con saldo que vencen entre hoy y hoy más esos días. No incluye las ya vencidas |
| Saldo | `overdueAmount` suma las cuentas en `OVERDUE`. `nextDueDate` es el vencimiento más cercano, de hoy en adelante, entre las cuentas abiertas que no están en mora |
| Mora | Una cuenta entra en mora cuando `asOf` es posterior al vencimiento. `evaluated` cuenta las cuentas sin pagar y `overdue` las vencidas en esa fecha |
| Interés | Se calcula por tramos entre abonos, como dice el contrato, con la fecha de Bogotá de cada `paid_at`: el día del abono todavía usa el saldo anterior. Los días del ítem son los que tuvieron saldo de canon. Nunca queda por debajo de lo que ya se abonó al interés, aunque cambie la tasa o la fecha de evaluación |
| Cuenta pagada | No se vuelve a evaluar. Si pagas todo el saldo, no se cobran los días posteriores a la última evaluación; si no hubo ninguna, no hay interés |
| Estados | Un abono a una cuenta en mora la deja en `OVERDUE` hasta que se paga toda |
| Referencia | Si no envías `reference`, el servicio genera una con el prefijo `SIM-` |
| Llave de idempotencia | De 1 a 255 caracteres ASCII imprimibles. Se compara con la cuenta, el valor, el medio y la referencia enviados. Solo se guarda si el pago se registra: tras un error puedes reutilizarla. La respuesta repetida tiene el mismo contenido y código; el orden de las claves JSON puede cambiar |
| Recibo | `attempts` cuenta las solicitudes enviadas. Mientras haya reintentos automáticos queda en `REQUESTED`; al fallar la tercera pasa a `FAILED`. Cada reintento manual envía una solicitud más. El reintento automático no espera |
| Consecutivo | `TECHO-<año>-<6 dígitos>`, con el año de Bogotá del pago. Un bloqueo consultivo de Postgres por año ordena los pagos hasta confirmar la transacción: no hay huecos ni repetidos y no hacen falta tablas ni secuencias nuevas. A cambio, los pagos de un mismo año se registran de uno en uno |
| URL de descarga | Vence en 5 minutos y se firma con `S3_PUBLIC_ENDPOINT`. El servicio no usa `S3_ENDPOINT` porque no llama a S3 |
| Outbox | El relevo reintenta sin límite y guarda `attempts` y `last_error`. No borra los eventos ya publicados |

## Observabilidad

Cada petición deja una línea JSON con `requestId`, `traceId`, `method`, `route`, `status` y `durationMs`,
sin datos personales, cuerpos ni cabeceras; `/health` y `/metrics` no se registran. `route` es la plantilla.
Vale `unmatched` en rutas desconocidas y cuando el cuerpo no se puede leer, porque se rechaza antes de
elegir la ruta. Un error 5xx agrega otra línea con la causa.

`/metrics` incluye `outbox_published_total` y `outbox_failed_total` por `event_type`.

## Llamadas a contracts

Solo la generación consulta `contracts`: `GET /leases?status=ACTIVE`, por páginas de 100. Cada intento
espera hasta 3 s y hay hasta 2 reintentos con espera exponencial. Tras 5 fallos transitorios seguidos el
circuito se abre 10 s. Viajan `X-Request-Id`, un `traceparent` hijo, `tracestate`, `X-Client` y
`Remote-User`.

## Para integrarlo

| Qué | Valor |
| --- | --- |
| Puerto | 8202 |
| Necesita | `postgres` con las migraciones aplicadas, `queue` con las tres colas, `contracts` para generar cuentas y, para descargar recibos, `s3` |
| Variables obligatorias | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_SCHEMA`, `DB_USER`, `DB_PASSWORD`, `CONTRACTS_URL`, `AWS_REGION`, `EVENT_PUBLISHER`, `QUEUE_RECEIPT_RESULTS_URL`, `S3_BUCKET` |
| Con `sqs-routes` | además `EVENT_ROUTES_FILE`, que en la imagen es `/app/config/event-routes.json`, `QUEUE_NOTIFICATIONS_URL` y `QUEUE_RECEIPT_REQUESTS_URL` |
| Con `sns` | además `SNS_TOPIC_ARN` |
| Opcionales | `PORT`, `SQS_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`; en local, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` |
| Contexto de construcción | solo esta carpeta |
| Salud | `wget -q -O /dev/null http://127.0.0.1:8202/health` dentro del contenedor |

`config/event-routes.json` es una copia de `contratos/eventos/rutas.json`.

La conexión con Postgres no configura TLS. Antes de usar el servicio con una base administrada que lo
exija, hay que agregarlo.

Los patrones del código están en [PATRONES.md](PATRONES.md).

## Licencia

El código y el contenido propio de este repositorio se publican bajo la
[GNU General Public License, versión 2](LICENSE) (SPDX `GPL-2.0-only`).

Las dependencias que se instalan al construir la imagen conservan sus propias licencias y no se
redistribuyen en este repositorio.

Aviso académico: Techo es un proyecto académico, con personas, direcciones y pagos inventados. No es un
canal oficial de la Universidad Distrital.
