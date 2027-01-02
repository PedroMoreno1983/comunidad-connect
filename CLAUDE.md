# CLAUDE.md — ComunidadConnect

Archivo maestro del proyecto para agentes de IA (Antigravity, Claude Code, Cursor, etc.).
Lee este archivo completo antes de modificar cualquier cosa.

---

## Descripción del Proyecto

**ComunidadConnect** (CoCo) es una plataforma SaaS multi-tenant para gestión de condominios en Chile.
Combina gestión de residentes, pagos, amenidades, IoT, marketplace vecinal y un agente de IA conversacional.

- **URL producción:** https://conviveconnect.com
- **Repositorio:** `c:\Users\pedro.moreno\Documents\GitHub\comunidad-connect`
- **Deploy:** Vercel (automático desde master)

---

## Stack Técnico

| Capa | Tecnología | Versión |
|---|---|---|
| Framework | Next.js (App Router) | 16.1.6 |
| Runtime | React | 19.2.3 |
| Lenguaje | TypeScript (strict) | ^5 |
| Estilos | Tailwind CSS | v4 |
| Animaciones | Framer Motion | ^12 |
| Base de datos | Supabase (PostgreSQL) | ^2.95 |
| Auth | Supabase Auth + SSR | — |
| Storage | Supabase Storage | — |
| IA Agent | Anthropic Claude | @anthropic-ai/sdk ^0.89 |
| Email | Resend | ^6.9 |
| Iconos | Lucide React | ^0.563 |
| Gráficos | Recharts | ^3.7 |
| Mobile | Capacitor (Android + iOS) | ^8.1 |
| Markdown | react-markdown + remark-gfm | — |

---

## Variables de Entorno Requeridas

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=

# IA
ANTHROPIC_API_KEY=       # Motor principal del agente CoCo
OPENAI_API_KEY=          # Si está, el chat de CoCo usa OpenAI (gpt-5.4-mini, o COCO_OPENAI_MODEL) antes que Claude
COCO_CHAT_PROVIDER=      # Opcional. 'anthropic' usa Claude en el chat de CoCo aunque exista OPENAI_API_KEY
GEMINI_API_KEY=          # Legado / fallback + extracción de PDFs escaneados + notas de voz (chat y WhatsApp)
DEEPSEEK_API_KEY=        # Opcional. Tareas simples de solo texto; sin ella caen a Claude Haiku
NORMA_MCP_KEY=           # Investigación jurídica de CoCo en Norma (jurisprudencia, dictámenes CGR, UF/UTM). Sin ella, solo BCN

# Emails
RESEND_API_KEY=          # Proveedor de emails transaccionales (también baja los adjuntos de boletas recibidas)
BILLS_INBOUND_DOMAIN=    # Dominio donde Resend recibe las boletas (subdominio con MX o <id>.resend.app)
RESEND_INBOUND_WEBHOOK_SECRET= # whsec_… del webhook email.received → /api/inbound/bills

# WhatsApp (ver docs/whatsapp-twilio-webhook.md)
COCO_WHATSAPP_FROM=      # Número compartido con Norma (+56 9 9947 4056)
COCO_TWILIO_AUTH_TOKEN=  # Token del Twilio de DataWise: valida la firma del reenvío de Norma
TWILIO_ACCOUNT_SID=      # Vía directa (cuenta de un compañero, en desuso)
TWILIO_AUTH_TOKEN=
TWILIO_WHATSAPP_FROM=
WHATSAPP_WEBHOOK_SECRET=
COCO_GUEST_MONTHLY_COST_CENTS= # Opcional. Tope mensual de IA con números sin comunidad, en centavos de dólar (1000 = US$10)
TWILIO_WHATSAPP_PAYMENT_CONTENT_SID=   # Plantilla de aviso de cobro (fuera de la ventana de 24 h)
TWILIO_WHATSAPP_NOTICE_CONTENT_SID=    # Plantilla de aviso general

# Push (app nativa, ver docs/android-google-play.md)
FIREBASE_PROJECT_ID=                 # convive-login. Con las dos siguientes, Vercel entra a Firebase sin clave (OIDC)
FIREBASE_SERVICE_ACCOUNT_EMAIL=      # firebase-adminsdk-fbsvc@convive-login.iam.gserviceaccount.com
FIREBASE_WORKLOAD_IDENTITY_PROVIDER= # projects/948751568382/locations/global/workloadIdentityPools/vercel/providers/vercel
FIREBASE_SERVICE_ACCOUNT= # Alternativa fuera de Vercel: JSON de la clave en una línea (la organización de Google prohíbe crear claves)
PUSH_DISPATCH_SECRET=    # Igual al secreto push_dispatch_secret de Supabase Vault: autentica al trigger que despacha

# Pagos (pendiente credenciales Haulmer/Tuu)
HAULMER_ACCOUNT_ID=
HAULMER_SECRET_KEY=
HAULMER_ENVIRONMENT=production
PARKING_HAULMER_ENABLED=   # Opcional. 'true' habilita Haulmer para arriendos de estacionamiento (además la comunidad debe elegirlo). Sin esto, se cargan a gastos comunes

# Deploy
NEXT_PUBLIC_SITE_URL=    # https://conviveconnect.com
```

---

## Arquitectura y Reglas Fundamentales

### 1. Estructura de directorios

```
src/
├── app/
│   ├── (auth)/          # Login, registro, recuperación de clave
│   ├── (dashboard)/     # Todas las rutas protegidas del dashboard
│   │   ├── home/        # Dashboard principal
│   │   ├── marketplace/ # Compraventa vecinal
│   │   ├── amenities/   # Reservas de instalaciones
│   │   ├── votaciones/  # Votaciones comunitarias
│   │   ├── expenses/    # Gastos comunes
│   │   ├── feed/        # Anuncios y comunicaciones
│   │   ├── chat/        # CoCo AI Agent
│   │   ├── social/      # Red social del condominio
│   │   ├── directorio/  # Directorio de residentes y proveedores
│   │   ├── services/    # Solicitud de servicios (plomería, etc.)
│   │   ├── admin/       # Panel administrador
│   │   ├── concierge/   # Panel conserje
│   │   ├── resident/    # Panel residente
│   │   └── superadmin/  # Panel super-administrador global
│   ├── api/             # Route Handlers de Next.js
│   └── page.tsx         # Landing page pública
├── lib/
│   ├── api.ts           # ← Barrel: re-exporta src/lib/api/*. No agregues código aquí
│   ├── api/             # ← Services de datos, un archivo por dominio (ver "Patrón de Services")
│   ├── types.ts         # ← TODOS los tipos TypeScript centralizados
│   ├── agentBrain.ts    # Lógica del agente de supermercado/recetas
│   ├── supermarket/     # Dominio del supermercado: canasta, catálogo, GTIN, compra comunitaria, carro remoto
│   ├── authContext.tsx  # Contexto global de autenticación
│   ├── supabase.ts      # Cliente Supabase (cliente)
│   └── config.ts        # Configuración global del proyecto
├── components/          # Componentes reutilizables
└── hooks/               # Custom React hooks
```

### 2. Reglas de arquitectura — NO ROMPER

- **Las páginas NO hacen llamadas directas a Supabase.** Toda lógica de datos va encapsulada en un `Service` dentro de `src/lib/api/<dominio>.ts` y se importa desde `@/lib/api`.
- **Todos los tipos van en `src/lib/types.ts`.** No definir tipos inline en componentes o páginas.
- **Las rutas de API van en `src/app/api/`** como Route Handlers de Next.js (`route.ts`).
- **`src/lib/supabase.ts`** exporta el cliente Supabase — importar siempre desde ahí, nunca instanciar Supabase directamente.
- **No usar `any` en TypeScript.** El modo strict está activo.

### 3. Patrón de Services (`src/lib/api/`)

`src/lib/api.ts` es solo un barrel (`export * from './api/<dominio>'`); el código vive en `src/lib/api/`. Los consumidores importan siempre desde `@/lib/api`, nunca desde `@/lib/api/<dominio>`.

| Archivo | Services |
|---|---|
| `finance.ts` | `FinanceCommitteeService`, `ExpensesService`, `AdminFinanceService`, `ResidentFinanceService` |
| `invoicing.ts` | `InvoicingService` |
| `users.ts` | `AdminUsersService`, `DirectoryService`, `ProfileService` |
| `community.ts` | `CommunityCollaborationService` |
| `dashboard.ts` | `HomeService`, `AdminDashboardService` |
| `announcements.ts` | `AnnouncementsService` |
| `maintenance.ts` | `MaintenanceService` |
| `coco-cases.ts` | `CocoCasesService` |
| `water.ts` | `WaterService` |
| `marketplace.ts` | `MarketplaceService`, `MarketplaceMessagingService` |
| `amenities.ts` | `AmenitiesService` |
| `polls.ts` | `PollsService` |
| `platform.ts` | `NavigationService`, `ProductCapabilitiesService`, `CommercialService`, `ApiKeysService`, `OversightLinksService` |
| `supermarket.ts` | `SupermarketCartService`, `SupermarketCatalogService`, `SupermarketComparatorService`, `SupermarketGroupService` |
| `parking.ts` | `ParkingService` |
| `storage.ts` | `StorageService` (bodegas: arriendo mensual entre vecinos, cobrado en gastos comunes) |
| `deals.ts` | `CommunityDealsService` (convenios: feria en el edificio, servicios en bloque, ingresos por espacios) |
| `access.ts` | `IntercomService`, `AccessGateService` |
| `bills-inbox.ts` | `BillsInboxService` (boletas de luz, agua y gas que llegan solas por correo) |
| `boats.ts` | `BoatsService` (embarcaciones, módulo "Vida junto al lago") |
| `utilities.ts` | `UtilityAccountsService` (Mis servicios: cuentas personales de luz, agua y gas, privadas del residente) |
| `concierge.ts` | `InvitationService`, `VisitorService`, `PackageService`, `ConciergeService` (invitaciones QR, visitas y encomiendas) |
| `social.ts` | `SocialService` (red social del condominio) |
| `assemblies.ts`, `unit-rights.ts` | `AssemblyService`, `UnitRightsService` (asambleas y derechos por unidad) |
| `committee-digest.ts` | `CommitteeDigestService` (informe al comité) |
| `parking-payouts.ts` | `ParkingPayoutService` (pagos a dueños de estacionamientos) |
| `provider-directory.ts` | `providersService`, `serviceRequestsService` (directorio de proveedores y solicitudes del residente) |
| `coco-quality.ts` | `CocoQualityService` ("¿Te sirvió?" y cuántas consultas resuelve CoCo; el resultado de cada turno se decide en `src/lib/coco/turnOutcomes.ts`) |
| `voice.ts` | `VoiceService` (notas de voz del chat de CoCo a texto) |
| `_shared.ts` | Helpers internos usados por más de un dominio (`readApi`, `financeWrite`, `isUuid`, `textValue`, `nullableText`, `mapCocoCase`, `DbRow`). No se re-exporta. |

Dónde agregar código nuevo:
- **Función de un dominio existente:** agrégala al Service de su archivo.
- **Dominio nuevo:** crea `src/lib/api/<dominio>.ts` y suma `export * from './api/<dominio>';` en `src/lib/api.ts`.
- **Helper:** privado en el archivo de su dominio; súbelo a `_shared.ts` solo si lo usa más de un dominio. `_shared.ts` no importa de otros módulos de `api/`.
- **Dependencias entre dominios:** importa el Service del archivo hermano (`import { ResidentFinanceService } from './finance'`). Evita ciclos; si dos dominios se necesitan mutuamente, mueve lo común a `_shared.ts`.
- `qa:architecture-boundaries` verifica que `api.ts` siga siendo solo barrel, que ningún archivo de `src/lib/api/` pase de 1.500 líneas y que ninguna pantalla importe de `src/lib/services/` (ahí queda solo código de servidor con `import "server-only"`).


Todos los servicios siguen este patrón:

```typescript
export const XxxService = {
  async getItems() { ... },
  async createItem(data: Partial<XxxType>) { ... },
  async updateItem(id: string, data: Partial<XxxType>) { ... },
};
```

Services existentes:
- `WaterService` — Lecturas de agua e IoT
- `MarketplaceService` — Artículos de compraventa
- `AmenitiesService` — Amenidades y reservas
- `PollsService` — Votaciones
- `ExpensesService` — Gastos comunes (pagos via Haulmer, pendiente de permisos)
- `AnnouncementsService` — Anuncios del feed

---

## Sistema de Roles

| Rol | Acceso | Notas |
|---|---|---|
| `superadmin` | Panel global `/superadmin` | Gestionado via `SUPERADMIN_EMAILS` en middleware |
| `admin` | Panel administrador `/admin` | Gestión del condominio |
| `resident` | Módulos de residente `/resident` | Residente/propietario |
| `concierge` | Panel conserje `/concierge` | Conserjería y accesos |

La validación de roles de superadmin ocurre en `src/proxy.ts`.
La validación de roles internos (admin/resident/concierge) ocurre en `src/lib/authContext.tsx`.

---

## Convenciones de Naming

| Elemento | Convención | Ejemplo |
|---|---|---|
| Services | `XxxService.metodoCamelCase()` | `PollsService.getActivePolls()` |
| Componentes | PascalCase | `BookingCard.tsx` |
| Hooks | `useXxx` | `useAuth()` |
| Tipos | PascalCase | `MarketplaceItem` |
| Archivos de página | `page.tsx` | `src/app/(dashboard)/home/page.tsx` |
| Route handlers | `route.ts` | `src/app/api/search/route.ts` |
| Tablas Supabase | snake_case | `marketplace_items`, `poll_options` |
| Columnas Supabase | snake_case | `unit_id`, `created_at` |

---

## Estado de los Módulos

| Módulo | Ruta | Estado | Datos |
|---|---|---|---|
| Home Dashboard | `/home` | ✅ Activo | Supabase real |
| Marketplace | `/marketplace` | ✅ Activo | Supabase real |
| Amenities | `/amenities` | ✅ Activo | Supabase real |
| Votaciones | `/votaciones` | ✅ Activo | Supabase real |
| Gastos comunes | `/expenses` | ✅ Activo (pagos reales pendientes de credenciales Haulmer) | Supabase real |
| Feed/Anuncios | `/feed` | ✅ Activo | Supabase real |
| Chat (CoCo AI) | `/chat` | ✅ Activo | Agente local + Anthropic |
| Social | `/social` | ✅ Activo | Supabase real |
| Directorio | `/directorio` | ✅ Activo | Datos mixtos |
| Servicios | `/services` | 🟡 Parcial | Mock/parcial |
| Admin Panel | `/admin` | ✅ Activo | Supabase real |
| Concierge Panel | `/concierge` | ✅ Activo | Supabase real |
| SuperAdmin | `/superadmin` | ✅ Activo | Supabase real |

---

## Integraciones Externas

| Servicio | Estado | Notas |
|---|---|---|
| Supabase (DB + Auth) | ✅ Funcionando | Proyecto: `sxtnhhblunvorbwbmmbg` |
| Anthropic Claude | ✅ Funcionando | Motor del agente CoCo |
| Resend (emails) | ✅ Clave disponible | Integración básica en `email.ts` |
| Haulmer (pagos) | ⏸️ Pendiente | Real pero sin permisos API aún |
| WhatsApp | ✅ Funcionando | Número real: **+56 9 9947 4056**, compartido con Norma y AgroSilvestre (Twilio de DataWise). El backend de Scrapp en el VPS lo recibe y reenvía a `/api/coco/whatsapp` con `X-CoCo-Shared-Number: 1` cuando la persona escribe "Hola CoCo"; "Norma" vuelve a Norma. Esa vía espera hasta 90 s. La vía directa (`TWILIO_*`, +1 555 397 5500, cuenta de un compañero) responde TwiML síncrono con corte de 15 s y está en desuso |
| Norma (DataWise) | ✅ Funcionando | `research_chilean_law`: jurisprudencia, TC, dictámenes CGR, sanciones, UF/UTM. Llave MCP del espacio DataWise, revocable desde Norma |
| VPS Hostinger | ✅ Funcionando | Scheduler de CoCo cada 15 min (log en `/var/log/coco-scheduler.log`) y cart-worker del supermercado. Ver `docs/hostinger-coco-scheduler.md` |
| Capacitor (mobile) | 🟡 Estructura lista | Android e iOS listos, no desplegados |

---

## Guardrails de Desarrollo

1. **Build:** El proyecto debe pasar `npm run build` sin errores antes de cualquier merge.
2. **TypeScript:** No introducir errores de compilación. Verificar con `npx tsc --noEmit`.
3. **Lint:** Usar `npm run lint` para verificar. El archivo `eslint.config.mjs` contiene las reglas.
4. **Supabase schema — leer esto antes de tocar la base:**

   - **Toda migración se aplica con `npx supabase db push`.** Nunca por el editor SQL del panel.

     El editor aplica el cambio pero **no registra la migración en el historial**, o la registra con un timestamp propio que no coincide con el archivo del repo. Eso diverge el historial, y con el historial divergido `db push` deja de arrancar, lo que obliga a volver al editor. Es un círculo que se realimenta.

     Ese círculo ya ocurrió: entre julio y agosto de 2026 dejó 33 migraciones sin registrar, 13 registros duplicados, y una migración de seguridad (`harden_public_functions_and_storage_listing`) aplicada en producción y nunca versionada. Sobre todo, dejó que `public.units` perdiera las columnas `type` y `resident_profile_id` mientras el trigger `handle_new_user()` seguía usándolas: **ningún residente que escribiera su número de departamento podía registrarse**, y nadie lo detectó durante semanas.

   - **`npm run qa:schema-drift` es el guard que lo detecta.** Falla si `schema.sql` declara columnas que la base no tiene, si aparece una tabla nueva sin declarar, o si el historial de migraciones diverge. Correrlo antes de cualquier merge que toque la base.

   - **`schema.sql` declara las 94 tablas de producción** desde el 2026-09-06. Hasta esa fecha declaraba 39, y las otras 55 —parking, solidaridad, agentes, cobranzas, supermercado— vivían solo en migraciones: quien buscaba una tabla en el archivo y no la encontraba no podía saber si faltaba del archivo o de la base. El guard tampoco lo veía, porque solo comparaba en una dirección.

     La parte completada sale de `supabase db dump` y usa el estilo de pg_dump (`"public"."tabla"`), a diferencia del estilo escrito a mano del resto. El guard reconoce las dos formas. Para regenerarla tras un cambio grande: `npx supabase db dump --schema public -f dump.sql`.

   - **Al declarar una tabla nueva, agrégala también a `schema.sql`.** `qa:schema-drift` falla si aparece una tabla en la base que el archivo no declara, y `UNDECLARED_TABLES_BASELINE` —la lista de excepciones dentro del guard— está vacía a propósito: lo que entre ahí tiene que venir con su razón.

   - La fuente de verdad para *aplicar* cambios es `supabase/migrations/`.

   - Si el editor SQL es inevitable (por ejemplo, sin acceso al CLI), registrar el cambio después:
     `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES (...)`.
5. **No hardcodear IDs:** El `condo_id` por defecto para demo es `11111111-1111-1111-1111-111111111111` — usar la constante, no el string suelto.
6. **Vercel:** Los headers de seguridad están en `vercel.json`. No eliminarlos.
7. **Mobile:** `capacitor.config.ts` apunta al directorio `out` del build estático. No cambiar sin coordinar.

---

## Agente CoCo (AI)

El agente CoCo tiene dos capas:

1. **`agentBrain.ts`** — `SupermarketAgent`: agente de supermercado y recetas. Catálogo de productos de supermercados chilenos + 6 recetas. Usa keyword matching + integración con Marketplace real.

2. **`/api/coco/`** — Agente conversacional principal: usa Anthropic Claude con tools para gestión del condominio (IoT, gastos, solicitudes, etc.).

El gateway IoT está en `coco-gateway.js` (Node.js standalone) para recibir datos de sensores.

**Cobertura agéntica.** La meta es que todo lo que se hace en la interfaz se pueda pedir conversando con CoCo. `src/lib/coco/agentCoverage.ts` clasifica cada acción que modifica datos (método de Service o ruta POST/PATCH/PUT/DELETE): `tool` (CoCo la hace), `gap` (le falta, con qué), `ui` / `read` / `system` (se queda fuera, con la razón). `tests/unit/coco-agent-coverage.test.ts` falla si una acción nueva no está clasificada. Al agregar una pantalla o ruta que escribe, decide ahí qué hace CoCo con ella; al cerrar una brecha, pásala de `gap` a `tool`.

**Memoria del ciclo.** La sesión guarda lo conversado y, de los últimos dos turnos, también las llamadas a herramientas con sus resultados (`src/lib/coco/turnMemory.ts`), para que "reserva el segundo" use los identificadores ya consultados. Esos turnos tienen `content` en bloques y no se muestran: quien lea `conversation` para mostrar o contar debe filtrar los turnos de texto, y para cortar la ventana se usa `splitForModel`, no `slice`.

**Respuesta en vivo.** Con la cabecera `Accept: application/x-ndjson`, `/api/coco` transmite el texto mientras se escribe (`src/lib/coco/liveReply.ts`) y cierra con un evento `done`, que trae la misma respuesta que recibe quien no la pide. El texto parcial es provisorio: con una acción pedida no se adelanta, porque podría decir "listo" sin haberla hecho.

**Documentos.** `search_community_documents` recibe la pregunta y `related_terms` (sinónimos que escribe el modelo), y ordena las páginas en `src/lib/coco/documentSearch.ts`. No usa embeddings ni manda los documentos a otro proveedor.

**Herramientas diferidas.** Con Claude solo van cargadas las de `CORE_TOOLS` (`src/lib/coco/toolLoading.ts`); el resto viaja con `defer_loading` y el modelo la busca por nombre. Una herramienta nueva queda diferida sin hacer nada; súbela a `CORE_TOOLS` solo si se pide a diario, porque la paga cada mensaje. No es un control de permisos: eso sigue en `toolPolicy.ts`. El chat usa Sonnet 5.6, que rechaza `tool_choice` forzado, apagar el razonamiento y reenviar razonamiento si cambiaron las instrucciones.

**Al agregar una herramienta a CoCo:** definición en `src/lib/coco/tools/definitions/<dominio>.ts`, ejecutor en `tools/executors/<dominio>.ts`, `describePendingAction` (`tools/pendingActions.ts`) si escribe, y **una línea en `src/lib/coco/toolPolicy.ts`** con su política: desde qué rol se ofrece, si escribe (`writes`, pide confirmación), su riesgo para el Agent Center, si depende de la administración (`neighborBlocked`) y su módulo. `MUTATING_TOOLS`, los sets de rol, `COCO_TOOL_RISK`, `NEIGHBOR_MODE_BLOCKED_TOOLS` y las herramientas de cada módulo se calculan desde esa tabla; `tests/unit/coco-tool-policy.test.ts` falla si una herramienta no tiene su línea. Si la función de base usa `auth.uid()`, CoCo (service role) necesita una variante `<dominio>_as(p_user_id, …)` con su wrapper `coco_*` solo para `service_role`.

---

## Comandos Útiles

```bash
# Desarrollo
npm run dev              # Servidor de desarrollo (localhost:3000)

# Verificación antes de commit
npm run build            # Build de producción
npx tsc --noEmit         # Verificar TypeScript
npm run lint             # ESLint

# Supabase
# Panel: https://supabase.com/dashboard/project/sxtnhhblunvorbwbmmbg

# Deploy
# Automático desde GitHub → Vercel en rama master
```

---

## Próximos Pasos Planificados

- [ ] **Búsqueda híbrida** — pgvector + Full Text Search en Supabase para Marketplace y Directorio (Anthropic embeddings)
- [ ] **Email.ts** — Completar integración Resend: alerta gastos, confirmación amenities, bienvenida
- [ ] **Haulmer** — Integrar pagos reales cuando se obtengan los permisos API
- [ ] **Empty states** — Mejorar UX de estados vacíos en módulos
- [ ] **SEO** — Meta tags en todas las páginas del dashboard
