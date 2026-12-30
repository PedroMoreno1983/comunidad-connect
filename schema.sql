-- =====================================================================
-- ComunidadConnect (CoCo) - Esquema de Base de Datos Maestro
-- Versión: 6.1 (Producción Hardened · reconciliado 2026-08-25)
-- =====================================================================
-- La fuente de verdad para aplicar cambios es supabase/migrations/.
-- Este archivo es el retrato consolidado del esquema y debe coincidir
-- con producción.
--
-- El 2026-08-25 se eliminaron 11 columnas que este archivo declaraba y
-- que NO existen en la base: announcements.is_pinned, bookings.notes,
-- coco_case_events.actor y .message, expenses.year y .total_amount,
-- packages.registered_by, profiles.phone (la real es phone_number),
-- social_posts.comments_count, user_training_progress.score y
-- .created_at. Ninguna estaba en uso, pero declarar columnas
-- inexistentes es justo lo que induce a escribir la consulta que
-- revienta en runtime: fue el origen del incidente de units.type, que
-- impidió registrarse a los residentes.
-- =====================================================================
-- Este archivo contiene la estructura completa y unificada del esquema de la base de datos
-- de ComunidadConnect, incluyendo soporte multi-tenant (SaaS), control de acceso por roles (RLS),
-- marketplace vecinal de modalidad múltiple, sistema IoT e historial del agente IA.
--
-- Ejecución: Puedes pegar este script directamente en el SQL Editor de Supabase.
-- =====================================================================

-- Habilitar extensiones necesarias
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS vector;

-- Limpieza preventiva de tablas duplicadas o conflictivas
DROP TABLE IF EXISTS public.votes CASCADE;
DROP TABLE IF EXISTS public.poll_votes CASCADE;
DROP TABLE IF EXISTS public.poll_options CASCADE;
DROP TABLE IF EXISTS public.polls CASCADE;

-- =====================================================================
-- 1. ESTRUCTURA SAAS MULTI-TENANT & FACTURACIÓN
-- =====================================================================

-- Tabla de Planes / Tiers de Precios
CREATE TABLE IF NOT EXISTS public.pricing_tiers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL UNIQUE,
  price_per_unit NUMERIC(10, 2) NOT NULL,
  base_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  features JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tabla de Comunidades (El central Tenant)
CREATE TABLE IF NOT EXISTS public.communities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  address TEXT,
  address_latitude NUMERIC(10, 7),
  address_longitude NUMERIC(10, 7),
  address_place_id TEXT,
  address_geocoding_source TEXT,
  managed BOOLEAN NOT NULL DEFAULT TRUE, -- false: la crearon residentes (entrada por residente)
  claimed_at TIMESTAMPTZ,
  tier_id UUID REFERENCES public.pricing_tiers(id) ON DELETE SET NULL,
  stripe_customer_id TEXT,
  subscription_status TEXT DEFAULT 'active' CHECK (subscription_status IN ('active', 'past_due', 'canceled', 'trialing')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 2. USUARIOS Y PERFILES (INTEGRACIÓN AUTH SUPABASE)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT, -- Compatibilidad con api.ts y supabaseServices.ts
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'resident' CHECK (role IN ('superadmin', 'admin', 'resident', 'concierge')),
  avatar_url TEXT,
  department_number TEXT,
  residence_verified BOOLEAN NOT NULL DEFAULT TRUE, -- false si entró sin código (comunidad sin administrar)
  invited_by UUID, -- vecino que lo invitó por WhatsApp (/unirse)
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  whatsapp_enabled BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 3. UNIDADES / DEPARTAMENTOS
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.units (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tower TEXT NOT NULL,
  number TEXT NOT NULL,
  floor INTEGER NOT NULL,
  type TEXT DEFAULT 'apartment',
  resident_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Propietario anotado que aún no tiene cuenta (owner_id manda cuando existe).
  owner_name TEXT CHECK (owner_name IS NULL OR char_length(owner_name) <= 120),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Vincular perfil a unidad si es residente
ALTER TABLE public.profiles DROP COLUMN IF EXISTS unit_id;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL;
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS created_by_resident UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- =====================================================================
-- 4. CONTROL HÍDRICO (LECTURAS DE AGUA E IoT)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.water_readings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  unit_id UUID REFERENCES public.units(id) ON DELETE CASCADE NOT NULL,
  reading_value NUMERIC(10, 2) NOT NULL,
  reading_date DATE NOT NULL,
  month TEXT NOT NULL,
  year INTEGER NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(unit_id, month, year)
);

-- =====================================================================
-- 5. MARKETPLACE VECINAL (MODALIDADES DE INTERCAMBIO Y MULTI-IMAGEN)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.marketplace_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  seller_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  category TEXT NOT NULL CHECK (category IN ('electronics', 'furniture', 'clothing', 'other')),
  image_url TEXT, -- Imagen principal de portada
  images TEXT[] DEFAULT '{}', -- Soporte para múltiples fotos
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold', 'hidden')),
  allow_sale BOOLEAN NOT NULL DEFAULT TRUE, -- Acepta dinero
  allow_swap BOOLEAN NOT NULL DEFAULT FALSE, -- Acepta permuta (swap)
  swap_details TEXT DEFAULT '',
  allow_barter BOOLEAN NOT NULL DEFAULT FALSE, -- Acepta trueque (barter)
  barter_details TEXT DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none', 'pending', 'completed')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  embedding_voyage vector(1024), -- Vector representation for semantic search (Voyage AI 1024-d)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Órdenes de compra del marketplace: una por intento de pago con tarjeta.
-- Funciones y RLS en supabase/migrations/20261214170000_marketplace_orders.sql.
CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.marketplace_items(id) ON DELETE RESTRICT,
  buyer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  commission_amount INTEGER NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  seller_payout_amount INTEGER NOT NULL CHECK (seller_payout_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refund_required', 'refunded')),
  provider TEXT,
  provider_token TEXT,
  gateway_reference TEXT,
  paid_amount INTEGER,
  paid_at TIMESTAMPTZ,
  failure_reason TEXT,
  payout_status TEXT NOT NULL DEFAULT 'not_due'
    CHECK (payout_status IN ('not_due', 'pending', 'paid')),
  payout_reference TEXT,
  payout_paid_at TIMESTAMPTZ,
  payout_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  refund_reference TEXT,
  refunded_at TIMESTAMPTZ,
  refund_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_orders_split_check CHECK (commission_amount + seller_payout_amount = amount)
);

-- =====================================================================
-- 6. ESPACES COMUNES & RESERVAS (AMENITIES)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.amenities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  description TEXT,
  max_capacity INTEGER DEFAULT 0,
  hourly_rate NUMERIC(10, 2) DEFAULT 0,
  icon_name TEXT,
  gradient TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  amenity_id UUID REFERENCES public.amenities(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 7. FEED DE COMUNICACIONES Y AVISOS OFICIALES
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.announcements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_name TEXT DEFAULT 'Administración',
  priority TEXT DEFAULT 'info' CHECK (priority IN ('info', 'alert', 'event')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 8. VOTACIONES COMUNITARIAS (POLLS)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.polls (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  end_date TIMESTAMPTZ NOT NULL,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  category TEXT NOT NULL DEFAULT 'community' CHECK (category IN ('maintenance', 'community', 'rules', 'other')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.poll_options (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  poll_id UUID REFERENCES public.polls(id) ON DELETE CASCADE NOT NULL,
  text TEXT NOT NULL,
  votes INTEGER DEFAULT 0, -- Caché de votos acumulados
  display_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.poll_votes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  poll_id UUID REFERENCES public.polls(id) ON DELETE CASCADE NOT NULL,
  option_id UUID REFERENCES public.poll_options(id) ON DELETE CASCADE NOT NULL,
  user_id UUID NOT NULL, -- Referencia relajada para compatibilidad historica de sesiones
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(poll_id, user_id)
);

-- =====================================================================
-- 9. GASTOS COMUNES Y COBROS (INTEGRACIÓN FACTURA/BOLETA CHILE)
-- =====================================================================

-- Verificado contra producción el 2026-09-07 leyendo el esquema que expone
-- PostgREST. Este bloque declaraba unit_id como UUID con FK a units y omitía
-- amount y billing_run_id; las tres cosas eran falsas o faltaban:
--
--   - amount existe y es la que escribe `issueBilling`. No estaba declarada ni
--     aquí ni en ninguna migración: venía de antes del historial.
--   - billing_run_id la agrega 20260728140000_community_expenses_and_billing,
--     pero este retrato no la mostraba.
--   - unit_id conserva TEXT por compatibilidad con servicios existentes.
--     unit_uuid se genera desde ese valor y, junto a community_id, valida
--     que el cobro corresponda a una unidad real de la misma comunidad.
--     Se restringe borrar unidades con cobros para conservar el historial.
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  unit_id TEXT NOT NULL,
  unit_uuid UUID GENERATED ALWAYS AS (unit_id::uuid) STORED,
  month TEXT NOT NULL, -- Formato YYYY-MM
  amount NUMERIC,
  status TEXT DEFAULT 'pending' CHECK (status IN ('paid', 'pending', 'overdue')),
  due_date DATE NOT NULL,
  paid_at TIMESTAMPTZ,
  payment_metadata JSONB DEFAULT '{}'::jsonb, -- Datos tributarios (Haulmer Link, boleta electrónica, etc.)
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  billing_run_id UUID REFERENCES public.billing_runs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(unit_id, month)
);

CREATE UNIQUE INDEX IF NOT EXISTS units_id_community_uidx ON public.units (id, community_id);
ALTER TABLE public.expenses ADD CONSTRAINT expenses_unit_community_fkey
  FOREIGN KEY (unit_uuid, community_id) REFERENCES public.units (id, community_id)
  ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS public.expense_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  expense_id UUID REFERENCES public.expenses(id) ON DELETE CASCADE NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('water', 'electricity', 'salaries', 'maintenance', 'security', 'other')),
  label TEXT NOT NULL,
  amount NUMERIC(10, 2) NOT NULL
);

-- =====================================================================
-- 10. SEGURIDAD Y ACCESOS (CONSERJERÍA, VISITAS, PAQUETES)
-- =====================================================================

-- Invitaciones de Código QR dinámicos
CREATE TABLE IF NOT EXISTS public.qr_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  resident_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL,
  guest_name TEXT NOT NULL,
  guest_dni TEXT,
  qr_code TEXT NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_to TIMESTAMPTZ NOT NULL,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'used', 'expired', 'cancelled')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bitácora de Visitantes
CREATE TABLE IF NOT EXISTS public.visitor_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  visitor_name TEXT NOT NULL,
  unit_id UUID REFERENCES public.units(id) ON DELETE CASCADE,
  entry_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  exit_time TIMESTAMPTZ,
  purpose TEXT,
  registered_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Encomiendas y Paquetes
CREATE TABLE IF NOT EXISTS public.packages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  recipient_unit_id UUID REFERENCES public.units(id) ON DELETE CASCADE NOT NULL,
  description TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  picked_up_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'picked-up')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 11. DIRECTORIO DE PROVEEDORES Y SOLICITUD DE SERVICIOS
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.service_providers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('plumbing', 'electrical', 'locksmith', 'cleaning', 'general')),
  rating NUMERIC(2, 1) NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
  contact_phone TEXT NOT NULL,
  service_address TEXT,
  service_latitude NUMERIC(10, 7),
  service_longitude NUMERIC(10, 7),
  email TEXT,
  photo TEXT,
  bio TEXT,
  years_experience INTEGER DEFAULT 0,
  specialties TEXT[] DEFAULT '{}',
  certifications TEXT[] DEFAULT '{}',
  hourly_rate NUMERIC(10, 2),
  availability TEXT DEFAULT 'available' CHECK (availability IN ('available', 'busy', 'unavailable')),
  response_time TEXT DEFAULT '< 24 horas',
  completed_jobs INTEGER DEFAULT 0,
  verified BOOLEAN DEFAULT FALSE,
  review_count INTEGER DEFAULT 0,
  community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  background_checked_at TIMESTAMPTZ,
  identity_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.service_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preferred_date DATE NOT NULL,
  preferred_time TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'completed', 'cancelled')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_id UUID REFERENCES public.service_providers(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT NOT NULL,
  service_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_service BOOLEAN NOT NULL DEFAULT FALSE,
  service_request_id UUID REFERENCES public.service_requests(id) ON DELETE SET NULL,
  UNIQUE(provider_id, user_id)
);

-- =====================================================================
-- 12. RED SOCIAL CONDOMINIAL (SOCIAL FEED)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.social_posts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  author_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  content TEXT NOT NULL,
  image_url TEXT,
  likes_count INTEGER DEFAULT 0,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.social_comments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  post_id UUID REFERENCES public.social_posts(id) ON DELETE CASCADE NOT NULL,
  author_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  content TEXT NOT NULL,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 13. CONVIVENCIA ACTIVA, BANCO DE TIEMPO Y ABASTO COMUNITARIO
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.neighbor_mediations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reporter_name TEXT NOT NULL,
  target_unit TEXT NOT NULL,
  observation TEXT NOT NULL,
  feeling TEXT NOT NULL,
  need TEXT NOT NULL,
  request TEXT NOT NULL,
  drafted_message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'drafted' CHECK (status IN ('drafted', 'sent', 'agreement', 'escalated')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.time_bank_offers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  neighbor_name TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  skill TEXT NOT NULL,
  description TEXT NOT NULL,
  availability TEXT NOT NULL,
  credits INTEGER NOT NULL DEFAULT 1,
  requests_count INTEGER NOT NULL DEFAULT 0,
  governance_status TEXT NOT NULL DEFAULT 'pending' CHECK (governance_status IN ('pending', 'approved', 'changes_requested', 'rejected', 'suspended', 'closed')),
  coordinator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ,
  governance_note TEXT,
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('tools', 'care', 'digital', 'home', 'learning', 'other')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.collective_purchase_campaigns (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  supplier TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('water', 'gas', 'cleaning', 'food', 'eco', 'other')),
  unit_price INTEGER NOT NULL DEFAULT 0,
  retail_price INTEGER NOT NULL DEFAULT 0,
  minimum_participants INTEGER NOT NULL DEFAULT 1,
  participants INTEGER NOT NULL DEFAULT 1,
  deadline DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ready', 'ordered')),
  organizer TEXT NOT NULL,
  organizer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  governance_status TEXT NOT NULL DEFAULT 'pending' CHECK (governance_status IN ('pending', 'approved', 'changes_requested', 'rejected', 'suspended', 'closed')),
  coordinator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ,
  governance_note TEXT,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_projects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT 'otro' CHECK (area IN ('huerto', 'reciclaje', 'cuidados', 'mascotas', 'cultura', 'otro')),
  description TEXT NOT NULL,
  impact TEXT NOT NULL,
  participants INTEGER NOT NULL DEFAULT 1,
  needed TEXT NOT NULL,
  coco_insight TEXT NOT NULL,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  governance_status TEXT NOT NULL DEFAULT 'pending' CHECK (governance_status IN ('pending', 'approved', 'changes_requested', 'rejected', 'suspended', 'closed')),
  coordinator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ,
  governance_note TEXT,
  status TEXT NOT NULL DEFAULT 'forming' CHECK (status IN ('active', 'forming', 'completed')),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_participation_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  initiative_type TEXT NOT NULL CHECK (initiative_type IN ('time_bank', 'collective_purchase', 'community_project')),
  initiative_id UUID NOT NULL,
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  coordinator_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (initiative_type, initiative_id, requester_id)
);

-- =====================================================================
-- 13. NOTIFICACIONES REALTIME Y ALERTAS PWA
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('info', 'success', 'warning', 'alert')),
  category TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  read BOOLEAN DEFAULT FALSE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  push_sent_at TIMESTAMPTZ
);

-- Teléfonos con la app instalada (token de FCM). Solo del servidor.
-- Migraciones: 20261115120000_push_devices.sql y 20261115140000_push_dispatch_secret.sql.
CREATE TABLE IF NOT EXISTS public.push_devices (
  token TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS push_devices_user_id_idx ON public.push_devices (user_id);
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_devices FROM anon, authenticated;
GRANT ALL ON public.push_devices TO service_role;

-- Cada aviso nuevo de alguien con teléfono registrado se envía como push
-- (pg_net -> /api/push/dispatch, con el secreto "push_dispatch_secret" de Vault).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_net;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_notification_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  dispatch_secret TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM public.push_devices WHERE user_id = NEW.user_id) THEN
    BEGIN
      SELECT decrypted_secret INTO dispatch_secret
      FROM vault.decrypted_secrets
      WHERE name = 'push_dispatch_secret'
      LIMIT 1;

      IF dispatch_secret IS NOT NULL THEN
        PERFORM net.http_post(
          url := 'https://conviveconnect.com/api/push/dispatch',
          body := jsonb_build_object('id', NEW.id),
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', dispatch_secret),
          timeout_milliseconds := 5000
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_notification_push() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS notifications_dispatch_push ON public.notifications;
CREATE TRIGGER notifications_dispatch_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.dispatch_notification_push();

-- =====================================================================
-- 14. AULA INTERACTIVA & CAPACITACIÓN MULTI-AGENTE (TRAINING)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.training_modules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL,
  description TEXT,
  target_audience TEXT DEFAULT 'all' CHECK (target_audience IN ('resident', 'concierge', 'admin', 'all')),
  is_active BOOLEAN DEFAULT TRUE,
  community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  embed_url TEXT CHECK (embed_url IS NULL OR embed_url ~ '^https://'),
  learning_objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
  estimated_minutes INTEGER NOT NULL DEFAULT 20 CHECK (estimated_minutes BETWEEN 5 AND 480),
  quality_version INTEGER NOT NULL DEFAULT 2 CHECK (quality_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.training_lessons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  module_id UUID REFERENCES public.training_modules(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL, -- Pizarra en Markdown
  order_index INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_training_progress (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  module_id UUID REFERENCES public.training_modules(id) ON DELETE CASCADE NOT NULL,
  community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  last_slide_index INTEGER NOT NULL DEFAULT 0 CHECK (last_slide_index >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, module_id)
);

-- =====================================================================
-- 15. COCO AI AGENT - CASOS E HISTORIAL DE CONVERSACIÓN
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.coco_cases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved', 'escalated')),
  description TEXT,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.coco_case_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id UUID REFERENCES public.coco_cases(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- 16. VALORES SEMILLA POR DEFECTO
-- =====================================================================

-- Inserción de Tiers de Precios
INSERT INTO public.pricing_tiers (id, name, price_per_unit, base_price, features) VALUES
('11111111-1111-1111-1111-111111111111', 'Essential', 490, 19990, '{"amenities": false, "coco_ai": false, "maintenance": false}'::jsonb),
('22222222-2222-2222-2222-222222222222', 'Pro', 690, 34990, '{"amenities": true, "coco_ai": true, "maintenance": true}'::jsonb),
('33333333-3333-3333-3333-333333333333', 'Enterprise', 890, 0, '{"amenities": true, "coco_ai": true, "maintenance": true, "custom_roles": true}'::jsonb)
ON CONFLICT (name) DO UPDATE 
SET price_per_unit = EXCLUDED.price_per_unit, 
    base_price = EXCLUDED.base_price, 
    features = EXCLUDED.features;

-- Inserción de la Comunidad por Defecto (Demo)
INSERT INTO public.communities (id, name, address, tier_id) VALUES 
('00000000-0000-0000-0000-000000000000', 'Condominio Demo Principal', 'Av. Siempreviva 742', '22222222-2222-2222-2222-222222222222')
ON CONFLICT (id) DO NOTHING;

-- =====================================================================
-- 17. TRIGGER AUTOMÁTICO DE REGISTRO DE USUARIOS
-- =====================================================================

-- Cada uno lee su propio perfil (también sin edificio, community_id NULL).
CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid());

-- Entrar con Google sin código: perfil sin edificio (elige en /bienvenida). Ver migración 20261114160000.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_community_id UUID;
  v_name TEXT;
  v_role TEXT;
  v_invite_code TEXT;
  v_department TEXT;
  v_unit_id UUID;
  v_tower TEXT;
  v_floor INTEGER;
  v_numeric_part TEXT;
  v_provider TEXT;
BEGIN
  v_invite_code := UPPER(BTRIM(COALESCE(NEW.raw_user_meta_data->>'invite_code', '')));
  v_provider := COALESCE(NEW.raw_app_meta_data->>'provider', 'email');

  v_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'name', ''),
    NEW.email
  );

  SELECT c.id,
         CASE
           WHEN c.resident_code = v_invite_code THEN 'resident'
           WHEN c.concierge_code = v_invite_code THEN 'concierge'
           WHEN c.admin_code = v_invite_code THEN 'admin'
         END
    INTO v_community_id, v_role
  FROM public.communities c
  WHERE v_invite_code <> ''
    AND (c.resident_code = v_invite_code
      OR c.concierge_code = v_invite_code
      OR c.admin_code = v_invite_code)
  LIMIT 1;

  IF v_community_id IS NULL OR v_role IS NULL THEN
    -- El alta personal por correo solo la habilita la API del servidor.
    IF v_provider <> 'email' OR NEW.raw_app_meta_data->'personal_signup' = 'true'::jsonb THEN
      INSERT INTO public.profiles (id, name, full_name, email, role, community_id)
      VALUES (NEW.id, v_name, v_name, NEW.email, 'resident', NULL)
      ON CONFLICT (id) DO NOTHING;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A valid invitation code is required';
  END IF;

  v_department := NULLIF(BTRIM(COALESCE(
    NEW.raw_user_meta_data->>'department_number',
    NEW.raw_user_meta_data->>'unit_number',
    ''
  )), '');

  INSERT INTO public.profiles (id, name, full_name, email, role, community_id, department_number)
  VALUES (NEW.id, v_name, v_name, NEW.email, v_role, v_community_id, v_department)
  ON CONFLICT (id) DO UPDATE SET
    name = COALESCE(public.profiles.name, EXCLUDED.name),
    full_name = COALESCE(public.profiles.full_name, EXCLUDED.full_name),
    email = COALESCE(public.profiles.email, EXCLUDED.email),
    role = EXCLUDED.role,
    community_id = EXCLUDED.community_id,
    department_number = COALESCE(public.profiles.department_number, EXCLUDED.department_number);

  IF v_role = 'resident' AND v_department IS NOT NULL THEN
    SELECT id INTO v_unit_id
    FROM public.units
    WHERE community_id = v_community_id
      AND number = v_department
    LIMIT 1;

    IF v_unit_id IS NULL THEN
      v_tower := COALESCE((regexp_match(v_department, '^(?:torre\s*)?([A-Za-z])[-\s]?'))[1], 'A');
      v_numeric_part := (regexp_match(v_department, '\d+'))[1];
      v_floor := CASE
        WHEN v_numeric_part IS NOT NULL AND v_numeric_part::INTEGER >= 100 THEN GREATEST(1, FLOOR(v_numeric_part::INTEGER / 100)::INTEGER)
        ELSE 1
      END;

      INSERT INTO public.units (community_id, tower, number, floor, type, owner_id, resident_profile_id)
      VALUES (v_community_id, UPPER(v_tower), v_department, v_floor, 'apartment', NEW.id, NEW.id)
      RETURNING id INTO v_unit_id;
    ELSE
      UPDATE public.units
      SET owner_id = COALESCE(owner_id, NEW.id),
          resident_profile_id = COALESCE(resident_profile_id, NEW.id)
      WHERE id = v_unit_id;
    END IF;

    UPDATE public.profiles
    SET unit_id = v_unit_id,
        department_number = v_department
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$function$;

-- Crear trigger de inserción en auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =====================================================================
-- 18. SEGURIDAD DE ROW LEVEL SECURITY (RLS) GENERAL
-- =====================================================================

ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.water_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.amenities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.neighbor_mediations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_bank_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_participation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collective_purchase_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Funciones SECURITY DEFINER que leen el propio perfil sin re-disparar RLS sobre
-- profiles -- necesarias porque cualquier policy ON profiles que subconsulte
-- profiles directamente entra en recursión infinita (Postgres la detecta y
-- lanza error en cada query que toque profiles/communities/marketplace/etc.).
CREATE OR REPLACE FUNCTION public.get_my_community_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT community_id FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

-- Políticas de Acceso Básico para Perfiles (Visualizar todos para el Directorio, actualizar propio)
CREATE POLICY "profiles_select_all" ON public.profiles FOR SELECT USING (
  community_id = public.get_my_community_id()
);
CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE USING (auth.uid() = id);

-- profiles_update_own has no WITH CHECK, so USING(auth.uid() = id) alone would let
-- any resident PATCH their own role/community_id/unit_id to escalate privileges or
-- hop tenants. Column-level REVOKE + a defensive trigger close that gap without
-- touching service_role (used by every legitimate signup/admin-action code path).
REVOKE UPDATE (role, community_id, unit_id) ON public.profiles FROM authenticated;

CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    NEW.role := OLD.role;
    NEW.community_id := OLD.community_id;
    NEW.unit_id := OLD.unit_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_prevent_profile_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_privilege_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- Políticas de Multi-Tenant por defecto (Filtro estricto por community_id del perfil del usuario autenticado)
CREATE POLICY "tenant_communities_select" ON public.communities FOR SELECT USING (
  id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_units_select" ON public.units FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_marketplace_select" ON public.marketplace_items FOR SELECT USING (
  community_id = public.get_my_community_id()
);
CREATE POLICY "tenant_marketplace_insert" ON public.marketplace_items FOR INSERT WITH CHECK (
  auth.uid() = seller_id AND community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_marketplace_update" ON public.marketplace_items FOR UPDATE USING (auth.uid() = seller_id);

CREATE POLICY "tenant_amenities_select" ON public.amenities FOR SELECT USING (
  community_id = public.get_my_community_id()
);
CREATE POLICY "tenant_amenities_insert" ON public.amenities FOR INSERT WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
);
CREATE POLICY "tenant_amenities_update" ON public.amenities FOR UPDATE USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
) WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
);
CREATE POLICY "tenant_bookings_select" ON public.bookings FOR SELECT USING (
  auth.uid() = user_id OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
);
CREATE POLICY "tenant_bookings_insert" ON public.bookings FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "tenant_announcements_select" ON public.announcements FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_announcements_insert" ON public.announcements FOR INSERT WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND author_id = auth.uid()
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
);
CREATE POLICY "tenant_announcements_update" ON public.announcements FOR UPDATE USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
) WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
);
CREATE POLICY "tenant_announcements_delete" ON public.announcements FOR DELETE USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
);

CREATE POLICY "tenant_polls_select" ON public.polls FOR SELECT USING (
  community_id = public.get_my_community_id()
);
CREATE POLICY "tenant_poll_options_select" ON public.poll_options FOR SELECT USING (
  poll_id IN (SELECT id FROM public.polls WHERE community_id = public.get_my_community_id())
);
CREATE POLICY "tenant_poll_votes_select" ON public.poll_votes FOR SELECT USING (
  community_id = public.get_my_community_id()
);
-- user_id/community_id must match the caller -- otherwise any authenticated
-- client could stuff ballots by inserting votes attributed to other residents
-- or into another tenant's poll (WITH CHECK (true) allowed exactly that).
CREATE POLICY "tenant_poll_votes_insert" ON public.poll_votes FOR INSERT WITH CHECK (
  user_id = auth.uid() AND community_id = public.get_my_community_id()
);

CREATE POLICY "tenant_neighbor_mediations_select" ON public.neighbor_mediations FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_neighbor_mediations_insert" ON public.neighbor_mediations FOR INSERT WITH CHECK (
  reporter_id = auth.uid() AND community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_neighbor_mediations_update" ON public.neighbor_mediations FOR UPDATE USING (
  reporter_id = auth.uid()
  OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin', 'concierge'))
);

CREATE POLICY "tenant_time_bank_select" ON public.time_bank_offers FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_time_bank_insert" ON public.time_bank_offers FOR INSERT WITH CHECK (
  profile_id = auth.uid() AND community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_time_bank_update" ON public.time_bank_offers FOR UPDATE USING (
  profile_id = auth.uid()
  OR community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);

CREATE POLICY "community_participation_read_parties" ON public.community_participation_requests FOR SELECT TO authenticated USING (
  community_id = public.get_my_community_id() AND (requester_id = auth.uid() OR coordinator_id = auth.uid() OR public.get_my_role() IN ('admin', 'concierge'))
);
CREATE POLICY "community_participation_insert_self" ON public.community_participation_requests FOR INSERT TO authenticated WITH CHECK (
  requester_id = auth.uid() AND community_id = public.get_my_community_id()
);
CREATE POLICY "community_participation_update_coordinator_admin" ON public.community_participation_requests FOR UPDATE TO authenticated USING (
  community_id = public.get_my_community_id() AND (coordinator_id = auth.uid() OR public.get_my_role() = 'admin')
) WITH CHECK (community_id = public.get_my_community_id());

CREATE POLICY "tenant_collective_purchases_select" ON public.collective_purchase_campaigns FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_collective_purchases_insert" ON public.collective_purchase_campaigns FOR INSERT WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_collective_purchases_update" ON public.collective_purchase_campaigns FOR UPDATE USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);

CREATE POLICY "tenant_community_projects_select" ON public.community_projects FOR SELECT USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_community_projects_insert" ON public.community_projects FOR INSERT WITH CHECK (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);
CREATE POLICY "tenant_community_projects_update" ON public.community_projects FOR UPDATE USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);

-- Políticas de Seguridad para Proveedores de Servicios
CREATE POLICY "tenant_service_providers_select" ON public.service_providers FOR SELECT USING (
  community_id = public.get_my_community_id()
);
-- Red Convive: los maestros sin comunidad los ven todas las comunidades.
CREATE POLICY "service_providers_network_read" ON public.service_providers FOR SELECT TO authenticated USING (community_id IS NULL);
CREATE POLICY "tenant_service_providers_insert" ON public.service_providers FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "tenant_service_providers_update" ON public.service_providers FOR UPDATE USING (auth.uid() = user_id);

-- Políticas de Seguridad para Solicitudes de Servicios
CREATE POLICY "tenant_service_requests_select" ON public.service_requests FOR SELECT USING (
  auth.uid() = user_id 
  OR provider_id IN (SELECT id FROM public.service_providers WHERE user_id = auth.uid())
);
CREATE POLICY "tenant_service_requests_insert" ON public.service_requests FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "tenant_service_requests_update" ON public.service_requests FOR UPDATE USING (
  auth.uid() = user_id 
  OR provider_id IN (SELECT id FROM public.service_providers WHERE user_id = auth.uid())
);

-- Tablas que quedaban sin RLS habilitado en el maestro (pricing_tiers, reviews,
-- training_*, coco_cases/events) -- en una instalación desde cero esto las deja
-- totalmente abiertas a PostgREST (sin política = sin protección alguna).
ALTER TABLE public.pricing_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_training_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coco_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coco_case_events ENABLE ROW LEVEL SECURITY;

-- pricing_tiers: catálogo de planes, no es multi-tenant -- lectura pública
-- (necesaria antes del signup), escritura solo desde el backend.
CREATE POLICY "pricing_tiers_select_all" ON public.pricing_tiers FOR SELECT USING (true);
CREATE POLICY "pricing_tiers_service_role_write" ON public.pricing_tiers FOR ALL TO service_role USING (true) WITH CHECK (true);

-- reviews: visibles para todo autenticado del mismo tenant que el proveedor
-- (necesario para el directorio de proveedores), solo el propio autor escribe.
CREATE POLICY "reviews_select_same_tenant" ON public.reviews FOR SELECT USING (
  provider_id IN (SELECT id FROM public.service_providers WHERE community_id = public.get_my_community_id())
);
-- Y las reseñas de los maestros de la Red Convive, para cualquier autenticado.
CREATE POLICY "reviews_network_read" ON public.reviews FOR SELECT TO authenticated USING (
  provider_id IN (SELECT id FROM public.service_providers WHERE community_id IS NULL)
);
CREATE POLICY "reviews_insert_own" ON public.reviews FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "reviews_update_own" ON public.reviews FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "reviews_delete_own" ON public.reviews FOR DELETE USING (auth.uid() = user_id);

-- training_modules: módulos globales (community_id NULL) o del propio tenant.
CREATE POLICY "training_modules_select" ON public.training_modules FOR SELECT TO authenticated USING (
  community_id IS NULL OR community_id = public.get_my_community_id()
);
CREATE POLICY "training_modules_admin_write" ON public.training_modules FOR ALL TO authenticated USING (
  public.get_my_role() = 'admin' AND (community_id IS NULL OR community_id = public.get_my_community_id())
) WITH CHECK (
  public.get_my_role() = 'admin' AND (community_id IS NULL OR community_id = public.get_my_community_id())
);

-- training_lessons: heredan la visibilidad del módulo padre.
CREATE POLICY "training_lessons_select" ON public.training_lessons FOR SELECT TO authenticated USING (
  module_id IN (
    SELECT id FROM public.training_modules
    WHERE community_id IS NULL OR community_id = public.get_my_community_id()
  )
);
CREATE POLICY "training_lessons_admin_write" ON public.training_lessons FOR ALL TO authenticated USING (
  public.get_my_role() = 'admin'
) WITH CHECK (
  public.get_my_role() = 'admin'
);

-- user_training_progress: cada usuario ve/edita solo su propio progreso; el
-- admin del tenant puede ver el progreso de su propia comunidad.
CREATE POLICY "user_training_progress_own" ON public.user_training_progress FOR SELECT USING (
  user_id = auth.uid()
  OR (public.get_my_role() = 'admin' AND community_id = public.get_my_community_id())
);
CREATE POLICY "user_training_progress_insert_own" ON public.user_training_progress FOR INSERT WITH CHECK (
  user_id = auth.uid()
);
CREATE POLICY "user_training_progress_update_own" ON public.user_training_progress FOR UPDATE USING (
  user_id = auth.uid()
);

-- coco_cases / coco_case_events: mismo aislamiento por tenant que la versión
-- ya endurecida en producción (017_coco_cases.sql), adaptado a las columnas
-- de esta tabla base (sin unit_id/urgency/category, que se agregan en 017).
CREATE POLICY "coco_cases_select_community" ON public.coco_cases FOR SELECT USING (
  community_id = public.get_my_community_id()
  AND (user_id = auth.uid() OR public.get_my_role() IN ('admin', 'concierge'))
);
CREATE POLICY "coco_cases_insert_own" ON public.coco_cases FOR INSERT WITH CHECK (
  community_id = public.get_my_community_id()
  AND (user_id = auth.uid() OR public.get_my_role() IN ('admin', 'concierge'))
);
CREATE POLICY "coco_cases_update_staff" ON public.coco_cases FOR UPDATE USING (
  community_id = public.get_my_community_id() AND public.get_my_role() IN ('admin', 'concierge')
);

CREATE POLICY "coco_case_events_select" ON public.coco_case_events FOR SELECT USING (
  case_id IN (
    SELECT id FROM public.coco_cases
    WHERE community_id = public.get_my_community_id()
      AND (user_id = auth.uid() OR public.get_my_role() IN ('admin', 'concierge'))
  )
);
CREATE POLICY "coco_case_events_insert" ON public.coco_case_events FOR INSERT WITH CHECK (
  case_id IN (
    SELECT id FROM public.coco_cases
    WHERE community_id = public.get_my_community_id()
      AND (user_id = auth.uid() OR public.get_my_role() IN ('admin', 'concierge'))
  )
);

-- Crear índices de optimización para búsquedas y RLS
CREATE INDEX IF NOT EXISTS idx_profiles_community ON public.profiles(community_id);
CREATE INDEX IF NOT EXISTS idx_units_community ON public.units(community_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_community ON public.marketplace_items(community_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON public.bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_unit ON public.expenses(unit_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, read);
CREATE INDEX IF NOT EXISTS idx_neighbor_mediations_community ON public.neighbor_mediations(community_id, created_at);
CREATE INDEX IF NOT EXISTS idx_time_bank_community ON public.time_bank_offers(community_id, category);
CREATE INDEX IF NOT EXISTS idx_collective_purchases_community ON public.collective_purchase_campaigns(community_id, status);
CREATE INDEX IF NOT EXISTS idx_community_projects_community ON public.community_projects(community_id, status);

-- Índice HNSW y función de búsqueda semántica para Marketplace (Voyage AI)
CREATE INDEX IF NOT EXISTS marketplace_embedding_voyage_idx
  ON public.marketplace_items USING hnsw (embedding_voyage vector_cosine_ops);

CREATE OR REPLACE FUNCTION search_marketplace_semantic(
  query_embedding vector(1024),
  match_count int DEFAULT 10
)
RETURNS TABLE (
  id uuid,
  title text,
  description text,
  price numeric,
  category text,
  image_url text,
  images text[],
  seller_id uuid,
  status text,
  allow_sale boolean,
  allow_swap boolean,
  swap_details text,
  allow_barter boolean,
  barter_details text,
  payment_status text,
  created_at timestamptz,
  similarity real
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    id,
    title,
    description,
    price,
    category,
    image_url,
    images,
    seller_id,
    status,
    allow_sale,
    allow_swap,
    swap_details,
    allow_barter,
    barter_details,
    payment_status,
    created_at,
    1 - (embedding_voyage <=> query_embedding) AS similarity
  FROM public.marketplace_items
  WHERE
    status = 'available'
    AND embedding_voyage IS NOT NULL
  ORDER BY embedding_voyage <=> query_embedding
  LIMIT match_count;
$$;

-- =====================================================
-- MARKETPLACE MESSAGING (mirrors migration 046)
-- =====================================================
-- Private, auditable Marketplace messaging scoped to one community and item.
BEGIN;

CREATE TABLE IF NOT EXISTS public.marketplace_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES public.marketplace_items(id) ON DELETE CASCADE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_conversations_distinct_participants CHECK (buyer_id <> seller_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS marketplace_conversations_item_buyer_unique
  ON public.marketplace_conversations(item_id, buyer_id);
CREATE INDEX IF NOT EXISTS marketplace_conversations_buyer_recent_idx
  ON public.marketplace_conversations(buyer_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_conversations_seller_recent_idx
  ON public.marketplace_conversations(seller_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_conversations_community_idx
  ON public.marketplace_conversations(community_id);

CREATE TABLE IF NOT EXISTS public.marketplace_conversation_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.marketplace_conversations(id) ON DELETE CASCADE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS marketplace_conversation_messages_conversation_recent_idx
  ON public.marketplace_conversation_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS marketplace_conversation_messages_unread_idx
  ON public.marketplace_conversation_messages(conversation_id, sender_id, read_at)
  WHERE read_at IS NULL;

CREATE OR REPLACE FUNCTION public.start_marketplace_conversation(p_item_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_community_id UUID;
  v_item_community_id UUID;
  v_seller_id UUID;
  v_conversation_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT community_id
  INTO v_user_community_id
  FROM public.profiles
  WHERE id = v_user_id;

  SELECT community_id, seller_id
  INTO v_item_community_id, v_seller_id
  FROM public.marketplace_items
  WHERE id = p_item_id
    AND status IN ('available', 'reserved');

  IF v_seller_id IS NULL THEN
    RAISE EXCEPTION 'Marketplace item is not available' USING ERRCODE = '22023';
  END IF;

  IF v_user_community_id IS NULL OR v_user_community_id <> v_item_community_id THEN
    RAISE EXCEPTION 'Marketplace item belongs to another community' USING ERRCODE = '42501';
  END IF;

  IF v_user_id = v_seller_id THEN
    RAISE EXCEPTION 'Seller cannot start a conversation with themselves' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.marketplace_conversations (
    item_id,
    community_id,
    buyer_id,
    seller_id
  )
  VALUES (
    p_item_id,
    v_item_community_id,
    v_user_id,
    v_seller_id
  )
  ON CONFLICT (item_id, buyer_id)
  DO UPDATE SET updated_at = NOW()
  RETURNING id INTO v_conversation_id;

  RETURN v_conversation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_marketplace_message_context()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_community_id UUID;
  v_buyer_id UUID;
  v_seller_id UUID;
BEGIN
  SELECT community_id, buyer_id, seller_id
  INTO v_community_id, v_buyer_id, v_seller_id
  FROM public.marketplace_conversations
  WHERE id = NEW.conversation_id;

  IF v_community_id IS NULL THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '23503';
  END IF;

  IF NEW.sender_id NOT IN (v_buyer_id, v_seller_id) THEN
    RAISE EXCEPTION 'Sender is not a conversation participant' USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL AND NEW.sender_id <> auth.uid() THEN
    RAISE EXCEPTION 'Sender identity does not match authenticated user' USING ERRCODE = '42501';
  END IF;

  NEW.community_id := v_community_id;
  NEW.content := btrim(NEW.content);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_marketplace_message_context ON public.marketplace_conversation_messages;
CREATE TRIGGER trg_marketplace_message_context
BEFORE INSERT ON public.marketplace_conversation_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_marketplace_message_context();

CREATE OR REPLACE FUNCTION public.touch_marketplace_conversation_from_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.marketplace_conversations
  SET last_message_at = NEW.created_at,
      updated_at = NEW.created_at
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_marketplace_message_touch_conversation ON public.marketplace_conversation_messages;
CREATE TRIGGER trg_marketplace_message_touch_conversation
AFTER INSERT ON public.marketplace_conversation_messages
FOR EACH ROW
EXECUTE FUNCTION public.touch_marketplace_conversation_from_message();

CREATE OR REPLACE FUNCTION public.mark_marketplace_conversation_read(p_conversation_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_updated INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.marketplace_conversations c
    JOIN public.profiles p ON p.id = v_user_id
    WHERE c.id = p_conversation_id
      AND v_user_id IN (c.buyer_id, c.seller_id)
      AND c.community_id = p.community_id
  ) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501';
  END IF;

  UPDATE public.marketplace_conversation_messages
  SET read_at = COALESCE(read_at, NOW())
  WHERE conversation_id = p_conversation_id
    AND sender_id <> v_user_id
    AND read_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_marketplace_inbox()
RETURNS TABLE (
  conversation_id UUID,
  item_id UUID,
  item_title TEXT,
  item_image_url TEXT,
  item_status TEXT,
  buyer_id UUID,
  seller_id UUID,
  peer_id UUID,
  peer_name TEXT,
  peer_avatar_url TEXT,
  last_message TEXT,
  last_message_at TIMESTAMPTZ,
  unread_count INTEGER
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.item_id,
    i.title,
    i.image_url,
    i.status::TEXT,
    c.buyer_id,
    c.seller_id,
    peer.id,
    COALESCE(peer.name, 'Residente'),
    peer.avatar_url,
    latest.content,
    COALESCE(latest.created_at, c.created_at),
    (
      SELECT COUNT(*)::INTEGER
      FROM public.marketplace_conversation_messages unread
      WHERE unread.conversation_id = c.id
        AND unread.sender_id <> auth.uid()
        AND unread.read_at IS NULL
    )
  FROM public.marketplace_conversations c
  JOIN public.marketplace_items i ON i.id = c.item_id
  JOIN public.profiles current_profile ON current_profile.id = auth.uid()
  JOIN public.profiles peer
    ON peer.id = CASE WHEN c.buyer_id = auth.uid() THEN c.seller_id ELSE c.buyer_id END
  LEFT JOIN LATERAL (
    SELECT m.content, m.created_at
    FROM public.marketplace_conversation_messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC
    LIMIT 1
  ) latest ON TRUE
  WHERE auth.uid() IN (c.buyer_id, c.seller_id)
    AND c.community_id = current_profile.community_id
  ORDER BY COALESCE(latest.created_at, c.last_message_at) DESC;
$$;

ALTER TABLE public.marketplace_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_conversation_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_conversations_participant_select ON public.marketplace_conversations;
CREATE POLICY marketplace_conversations_participant_select
ON public.marketplace_conversations
FOR SELECT
TO authenticated
USING (
  auth.uid() IN (buyer_id, seller_id)
  AND community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
);

DROP POLICY IF EXISTS marketplace_conversation_messages_participant_select ON public.marketplace_conversation_messages;
CREATE POLICY marketplace_conversation_messages_participant_select
ON public.marketplace_conversation_messages
FOR SELECT
TO authenticated
USING (
  community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.marketplace_conversations c
    WHERE c.id = conversation_id
      AND auth.uid() IN (c.buyer_id, c.seller_id)
  )
);

DROP POLICY IF EXISTS marketplace_conversation_messages_participant_insert ON public.marketplace_conversation_messages;
CREATE POLICY marketplace_conversation_messages_participant_insert
ON public.marketplace_conversation_messages
FOR INSERT
TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.marketplace_conversations c
    WHERE c.id = conversation_id
      AND auth.uid() IN (c.buyer_id, c.seller_id)
      AND c.community_id = marketplace_conversation_messages.community_id
  )
);

REVOKE ALL ON public.marketplace_conversations FROM anon;
REVOKE ALL ON public.marketplace_conversation_messages FROM anon;
GRANT SELECT ON public.marketplace_conversations TO authenticated;
GRANT SELECT, INSERT ON public.marketplace_conversation_messages TO authenticated;

REVOKE ALL ON FUNCTION public.start_marketplace_conversation(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_marketplace_conversation_read(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_marketplace_inbox() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_marketplace_conversation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_marketplace_conversation_read(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_marketplace_inbox() TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'marketplace_conversation_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.marketplace_conversation_messages;
  END IF;
END $$;

COMMIT;

-- Commercial lead capture: persistent, server-only and delivery-aware.
BEGIN;

CREATE TABLE IF NOT EXISTS public.commercial_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL UNIQUE,
  admin_name TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  condo_name TEXT NOT NULL,
  message TEXT,
  source TEXT NOT NULL DEFAULT 'landing_contact'
    CHECK (source IN ('landing_contact', 'commercial_tour', 'onboarding_preactivation')),
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'notified', 'delivery_pending', 'contacted', 'closed')),
  customer_email_sent_at TIMESTAMPTZ,
  team_email_sent_at TIMESTAMPTZ,
  customer_email_id TEXT,
  team_email_id TEXT,
  delivery_error TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS commercial_leads_created_at_idx
  ON public.commercial_leads (created_at DESC);

CREATE INDEX IF NOT EXISTS commercial_leads_status_idx
  ON public.commercial_leads (status, created_at DESC);

CREATE INDEX IF NOT EXISTS commercial_leads_email_idx
  ON public.commercial_leads (LOWER(admin_email));

ALTER TABLE public.commercial_leads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.commercial_leads FROM anon;
REVOKE ALL ON public.commercial_leads FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.commercial_leads TO service_role;

COMMIT;

-- Per-community IoT webhook secret. Nullable/opt-in: communities without one
-- fall back to the legacy global IOT_WEBHOOK_SECRET env var so existing
-- deployed gateways keep working during rollout, but a stolen device secret
-- can no longer be used to spoof sensor events for OTHER communities once a
-- per-community secret is set.
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS iot_webhook_secret TEXT;
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS coco_autonomy boolean NOT NULL DEFAULT true;

-- Confidencialidad de CoCo (17-11-2026): ¿es personal de la comunidad? La usan las políticas de operation_events, ai_usage_events, agent_tasks y agent_trigger_rules.
CREATE OR REPLACE FUNCTION public.is_staff_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_profile_id AND role IN ('admin', 'concierge', 'superadmin')
    );
$;
REVOKE ALL ON FUNCTION public.is_staff_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff_profile(uuid) TO authenticated, service_role;

-- Twilio's webhook signature scheme has no timestamp/nonce, so a captured
-- valid request can otherwise be replayed indefinitely. Twilio's own
-- MessageSid is unique per message; recording it lets us reject replays
-- (and duplicate Twilio retries) without needing a time-window heuristic.
CREATE TABLE IF NOT EXISTS public.whatsapp_processed_messages (
  message_sid TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS whatsapp_processed_messages_processed_at_idx
  ON public.whatsapp_processed_messages (processed_at);

ALTER TABLE public.whatsapp_processed_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.whatsapp_processed_messages FROM anon;
REVOKE ALL ON public.whatsapp_processed_messages FROM authenticated;
GRANT SELECT, INSERT, DELETE ON public.whatsapp_processed_messages TO service_role;

-- Privacy compliance foundation (Ley 21.719).
CREATE TABLE IF NOT EXISTS public.privacy_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  community_id UUID REFERENCES public.communities(id) ON DELETE SET NULL,
  consent_type TEXT NOT NULL CHECK (consent_type IN ('terms', 'privacy_notice', 'whatsapp', 'ai_processing', 'sensitive_data')),
  action TEXT NOT NULL CHECK (action IN ('granted', 'withdrawn')),
  policy_version TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('signup', 'profile', 'privacy_center', 'admin_onboarding', 'chat', 'whatsapp')),
  subject_email TEXT,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS privacy_consent_events_user_idx ON public.privacy_consent_events (user_id, consent_type, created_at DESC);
CREATE INDEX IF NOT EXISTS privacy_consent_events_community_idx ON public.privacy_consent_events (community_id, created_at DESC);
ALTER TABLE public.privacy_consent_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "privacy_consent_events_select_own" ON public.privacy_consent_events FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.privacy_consent_events FROM anon, authenticated;
GRANT SELECT ON public.privacy_consent_events TO authenticated;
GRANT SELECT, INSERT ON public.privacy_consent_events TO service_role;

CREATE TABLE IF NOT EXISTS public.data_subject_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  community_id UUID REFERENCES public.communities(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('access', 'rectification', 'deletion', 'opposition', 'portability')),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'identity_check', 'in_progress', 'completed', 'rejected', 'cancelled')),
  subject_email TEXT NOT NULL,
  details TEXT,
  response_summary TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS data_subject_requests_user_idx ON public.data_subject_requests (user_id, received_at DESC);
CREATE INDEX IF NOT EXISTS data_subject_requests_status_idx ON public.data_subject_requests (status, due_at);
ALTER TABLE public.data_subject_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "data_subject_requests_select_own" ON public.data_subject_requests FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.data_subject_requests FROM anon, authenticated;
GRANT SELECT ON public.data_subject_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.data_subject_requests TO service_role;
ALTER TABLE public.profiles ALTER COLUMN whatsapp_enabled SET DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS solidarity_round_up_expense_unique
  ON public.solidarity_contributions (expense_id)
  WHERE type = 'round_up' AND expense_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.apply_verified_solidarity_round_up(
  p_community_id UUID, p_user_id UUID, p_expense_id UUID, p_amount NUMERIC
) RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_balance NUMERIC;
BEGIN
  IF p_amount <= 0 OR p_amount > 999 THEN RAISE EXCEPTION 'invalid-round-up-amount'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.expenses e JOIN public.profiles p ON p.unit_id = e.unit_id
    WHERE e.id = p_expense_id AND e.community_id = p_community_id AND e.status = 'paid'
      AND p.id = p_user_id AND p.community_id = p_community_id
  ) THEN RAISE EXCEPTION 'expense-not-paid-or-not-owned'; END IF;
  INSERT INTO public.solidarity_contributions (community_id, user_id, amount, type, expense_id)
    VALUES (p_community_id, p_user_id, p_amount, 'round_up', p_expense_id);
  INSERT INTO public.solidarity_funds (community_id, balance) VALUES (p_community_id, p_amount)
    ON CONFLICT (community_id) DO UPDATE SET balance = public.solidarity_funds.balance + EXCLUDED.balance, updated_at = NOW()
    RETURNING balance INTO v_balance;
  INSERT INTO public.solidarity_ledger (community_id, entry_type, amount, hours, description)
    VALUES (p_community_id, 'contribution', p_amount, 0, 'Redondeo verificado de gasto común pagado');
  RETURN v_balance;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_verified_solidarity_round_up(UUID, UUID, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_verified_solidarity_round_up(UUID, UUID, UUID, NUMERIC) TO service_role;

-- Aporte voluntario cobrado junto al gasto común en línea (20261214180000).
CREATE UNIQUE INDEX IF NOT EXISTS solidarity_contributions_payment_reference_unique
  ON public.solidarity_contributions (payment_reference)
  WHERE payment_reference IS NOT NULL;

CREATE OR REPLACE FUNCTION public.record_online_solidarity_contribution(
  p_community_id UUID,
  p_expense_id UUID,
  p_user_id UUID,
  p_amount NUMERIC,
  p_payment_reference TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contribution_id UUID;
  v_user_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 50000 THEN
    RAISE EXCEPTION 'invalid-contribution-amount';
  END IF;
  IF COALESCE(btrim(p_payment_reference), '') = '' THEN
    RAISE EXCEPTION 'missing-payment-reference';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.expenses e
    WHERE e.id = p_expense_id AND e.community_id = p_community_id
  ) THEN
    RAISE EXCEPTION 'expense-not-in-community';
  END IF;

  -- Quien pagó, si sigue en la comunidad. Si no, el aporte queda anónimo.
  SELECT p.id INTO v_user_id
  FROM public.profiles p
  WHERE p.id = p_user_id AND p.community_id = p_community_id;

  INSERT INTO public.solidarity_contributions (community_id, user_id, amount, type, expense_id, payment_reference)
  VALUES (p_community_id, v_user_id, p_amount, 'donation', p_expense_id, p_payment_reference)
  ON CONFLICT (payment_reference) WHERE payment_reference IS NOT NULL DO NOTHING
  RETURNING id INTO v_contribution_id;

  IF v_contribution_id IS NULL THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO public.solidarity_funds (community_id, balance)
  VALUES (p_community_id, p_amount)
  ON CONFLICT (community_id) DO UPDATE
    SET balance = public.solidarity_funds.balance + EXCLUDED.balance,
        updated_at = NOW();

  INSERT INTO public.solidarity_ledger (community_id, entry_type, amount, hours, description)
  VALUES (p_community_id, 'contribution', p_amount, 0, 'Aporte voluntario al pagar el gasto común en línea');

  RETURN 'recorded';
END;
$$;

REVOKE ALL ON FUNCTION public.record_online_solidarity_contribution(UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_solidarity_contribution(UUID, UUID, UUID, NUMERIC, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_solidarity_application(
  p_community_id UUID,
  p_application_id UUID,
  p_status TEXT,
  p_amount_approved NUMERIC DEFAULT NULL
)
RETURNS TABLE (user_id UUID, category TEXT, approved_amount NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_application public.solidarity_applications%ROWTYPE;
  v_amount NUMERIC;
BEGIN
  IF p_status NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'invalid-status'; END IF;
  SELECT * INTO v_application FROM public.solidarity_applications
    WHERE id = p_application_id AND community_id = p_community_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'application-not-found'; END IF;
  IF v_application.status <> 'pending' THEN RAISE EXCEPTION 'application-already-resolved'; END IF;
  IF p_status = 'approved' THEN
    v_amount := COALESCE(p_amount_approved, v_application.amount_requested);
    IF v_amount <= 0 OR v_amount > v_application.amount_requested THEN RAISE EXCEPTION 'invalid-approved-amount'; END IF;
    UPDATE public.solidarity_funds SET balance = balance - v_amount, updated_at = NOW()
      WHERE community_id = p_community_id AND balance >= v_amount;
    IF NOT FOUND THEN RAISE EXCEPTION 'insufficient-or-missing-fund'; END IF;
    UPDATE public.solidarity_applications SET status = 'approved', amount_approved = v_amount, resolved_at = NOW()
      WHERE id = p_application_id;
    INSERT INTO public.solidarity_ledger (community_id, entry_type, amount, hours, description)
      VALUES (p_community_id, 'subsidize', v_amount, 0, 'Subsidio solidario aprobado para una unidad anonimizada');
  ELSE
    v_amount := 0;
    UPDATE public.solidarity_applications SET status = 'rejected', amount_approved = 0, resolved_at = NOW()
      WHERE id = p_application_id;
  END IF;
  RETURN QUERY SELECT v_application.user_id, v_application.category, v_amount;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_solidarity_application(UUID, UUID, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_solidarity_application(UUID, UUID, TEXT, NUMERIC) TO service_role;

ALTER TABLE public.solidarity_applications
  ADD COLUMN IF NOT EXISTS sensitive_consent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sensitive_consent_version TEXT,
  ADD COLUMN IF NOT EXISTS sensitive_consent_scope TEXT;

ALTER TABLE public.communities
  ADD COLUMN IF NOT EXISTS iot_autonomous_actions_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS iot_autonomy_enabled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS iot_autonomy_enabled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Autocompletado y correccion de la lista de compras.
--
-- El vocabulario son los terminos que el catalogo puede responder de verdad.
-- Se guarda en tabla porque calcularlo recorre las ~92.000 filas del catalogo
-- (medido el 2026-09-08: entre 1,5 y 5,5 s) y la pregunta llega mientras
-- alguien escribe. Se rehace al terminar la carga nocturna, que es lo unico
-- que puede cambiar el resultado.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS supermarket_products_name_trgm_idx
  ON public.supermarket_products USING gin (name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS public.supermarket_search_terms (
  term TEXT PRIMARY KEY,
  products INTEGER NOT NULL CHECK (products > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS supermarket_search_terms_products_idx
  ON public.supermarket_search_terms (products DESC);

ALTER TABLE public.supermarket_search_terms ENABLE ROW LEVEL SECURITY;

-- Son nombres de productos de gondola: no dicen nada de nadie. Escribir es
-- cosa del proceso de carga, que corre con service_role y no pasa por RLS.
DROP POLICY IF EXISTS "supermarket_search_terms_read" ON public.supermarket_search_terms;
CREATE POLICY "supermarket_search_terms_read"
  ON public.supermarket_search_terms
  FOR SELECT
  TO authenticated
  USING (true);

-- Reconcile stock only after a complete, safely covered supermarket crawl.
BEGIN;

CREATE INDEX IF NOT EXISTS supermarket_products_stock_freshness_idx
  ON public.supermarket_products (store, last_seen_at)
  WHERE in_stock = TRUE;

CREATE INDEX IF NOT EXISTS supermarket_products_reconciliation_counts_idx
  ON public.supermarket_products (store, last_seen_at)
  INCLUDE (in_stock);

CREATE OR REPLACE FUNCTION public.finalize_supermarket_catalog_refresh(
  p_store TEXT,
  p_started_at TIMESTAMPTZ,
  p_finished_at TIMESTAMPTZ DEFAULT NOW()
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '60s'
AS $$
DECLARE
  v_current_in_stock INTEGER;
  v_observed INTEGER;
  v_minimum_observed INTEGER;
  v_marked_out INTEGER := 0;
  v_run_id UUID;
BEGIN
  IF p_store NOT IN (
    'Jumbo',
    'Santa Isabel',
    'Lider',
    'Unimarc',
    'Tottus',
    'aCuenta',
    'Irurzun'
  ) THEN
    RAISE EXCEPTION 'Unsupported supermarket: %', p_store
      USING ERRCODE = '22023';
  END IF;

  IF p_started_at IS NULL
    OR p_finished_at IS NULL
    OR p_finished_at < p_started_at
    OR p_finished_at > NOW() + INTERVAL '5 minutes'
  THEN
    RAISE EXCEPTION 'Invalid catalog refresh window'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    count(*) FILTER (WHERE in_stock),
    count(*) FILTER (
      WHERE last_seen_at >= p_started_at
        AND last_seen_at <= p_finished_at
    )
  INTO v_current_in_stock, v_observed
  FROM public.supermarket_products
  WHERE store = p_store;

  IF v_observed = 0 THEN
    RAISE EXCEPTION 'Refusing to reconcile % with an empty catalog', p_store
      USING ERRCODE = '22023';
  END IF;

  v_minimum_observed := CEIL(v_current_in_stock * 0.50)::INTEGER;
  IF v_current_in_stock > 0 AND v_observed < v_minimum_observed THEN
    RAISE EXCEPTION
      'Refusing to reconcile %: observed % of % in-stock products; minimum safe coverage is %',
      p_store,
      v_observed,
      v_current_in_stock,
      v_minimum_observed
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.supermarket_scrape_runs (
    requested_terms,
    source_status,
    product_count,
    status,
    fetched_at
  )
  VALUES (
    ARRAY['catalogo', p_store, 'stock-finalize'],
    jsonb_build_array(
      jsonb_build_object(
        'store', p_store,
        'query', 'catalogo-stock',
        'status', 'ok',
        'observed', v_observed,
        'previously_in_stock', v_current_in_stock
      )
    ),
    0,
    'completed',
    p_finished_at
  )
  RETURNING id INTO v_run_id;

  WITH changed AS (
    UPDATE public.supermarket_products
    SET
      in_stock = FALSE,
      last_run_id = v_run_id,
      updated_at = p_finished_at
    WHERE store = p_store
      AND in_stock = TRUE
      AND last_seen_at < p_started_at
    RETURNING id, price, list_price
  ),
  recorded AS (
    INSERT INTO public.supermarket_price_history (
      product_id,
      run_id,
      query,
      price,
      list_price,
      in_stock,
      observed_at
    )
    SELECT
      id,
      v_run_id,
      'catalogo-stock',
      price,
      list_price,
      FALSE,
      p_finished_at
    FROM changed
    RETURNING 1
  )
  SELECT count(*) INTO v_marked_out
  FROM recorded;

  UPDATE public.supermarket_scrape_runs
  SET
    product_count = v_marked_out,
    source_status = jsonb_build_array(
      jsonb_build_object(
        'store', p_store,
        'query', 'catalogo-stock',
        'status', 'ok',
        'observed', v_observed,
        'previously_in_stock', v_current_in_stock,
        'marked_out_of_stock', v_marked_out
      )
    )
  WHERE id = v_run_id;

  RETURN jsonb_build_object(
    'run_id', v_run_id,
    'store', p_store,
    'observed', v_observed,
    'previously_in_stock', v_current_in_stock,
    'marked_out_of_stock', v_marked_out,
    'started_at', p_started_at,
    'finished_at', p_finished_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_supermarket_catalog_refresh(TEXT, TIMESTAMPTZ, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_supermarket_catalog_refresh(TEXT, TIMESTAMPTZ, TIMESTAMPTZ)
  TO service_role;

-- Memoria de compras del hogar. Ver 20260905120000_supermarket_purchase_history.sql
-- para el razonamiento: se guarda el termino pedido y no el sku ganador, porque
-- el catalogo se mueve todos los dias y lo que la persona quiere no.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supermarket_history_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.supermarket_purchase_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  term TEXT NOT NULL CHECK (char_length(term) BETWEEN 1 AND 120),
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT CHECK (unit IS NULL OR char_length(unit) <= 16),
  store TEXT CHECK (store IS NULL OR char_length(store) <= 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS supermarket_purchase_history_user_term_idx
  ON public.supermarket_purchase_history (user_id, term, created_at DESC);
CREATE INDEX IF NOT EXISTS supermarket_purchase_history_user_recent_idx
  ON public.supermarket_purchase_history (user_id, created_at DESC);

ALTER TABLE public.supermarket_purchase_history ENABLE ROW LEVEL SECURITY;

-- Listas escritas, para reabrirlas. Ver 20261005014000_supermarket_saved_lists.sql.
CREATE TABLE IF NOT EXISTS public.supermarket_saved_lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 12000),
  body_key TEXT NOT NULL CHECK (char_length(body_key) BETWEEN 1 AND 12000),
  store TEXT CHECK (store IS NULL OR store IN ('Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'aCuenta')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS supermarket_saved_lists_user_recent_idx
  ON public.supermarket_saved_lists (user_id, updated_at DESC);

ALTER TABLE public.supermarket_saved_lists ENABLE ROW LEVEL SECURITY;

-- Promociones por volumen y pedido minimo (issue #96).
-- Ver 20261013140000_supermarket_volume_promotions.sql: promo_total_price
-- pesos por cada bloque de promo_min_qty unidades; promo_checked_at NULL
-- significa que el scraper nunca reviso el badge y el total es estimado.
-- Un ALTER por columna para que qa:schema-drift las reconozca todas.
ALTER TABLE public.supermarket_products ADD COLUMN IF NOT EXISTS promo_min_qty INTEGER;
ALTER TABLE public.supermarket_products ADD COLUMN IF NOT EXISTS promo_total_price INTEGER;
ALTER TABLE public.supermarket_products ADD COLUMN IF NOT EXISTS promo_label TEXT;
ALTER TABLE public.supermarket_products ADD COLUMN IF NOT EXISTS promo_group TEXT;
ALTER TABLE public.supermarket_products ADD COLUMN IF NOT EXISTS promo_checked_at TIMESTAMPTZ;
ALTER TABLE public.supermarket_products
  DROP CONSTRAINT IF EXISTS supermarket_products_volume_promo_check;
ALTER TABLE public.supermarket_products
  ADD CONSTRAINT supermarket_products_volume_promo_check
  CHECK (
    (promo_min_qty IS NULL AND promo_total_price IS NULL)
    OR (promo_min_qty BETWEEN 2 AND 1000 AND promo_total_price > 0)
  );

CREATE TABLE IF NOT EXISTS public.supermarket_store_policies (
  store TEXT PRIMARY KEY,
  minimum_order INTEGER,
  delivery_fee INTEGER,
  free_delivery_from INTEGER,
  source TEXT,
  observed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT supermarket_store_policies_store_check
    CHECK (store IN ('Jumbo', 'Santa Isabel', 'Lider', 'Unimarc', 'Tottus', 'aCuenta', 'Irurzun')),
  CONSTRAINT supermarket_store_policies_minimum_order_check
    CHECK (minimum_order IS NULL OR minimum_order > 0)
);

ALTER TABLE public.supermarket_store_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supermarket_store_policies_read" ON public.supermarket_store_policies;
CREATE POLICY "supermarket_store_policies_read"
  ON public.supermarket_store_policies
  FOR SELECT
  TO authenticated
  USING (true);


-- ############################################################################
-- Esquema completado desde la base, 2026-09-06
-- ############################################################################
--
-- Hasta esta fecha schema.sql declaraba 39 de las 94 tablas de produccion. El
-- resto -parking, solidaridad, agentes, cobranzas, supermercado- solo existia
-- en supabase/migrations/, asi que quien buscaba una tabla aca y no la
-- encontraba no podia saber si faltaba del archivo o de la base.
--
-- Nada de lo que sigue esta escrito a mano: sale de `supabase db dump` contra
-- produccion, con sus constraints, defaults, indices y politicas RLS reales.
-- Por eso usa el estilo de pg_dump ("public"."tabla") en vez del estilo escrito
-- a mano del resto del archivo; el guard reconoce las dos formas.
--
-- Al completarlo aparecio un fallo del propio guard: una tabla que solo tenia
-- un ALTER TABLE contaba como declarada aunque su CREATE TABLE no existiera, y
-- entonces el chequeo de columnas validaba unicamente las alteradas. Le pasaba
-- a solidarity_applications. Ahora solo cuenta como declarada la que tiene su
-- CREATE TABLE.
--
-- Para regenerar despues de un cambio grande:
--   npx supabase db dump --schema public -f dump.sql
--
-- ############################################################################

-- ============================================================
-- Tablas
-- ============================================================

CREATE TABLE IF NOT EXISTS "public"."agent_action_approvals" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "run_id" "uuid",
    "tool_call_id" "uuid",
    "user_id" "uuid",
    "community_id" "uuid",
    "decision" "text" NOT NULL,
    "reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_action_approvals_decision_check" CHECK (("decision" = ANY (ARRAY['approved'::"text", 'rejected'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_activity_log" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "community_id" "uuid",
    "user_id" "uuid",
    "agent_key" "text" NOT NULL,
    "action" "text" NOT NULL,
    "entity_type" "text",
    "entity_id" "uuid",
    "severity" "text" DEFAULT 'info'::"text" NOT NULL,
    "summary" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_activity_log_severity_check" CHECK (("severity" = ANY (ARRAY['info'::"text", 'success'::"text", 'warning'::"text", 'error'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_memories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "condominio_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" character varying(50) NOT NULL,
    "content" "text" NOT NULL,
    "embedding" "public"."vector"(1024),
    "importance" double precision NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "scope" "text" DEFAULT 'user'::"text" NOT NULL,
    "category" "text" DEFAULT 'general'::"text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_memories_scope_check" CHECK (("scope" = ANY (ARRAY['user'::"text", 'community'::"text"]))),
    CONSTRAINT "agent_memories_category_check" CHECK (("category" = ANY (ARRAY['general'::"text", 'preferencia'::"text", 'reglamento'::"text", 'proveedor'::"text", 'acuerdo'::"text"]))),
    CONSTRAINT "agent_memories_scope_category_check" CHECK (((("scope" = 'user'::"text") AND ("category" = ANY (ARRAY['preferencia'::"text", 'general'::"text"]))) OR (("scope" = 'community'::"text") AND ("category" = ANY (ARRAY['reglamento'::"text", 'proveedor'::"text", 'acuerdo'::"text", 'general'::"text"])))))
);

CREATE TABLE IF NOT EXISTS "public"."agent_policies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "agent_key" "text" NOT NULL,
    "autonomy_level" "text" DEFAULT 'manual'::"text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "max_daily_actions" integer DEFAULT 100 NOT NULL,
    "updated_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_policies_agent_key_check" CHECK (("agent_key" = ANY (ARRAY['finance'::"text", 'maintenance'::"text", 'concierge'::"text", 'community'::"text"]))),
    CONSTRAINT "agent_policies_autonomy_level_check" CHECK (("autonomy_level" = ANY (ARRAY['manual'::"text", 'semi_autonomous'::"text", 'autonomous'::"text"]))),
    CONSTRAINT "agent_policies_max_daily_actions_check" CHECK (("max_daily_actions" > 0))
);

CREATE TABLE IF NOT EXISTS "public"."agent_runs" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "user_id" "uuid",
    "community_id" "uuid",
    "agent_key" "text" NOT NULL,
    "intent" "text" NOT NULL,
    "user_message" "text" NOT NULL,
    "autonomy_level" "text" DEFAULT 'manual'::"text" NOT NULL,
    "status" "text" DEFAULT 'preview'::"text" NOT NULL,
    "summary" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "agent_runs_autonomy_level_check" CHECK (("autonomy_level" = ANY (ARRAY['manual'::"text", 'semi_autonomous'::"text", 'autonomous'::"text"]))),
    CONSTRAINT "agent_runs_status_check" CHECK (("status" = ANY (ARRAY['preview'::"text", 'awaiting_confirmation'::"text", 'executed'::"text", 'rejected'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_task_steps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "task_id" "uuid" NOT NULL,
    "position" integer NOT NULL,
    "step_key" "text" NOT NULL,
    "title" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "input" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "output" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "error" "text",
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    CONSTRAINT "agent_task_steps_attempts_check" CHECK (("attempts" >= 0)),
    CONSTRAINT "agent_task_steps_position_check" CHECK (("position" >= 0)),
    CONSTRAINT "agent_task_steps_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text", 'waiting_human'::"text", 'skipped'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "created_by" "uuid",
    "agent_key" "text" NOT NULL,
    "playbook_key" "text",
    "goal" "text" NOT NULL,
    "status" "text" DEFAULT 'planned'::"text" NOT NULL,
    "current_step" integer DEFAULT 0 NOT NULL,
    "retry_count" integer DEFAULT 0 NOT NULL,
    "max_retries" integer DEFAULT 1 NOT NULL,
    "context" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "result" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_error" "text",
    "next_run_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "agent_tasks_agent_key_check" CHECK (("agent_key" = ANY (ARRAY['finance'::"text", 'maintenance'::"text", 'concierge'::"text", 'community'::"text"]))),
    CONSTRAINT "agent_tasks_current_step_check" CHECK (("current_step" >= 0)),
    CONSTRAINT "agent_tasks_max_retries_check" CHECK ((("max_retries" >= 0) AND ("max_retries" <= 5))),
    CONSTRAINT "agent_tasks_retry_count_check" CHECK (("retry_count" >= 0)),
    CONSTRAINT "agent_tasks_status_check" CHECK (("status" = ANY (ARRAY['planned'::"text", 'running'::"text", 'waiting_human'::"text", 'completed'::"text", 'failed'::"text", 'escalated'::"text", 'cancelled'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_tool_calls" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "run_id" "uuid",
    "user_id" "uuid",
    "community_id" "uuid",
    "tool_name" "text" NOT NULL,
    "args" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "result" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "requires_confirmation" boolean DEFAULT true NOT NULL,
    "status" "text" DEFAULT 'proposed'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "executed_at" timestamp with time zone,
    CONSTRAINT "agent_tool_calls_status_check" CHECK (("status" = ANY (ARRAY['proposed'::"text", 'executed'::"text", 'failed'::"text", 'rejected'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_trigger_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "rule_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "signal_key" "text" NOT NULL,
    "dedupe_key" "text" NOT NULL,
    "metric" numeric DEFAULT 0 NOT NULL,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'detected'::"text" NOT NULL,
    "run_id" "uuid",
    "tool_call_id" "uuid",
    "error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "processed_at" timestamp with time zone,
    CONSTRAINT "agent_trigger_events_status_check" CHECK (("status" = ANY (ARRAY['detected'::"text", 'proposal_created'::"text", 'skipped'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."agent_trigger_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "agent_key" "text" NOT NULL,
    "playbook_key" "text" NOT NULL,
    "name" "text" NOT NULL,
    "signal_key" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "interval_minutes" integer DEFAULT 1440 NOT NULL,
    "cooldown_minutes" integer DEFAULT 720 NOT NULL,
    "threshold" "jsonb" DEFAULT '{"minimum": 1}'::"jsonb" NOT NULL,
    "context" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_evaluated_at" timestamp with time zone,
    "last_triggered_at" timestamp with time zone,
    "next_run_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_trigger_rules_agent_key_check" CHECK (("agent_key" = ANY (ARRAY['finance'::"text", 'maintenance'::"text", 'concierge'::"text", 'community'::"text"]))),
    CONSTRAINT "agent_trigger_rules_cooldown_minutes_check" CHECK ((("cooldown_minutes" >= 15) AND ("cooldown_minutes" <= 43200))),
    CONSTRAINT "agent_trigger_rules_interval_minutes_check" CHECK ((("interval_minutes" >= 15) AND ("interval_minutes" <= 43200))),
    CONSTRAINT "agent_trigger_rules_signal_key_check" CHECK (("signal_key" = ANY (ARRAY['overdue_expenses'::"text", 'maintenance_backlog'::"text", 'onboarding_gap'::"text", 'emergency_readiness'::"text", 'coco_reminder'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."ai_budgets" (
    "community_id" "uuid" NOT NULL,
    "plan" "text" DEFAULT 'pro'::"text" NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "monthly_token_limit" integer DEFAULT 10000000 NOT NULL,
    "monthly_image_limit" integer DEFAULT 30 NOT NULL,
    "monthly_cost_limit_cents" integer DEFAULT 1000 NOT NULL,
    "resident_daily_token_limit" integer DEFAULT 100000 NOT NULL,
    "staff_daily_token_limit" integer DEFAULT 300000 NOT NULL,
    "heavy_action_daily_limit" integer DEFAULT 20 NOT NULL,
    "reset_day" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "staff_daily_cost_cents" integer DEFAULT 200 NOT NULL,
    "staff_weekly_cost_cents" integer DEFAULT 600 NOT NULL,
    "resident_daily_cost_cents" integer DEFAULT 50 NOT NULL,
    "resident_weekly_cost_cents" integer DEFAULT 150 NOT NULL,
    CONSTRAINT "ai_budgets_heavy_action_daily_limit_check" CHECK (("heavy_action_daily_limit" >= 0)),
    CONSTRAINT "ai_budgets_monthly_cost_limit_cents_check" CHECK (("monthly_cost_limit_cents" >= 0)),
    CONSTRAINT "ai_budgets_monthly_image_limit_check" CHECK (("monthly_image_limit" >= 0)),
    CONSTRAINT "ai_budgets_monthly_token_limit_check" CHECK (("monthly_token_limit" >= 0)),
    CONSTRAINT "ai_budgets_plan_check" CHECK (("plan" = ANY (ARRAY['demo'::"text", 'essential'::"text", 'pro'::"text", 'enterprise'::"text"]))),
    CONSTRAINT "ai_budgets_reset_day_check" CHECK ((("reset_day" >= 1) AND ("reset_day" <= 28))),
    CONSTRAINT "ai_budgets_resident_daily_token_limit_check" CHECK (("resident_daily_token_limit" >= 0)),
    CONSTRAINT "ai_budgets_staff_daily_token_limit_check" CHECK (("staff_daily_token_limit" >= 0))
);

CREATE TABLE IF NOT EXISTS "public"."ai_usage_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid",
    "user_id" "uuid",
    "role" "text",
    "module" "text" NOT NULL,
    "provider" "text" NOT NULL,
    "model" "text",
    "action_type" "text" DEFAULT 'chat'::"text" NOT NULL,
    "prompt_tokens" integer DEFAULT 0 NOT NULL,
    "completion_tokens" integer DEFAULT 0 NOT NULL,
    "total_tokens" integer DEFAULT 0 NOT NULL,
    "image_count" integer DEFAULT 0 NOT NULL,
    "estimated_cost_cents" numeric(12,4) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'success'::"text" NOT NULL,
    "blocked_reason" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ai_usage_events_action_type_check" CHECK (("action_type" = ANY (ARRAY['chat'::"text", 'image'::"text", 'embedding'::"text", 'extraction'::"text", 'course'::"text", 'fallback'::"text", 'other'::"text"]))),
    CONSTRAINT "ai_usage_events_completion_tokens_check" CHECK (("completion_tokens" >= 0)),
    CONSTRAINT "ai_usage_events_estimated_cost_cents_check" CHECK (("estimated_cost_cents" >= (0)::numeric)),
    CONSTRAINT "ai_usage_events_image_count_check" CHECK (("image_count" >= 0)),
    CONSTRAINT "ai_usage_events_prompt_tokens_check" CHECK (("prompt_tokens" >= 0)),
    CONSTRAINT "ai_usage_events_status_check" CHECK (("status" = ANY (ARRAY['success'::"text", 'error'::"text", 'blocked'::"text", 'skipped'::"text", 'fallback'::"text"]))),
    CONSTRAINT "ai_usage_events_total_tokens_check" CHECK (("total_tokens" >= 0))
);

CREATE TABLE IF NOT EXISTS "public"."annual_budgets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "year" integer NOT NULL,
    "category" "text" NOT NULL,
    "annual_amount" numeric(14,2) NOT NULL,
    "notes" "text",
    "created_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "annual_budgets_annual_amount_check" CHECK (("annual_amount" >= (0)::numeric)),
    CONSTRAINT "annual_budgets_category_check" CHECK (("category" = ANY (ARRAY['water'::"text", 'electricity'::"text", 'gas'::"text", 'salaries'::"text", 'maintenance'::"text", 'security'::"text", 'other'::"text"]))),
    CONSTRAINT "annual_budgets_year_check" CHECK ((("year" >= 2020) AND ("year" <= 2100)))
);

CREATE TABLE IF NOT EXISTS "public"."api_rate_limits" (
    "scope" "text" NOT NULL,
    "subject_hash" "text" NOT NULL,
    "window_started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "request_count" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "api_rate_limits_request_count_check" CHECK (("request_count" >= 0))
);

CREATE TABLE IF NOT EXISTS "public"."bank_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "txn_date" "date" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "reference" "text",
    "import_key" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "matched_payment_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "bank_transactions_amount_check" CHECK (("amount" <> (0)::numeric)),
    CONSTRAINT "bank_transactions_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'matched'::"text", 'ignored'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."billing_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "month" "text" NOT NULL,
    "status" "text" DEFAULT 'issued'::"text" NOT NULL,
    "total_amount" numeric(14,2) DEFAULT 0 NOT NULL,
    "units_count" integer DEFAULT 0 NOT NULL,
    "due_date" "date" NOT NULL,
    "fallback_equal_split" boolean DEFAULT false NOT NULL,
    "issued_by" "uuid",
    "issued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "billing_runs_status_check" CHECK (("status" = ANY (ARRAY['issued'::"text", 'cancelled'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."building_assets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" DEFAULT '00000000-0000-0000-0000-000000000000'::"uuid",
    "name" "text" NOT NULL,
    "category" "text" DEFAULT 'other'::"text" NOT NULL,
    "brand" "text",
    "model" "text",
    "installation_date" "date",
    "location" "text",
    "health_status" "text" DEFAULT 'optimal'::"text" NOT NULL,
    "last_maintenance" "date",
    "next_maintenance" "date",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "building_assets_health_status_check" CHECK (("health_status" = ANY (ARRAY['optimal'::"text", 'warning'::"text", 'critical'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."chat_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sender_id" "uuid" NOT NULL,
    "receiver_id" "uuid",
    "content" "text" NOT NULL,
    "read" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"()
);

CREATE TABLE IF NOT EXISTS "public"."coco_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_key" "text" NOT NULL,
    "conversation" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "user_context" "jsonb",
    "auth_state" "text",
    "auth_attempts" integer DEFAULT 0,
    "last_activity" timestamp with time zone DEFAULT "now"(),
    "expires_at" timestamp with time zone DEFAULT ("now"() + '24:00:00'::interval)
);

CREATE TABLE IF NOT EXISTS public.coco_routines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  instruction text NOT NULL,
  cadence text NOT NULL,
  weekday smallint,
  day_of_month smallint,
  time_local text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- El aviso de una rutina y su próximo horario se confirman juntos.
-- Solo servidor; el destinatario sale de la fila, nunca de la petición.
CREATE OR REPLACE FUNCTION public.complete_coco_routine_delivery(
  p_routine_id uuid,
  p_expected_run_at timestamptz,
  p_run_at timestamptz,
  p_next_run_at timestamptz,
  p_body text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_community_id uuid;
  v_recipient_id uuid;
BEGIN
  IF p_expected_run_at IS NULL OR p_run_at IS NULL OR p_next_run_at IS NULL
    OR p_expected_run_at > p_run_at OR p_next_run_at <= p_run_at
    OR p_body IS NULL OR btrim(p_body) = '' THEN
    RAISE EXCEPTION 'Rutina: ejecución inválida' USING ERRCODE = '22023';
  END IF;

  UPDATE public.coco_routines
    SET last_run_at = p_run_at, next_run_at = p_next_run_at, updated_at = p_run_at
    WHERE id = p_routine_id AND status = 'active' AND next_run_at = p_expected_run_at
      AND created_by IS NOT NULL
    RETURNING community_id, created_by INTO v_community_id, v_recipient_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.notifications (user_id, community_id, type, category, title, body, link, read)
    VALUES (v_recipient_id, v_community_id, 'info', 'coco_routine', 'Tu rutina de CoCo', left(p_body, 400), '/chat', false);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_coco_routine_delivery(uuid, timestamptz, timestamptz, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_coco_routine_delivery(uuid, timestamptz, timestamptz, timestamptz, text)
  TO service_role;

CREATE TABLE IF NOT EXISTS public.coco_google_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  google_email text NOT NULL,
  access_token text NOT NULL,
  refresh_token text,
  scopes text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.coco_email_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  to_email text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'saved',
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.coco_memory_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  fact text NOT NULL,
  fact_key text NOT NULL,
  category text NOT NULL,
  status text NOT NULL DEFAULT 'proposed',
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.coco_outbound_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  filename text NOT NULL,
  content_type text NOT NULL,
  body text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.coco_proactive_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'proposed',
  title text NOT NULL,
  body text NOT NULL,
  href text NOT NULL,
  subject_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.coco_scheduler_ticks (
  mode text NOT NULL,
  bucket timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "public"."coco_user_memory" (
    "user_id" "uuid" NOT NULL,
    "community_id" "uuid",
    "facts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."community_expenses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "month" "text" NOT NULL,
    "category" "text" DEFAULT 'other'::"text" NOT NULL,
    "label" "text" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "provider" "text",
    "document_url" "text",
    "document_sha256" "text",
    "notes" "text",
    "prorate_method" "text" DEFAULT 'share'::"text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "utility_customer_number" "text",
    "service_period" "text",
    "bill_due_date" "date",
    "consumption_value" numeric(14,3),
    "consumption_unit" "text",
    CONSTRAINT "community_expenses_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "community_expenses_category_check" CHECK (("category" = ANY (ARRAY['water'::"text", 'electricity'::"text", 'gas'::"text", 'salaries'::"text", 'maintenance'::"text", 'security'::"text", 'other'::"text"]))),
    CONSTRAINT "community_expenses_prorate_method_check" CHECK (("prorate_method" = ANY (ARRAY['share'::"text", 'equal'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."instagram_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "connected_by" "uuid",
    "instagram_user_id" "text",
    "username" "text",
    "page_id" "text",
    "encrypted_access_token" "text",
    "token_expires_at" timestamp with time zone,
    "status" "text" DEFAULT 'not_connected'::"text" NOT NULL,
    "last_error" "text",
    "connected_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "instagram_connections_status_check" CHECK (("status" = ANY (ARRAY['not_connected'::"text", 'connected'::"text", 'needs_reauth'::"text", 'disabled'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."maintenance_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" DEFAULT '00000000-0000-0000-0000-000000000000'::"uuid",
    "asset_id" "uuid",
    "task_id" "uuid",
    "performed_by" "text" DEFAULT 'Administracion'::"text" NOT NULL,
    "description" "text" NOT NULL,
    "cost" numeric(12,0) DEFAULT 0 NOT NULL,
    "date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "attachments" "text"[] DEFAULT '{}'::"text"[],
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."maintenance_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" DEFAULT '00000000-0000-0000-0000-000000000000'::"uuid",
    "asset_id" "uuid",
    "title" "text" NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "frequency" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "due_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "priority" "text" DEFAULT 'medium'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "maintenance_tasks_priority_check" CHECK (("priority" = ANY (ARRAY['low'::"text", 'medium'::"text", 'high'::"text"]))),
    CONSTRAINT "maintenance_tasks_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'in_progress'::"text", 'completed'::"text", 'overdue'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."marketing_reel_campaigns" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "objective" "text" NOT NULL,
    "audience" "text" DEFAULT 'administrators'::"text" NOT NULL,
    "tone" "text" DEFAULT 'premium'::"text" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketing_reel_campaigns_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'active'::"text", 'paused'::"text", 'completed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."marketing_reels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "campaign_id" "uuid",
    "created_by" "uuid",
    "title" "text" NOT NULL,
    "objective" "text" NOT NULL,
    "audience" "text" DEFAULT 'administrators'::"text" NOT NULL,
    "tone" "text" DEFAULT 'premium'::"text" NOT NULL,
    "duration_seconds" integer DEFAULT 35 NOT NULL,
    "feature_focus" "text" DEFAULT 'Agent Center'::"text" NOT NULL,
    "proof_point" "text",
    "offer" "text",
    "call_to_action" "text",
    "creative_package" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "render_spec" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "video_url" "text",
    "thumbnail_url" "text",
    "caption" "text" DEFAULT ''::"text" NOT NULL,
    "hashtags" "text"[] DEFAULT ARRAY[]::"text"[] NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "scheduled_at" timestamp with time zone,
    "published_at" timestamp with time zone,
    "instagram_media_id" "text",
    "failure_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "marketing_reels_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'generated'::"text", 'rendering'::"text", 'rendered'::"text", 'approved'::"text", 'scheduled'::"text", 'publishing'::"text", 'published'::"text", 'blocked'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."marketplace_chats" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "item_id" "uuid" NOT NULL,
    "buyer_id" "uuid" NOT NULL,
    "seller_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."marketplace_messages" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "chat_id" "uuid" NOT NULL,
    "sender_id" "uuid" NOT NULL,
    "content" "text" NOT NULL,
    "read_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "timezone"('utc'::"text", "now"()) NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."onboarding_import_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "source" "text" DEFAULT 'admin_onboarding'::"text" NOT NULL,
    "status" "text" DEFAULT 'processing'::"text" NOT NULL,
    "document_count" integer DEFAULT 0 NOT NULL,
    "row_count" integer DEFAULT 0 NOT NULL,
    "valid_row_count" integer DEFAULT 0 NOT NULL,
    "warning_count" integer DEFAULT 0 NOT NULL,
    "warnings" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "onboarding_import_batches_source_check" CHECK (("source" = ANY (ARRAY['admin_onboarding'::"text", 'agent_center'::"text"]))),
    CONSTRAINT "onboarding_import_batches_status_check" CHECK (("status" = ANY (ARRAY['processing'::"text", 'review'::"text", 'syncing'::"text", 'synced'::"text", 'partial'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."onboarding_import_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "file_name" "text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "mime_type" "text",
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "checksum" "text",
    "status" "text" DEFAULT 'processing'::"text" NOT NULL,
    "extracted_rows" integer DEFAULT 0 NOT NULL,
    "error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "document_kind" "text" DEFAULT 'resident_roster'::"text" NOT NULL,
    "summary" "text" DEFAULT ''::"text" NOT NULL,
    "search_text" "text" DEFAULT ''::"text" NOT NULL,
    "search_vector" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"simple"'::"regconfig", ((((COALESCE("file_name", ''::"text") || ' '::"text") || COALESCE("summary", ''::"text")) || ' '::"text") || COALESCE("search_text", ''::"text")))) STORED,
    CONSTRAINT "onboarding_import_documents_status_check" CHECK (("status" = ANY (ARRAY['processing'::"text", 'extracted'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."onboarding_import_rows" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "document_id" "uuid",
    "community_id" "uuid" NOT NULL,
    "row_index" integer NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "unit_number" "text" DEFAULT ''::"text" NOT NULL,
    "email" "text" DEFAULT ''::"text" NOT NULL,
    "phone" "text" DEFAULT ''::"text" NOT NULL,
    "dedupe_key" "text" NOT NULL,
    "status" "text" DEFAULT 'staged'::"text" NOT NULL,
    "warnings" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "error" "text",
    "raw_data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "onboarding_import_rows_status_check" CHECK (("status" = ANY (ARRAY['staged'::"text", 'synced'::"text", 'unit_only'::"text", 'failed'::"text", 'skipped'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."operation_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "actor_id" "uuid",
    "actor_role" "text",
    "action" "text" NOT NULL,
    "entity_type" "text" NOT NULL,
    "entity_id" "text",
    "severity" "text" DEFAULT 'info'::"text" NOT NULL,
    "status" "text" DEFAULT 'success'::"text" NOT NULL,
    "summary" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "request_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "operation_events_severity_check" CHECK (("severity" = ANY (ARRAY['info'::"text", 'success'::"text", 'warning'::"text", 'error'::"text"]))),
    CONSTRAINT "operation_events_status_check" CHECK (("status" = ANY (ARRAY['success'::"text", 'error'::"text", 'blocked'::"text", 'pending'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."parking_access_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "booking_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "event_type" "text" NOT NULL,
    "recorded_by" "uuid",
    "notes" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "parking_access_events_event_type_check" CHECK (("event_type" = ANY (ARRAY['entry'::"text", 'exit'::"text", 'denied'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."parking_bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "spot_id" "uuid" NOT NULL,
    "driver_id" "uuid" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "driver_is_resident" boolean DEFAULT false NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "total_amount" integer DEFAULT 0 NOT NULL,
    "community_fee_amount" integer DEFAULT 0 NOT NULL,
    "owner_payout_amount" integer DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'confirmed'::"text" NOT NULL,
    "payment_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "access_code" "text" NOT NULL,
    "cancelled_at" timestamp with time zone,
    "cancelled_by" "uuid",
    "cancellation_reason" "text",
    "rating" smallint,
    "rating_comment" "text",
    "rated_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "parking_bookings_community_fee_amount_check" CHECK (("community_fee_amount" >= 0)),
    CONSTRAINT "parking_bookings_owner_payout_amount_check" CHECK (("owner_payout_amount" >= 0)),
    CONSTRAINT "parking_bookings_payment_status_check" CHECK (("payment_status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'refunded'::"text", 'failed'::"text", 'voided'::"text"]))),
    CONSTRAINT "parking_bookings_range_valid" CHECK (("ends_at" > "starts_at")),
    CONSTRAINT "parking_bookings_status_check" CHECK (("status" = ANY (ARRAY['confirmed'::"text", 'active'::"text", 'completed'::"text", 'cancelled'::"text", 'no_show'::"text"]))),
    CONSTRAINT "parking_bookings_total_amount_check" CHECK (("total_amount" >= 0))
);

CREATE TABLE IF NOT EXISTS "public"."parking_community_access" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "driver_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "message" "text" DEFAULT ''::"text" NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "review_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "parking_community_access_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."parking_drivers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "profile_id" "uuid",
    "full_name" "text" NOT NULL,
    "phone" "text" NOT NULL,
    "national_id" "text",
    "plate" "text" NOT NULL,
    "vehicle_description" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "parking_drivers_full_name_check" CHECK ((("char_length"("btrim"("full_name")) >= 2) AND ("char_length"("btrim"("full_name")) <= 120))),
    CONSTRAINT "parking_drivers_national_id_check" CHECK ((("national_id" IS NULL) OR (("char_length"("btrim"("national_id")) >= 7) AND ("char_length"("btrim"("national_id")) <= 15)))),
    CONSTRAINT "parking_drivers_phone_check" CHECK ((("char_length"("btrim"("phone")) >= 8) AND ("char_length"("btrim"("phone")) <= 20))),
    CONSTRAINT "parking_drivers_plate_check" CHECK ((("char_length"("btrim"("plate")) >= 4) AND ("char_length"("btrim"("plate")) <= 10)))
);

CREATE TABLE IF NOT EXISTS "public"."parking_spot_availability" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "spot_id" "uuid" NOT NULL,
    "weekday" smallint NOT NULL,
    "start_time" time without time zone NOT NULL,
    "end_time" time without time zone NOT NULL,
    CONSTRAINT "parking_availability_window_valid" CHECK (("end_time" > "start_time")),
    CONSTRAINT "parking_spot_availability_weekday_check" CHECK ((("weekday" >= 0) AND ("weekday" <= 6)))
);

CREATE TABLE IF NOT EXISTS "public"."parking_spots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "unit_label" "text" DEFAULT ''::"text" NOT NULL,
    "label" "text" NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "access_notes" "text" DEFAULT ''::"text" NOT NULL,
    "vehicle_size" "text" DEFAULT 'auto'::"text" NOT NULL,
    "is_covered" boolean DEFAULT false NOT NULL,
    "has_ev_charger" boolean DEFAULT false NOT NULL,
    "hourly_rate" integer DEFAULT 0 NOT NULL,
    "daily_rate" integer,
    "monthly_rate" integer,
    "min_hours" integer DEFAULT 1 NOT NULL,
    "allows_external" boolean DEFAULT false NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "approved_by" "uuid",
    "approved_at" timestamp with time zone,
    "rejection_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "floor_level" "text" DEFAULT 'S1'::"text" NOT NULL,
    CONSTRAINT "parking_spots_daily_rate_check" CHECK ((("daily_rate" IS NULL) OR ("daily_rate" >= 0))),
    CONSTRAINT "parking_spots_floor_level_valid" CHECK (("floor_level" = ANY (ARRAY['S1'::"text", 'S2'::"text", 'S3'::"text", 'PB'::"text", 'EXT'::"text"]))),
    CONSTRAINT "parking_spots_hourly_rate_check" CHECK (("hourly_rate" >= 0)),
    CONSTRAINT "parking_spots_label_check" CHECK ((("char_length"("btrim"("label")) >= 1) AND ("char_length"("btrim"("label")) <= 40))),
    CONSTRAINT "parking_spots_min_hours_check" CHECK ((("min_hours" >= 1) AND ("min_hours" <= 24))),
    CONSTRAINT "parking_spots_monthly_rate_check" CHECK ((("monthly_rate" IS NULL) OR ("monthly_rate" >= 0))),
    CONSTRAINT "parking_spots_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'pending_approval'::"text", 'published'::"text", 'paused'::"text", 'rejected'::"text"]))),
    CONSTRAINT "parking_spots_vehicle_size_check" CHECK (("vehicle_size" = ANY (ARRAY['moto'::"text", 'auto'::"text", 'suv'::"text", 'camioneta'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."platform_operation_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "actor_id" "uuid",
    "actor_email" "text",
    "action" "text" NOT NULL,
    "entity_type" "text" NOT NULL,
    "entity_id" "text",
    "summary" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."reserve_fund_movements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "amount" numeric(14,2) NOT NULL,
    "month" "text" NOT NULL,
    "label" "text" NOT NULL,
    "notes" "text",
    "billing_run_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reserve_fund_movements_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "reserve_fund_movements_kind_check" CHECK (("kind" = ANY (ARRAY['contribution'::"text", 'withdrawal'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."solidarity_applications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "description" "text" NOT NULL,
    "amount_requested" numeric(10,2) NOT NULL,
    "amount_approved" numeric(10,2) DEFAULT 0.00,
    "status" "text" DEFAULT 'pending'::"text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    "sensitive_consent_at" timestamp with time zone,
    "sensitive_consent_version" "text",
    "sensitive_consent_scope" "text",
    CONSTRAINT "solidarity_applications_amount_requested_check" CHECK (("amount_requested" > (0)::numeric)),
    CONSTRAINT "solidarity_applications_category_check" CHECK (("category" = ANY (ARRAY['unemployment'::"text", 'pensioner'::"text", 'medical'::"text", 'emergency'::"text"]))),
    CONSTRAINT "solidarity_applications_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."solidarity_contributions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "amount" numeric(10,2) NOT NULL,
    "type" "text" NOT NULL,
    "expense_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "payment_reference" "text",
    CONSTRAINT "solidarity_contributions_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "solidarity_contributions_type_check" CHECK (("type" = ANY (ARRAY['round_up'::"text", 'donation'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."solidarity_funds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "balance" numeric(12,2) DEFAULT 0.00 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."solidarity_ledger" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "entry_type" "text" NOT NULL,
    "amount" numeric(12,2) DEFAULT 0.00 NOT NULL,
    "hours" numeric(4,1) DEFAULT 0.0 NOT NULL,
    "description" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "solidarity_ledger_entry_type_check" CHECK (("entry_type" = ANY (ARRAY['contribution'::"text", 'subsidize'::"text", 'work_offset'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."solidarity_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "category" "text" NOT NULL,
    "hours" numeric(4,1) NOT NULL,
    "status" "text" DEFAULT 'free'::"text",
    "reserved_by" "uuid",
    "reserved_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "verified_by" "uuid",
    "pin_code" "text" DEFAULT '1234'::"text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "solidarity_tasks_category_check" CHECK (("category" = ANY (ARRAY['gardening'::"text", 'packages'::"text", 'recycling'::"text", 'digital'::"text"]))),
    CONSTRAINT "solidarity_tasks_hours_check" CHECK (("hours" > (0)::numeric)),
    CONSTRAINT "solidarity_tasks_status_check" CHECK (("status" = ANY (ARRAY['free'::"text", 'reserved'::"text", 'completed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_cart_plans" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "user_id" "uuid",
    "community_id" "uuid",
    "store" "text" NOT NULL,
    "items" "jsonb" NOT NULL,
    "item_count" integer DEFAULT 0 NOT NULL,
    "fetch_count" integer DEFAULT 0 NOT NULL,
    "max_fetches" integer DEFAULT 5 NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_group_order_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "requested_term" "text" NOT NULL,
    "quantity" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supermarket_group_order_items_quantity_check" CHECK ((("quantity" >= 1) AND ("quantity" <= 500))),
    CONSTRAINT "supermarket_group_order_items_requested_term_check" CHECK ((("char_length"("requested_term") >= 2) AND ("char_length"("requested_term") <= 80)))
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_group_order_members" (
    "order_id" "uuid" NOT NULL,
    "community_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "paid_at" timestamp with time zone,
    "paid_marked_by" "uuid"
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_group_orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "closes_at" "date" NOT NULL,
    "selected_store" "text",
    "selected_total" integer,
    "selected_channel_type" "text",
    "retailer_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "selected_items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "client_request_id" "uuid",
    "governance_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "coordinator_id" "uuid",
    "validated_by" "uuid",
    "validated_at" timestamp with time zone,
    "governance_note" "text",
    "final_total" integer,
    "purchased_at" timestamp with time zone,
    CONSTRAINT "supermarket_group_orders_final_total_check" CHECK ((("final_total" IS NULL) OR ("final_total" > 0))),
    CONSTRAINT "supermarket_group_orders_governance_status_check" CHECK (("governance_status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'changes_requested'::"text", 'rejected'::"text", 'suspended'::"text", 'closed'::"text"]))),
    CONSTRAINT "supermarket_group_orders_selected_channel_type_check" CHECK ((("selected_channel_type" IS NULL) OR ("selected_channel_type" = ANY (ARRAY['retail'::"text", 'wholesale'::"text"])))),
    CONSTRAINT "supermarket_group_orders_selected_items_check" CHECK (("jsonb_typeof"("selected_items") = 'array'::"text")),
    CONSTRAINT "supermarket_group_orders_selected_store_check" CHECK ((("selected_store" IS NULL) OR ("selected_store" = ANY (ARRAY['Jumbo'::"text", 'Santa Isabel'::"text", 'Lider'::"text", 'Unimarc'::"text", 'Tottus'::"text", 'aCuenta'::"text", 'Irurzun'::"text"])))),
    CONSTRAINT "supermarket_group_orders_selected_total_check" CHECK ((("selected_total" IS NULL) OR ("selected_total" > 0))),
    CONSTRAINT "supermarket_group_orders_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'ready'::"text", 'locked'::"text", 'completed'::"text", 'cancelled'::"text"]))),
    CONSTRAINT "supermarket_group_orders_title_check" CHECK ((("char_length"("title") >= 3) AND ("char_length"("title") <= 120)))
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_price_history" (
    "id" bigint NOT NULL,
    "product_id" "uuid" NOT NULL,
    "run_id" "uuid" NOT NULL,
    "query" "text" NOT NULL,
    "price" integer NOT NULL,
    "list_price" integer,
    "in_stock" boolean NOT NULL,
    "observed_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supermarket_price_history_check" CHECK ((("list_price" IS NULL) OR ("list_price" >= "price"))),
    CONSTRAINT "supermarket_price_history_price_check" CHECK (("price" > 0))
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_products" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "store" "text" NOT NULL,
    "source_product_key" "text" NOT NULL,
    "last_query" "text" NOT NULL,
    "name" "text" NOT NULL,
    "brand" "text",
    "sku" "text",
    "ean" "text",
    "product_url" "text",
    "image_url" "text",
    "price" integer NOT NULL,
    "list_price" integer,
    "currency" "text" DEFAULT 'CLP'::"text" NOT NULL,
    "in_stock" boolean DEFAULT true NOT NULL,
    "first_seen_at" timestamp with time zone NOT NULL,
    "last_seen_at" timestamp with time zone NOT NULL,
    "last_run_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "channel_type" "text" DEFAULT 'retail'::"text" NOT NULL,
    "pack_units" integer DEFAULT 1 NOT NULL,
    "minimum_packs" integer DEFAULT 1 NOT NULL,
    "offer_id" "text",
    "sales_unit" "text",
    CONSTRAINT "supermarket_products_channel_type_check" CHECK (("channel_type" = ANY (ARRAY['retail'::"text", 'wholesale'::"text"]))),
    CONSTRAINT "supermarket_products_check" CHECK ((("list_price" IS NULL) OR ("list_price" >= "price"))),
    CONSTRAINT "supermarket_products_currency_check" CHECK (("currency" = 'CLP'::"text")),
    CONSTRAINT "supermarket_products_minimum_packs_check" CHECK ((("minimum_packs" > 0) AND ("minimum_packs" <= 1000))),
    CONSTRAINT "supermarket_products_pack_units_check" CHECK ((("pack_units" > 0) AND ("pack_units" <= 10000))),
    CONSTRAINT "supermarket_products_price_check" CHECK (("price" > 0)),
    CONSTRAINT "supermarket_products_store_check" CHECK (("store" = ANY (ARRAY['Jumbo'::"text", 'Santa Isabel'::"text", 'Lider'::"text", 'Unimarc'::"text", 'Tottus'::"text", 'aCuenta'::"text", 'Irurzun'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."supermarket_scrape_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "requested_terms" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "source_status" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "product_count" integer DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'completed'::"text" NOT NULL,
    "fetched_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supermarket_scrape_runs_product_count_check" CHECK (("product_count" >= 0)),
    CONSTRAINT "supermarket_scrape_runs_status_check" CHECK (("status" = ANY (ARRAY['completed'::"text", 'partial'::"text", 'failed'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."unit_charges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "unit_id" "uuid" NOT NULL,
    "month" "text" NOT NULL,
    "kind" "text" DEFAULT 'other'::"text" NOT NULL,
    "label" "text" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "due_date" "date",
    "notes" "text",
    "source_expense_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "unit_charges_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "unit_charges_kind_check" CHECK (("kind" = ANY (ARRAY['fine'::"text", 'interest'::"text", 'extraordinary'::"text", 'service'::"text", 'other'::"text"]))),
    CONSTRAINT "unit_charges_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'cancelled'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."unit_payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "community_id" "uuid" NOT NULL,
    "unit_id" "uuid" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "paid_at" "date" DEFAULT CURRENT_DATE NOT NULL,
    "method" "text" DEFAULT 'transfer'::"text" NOT NULL,
    "reference" "text",
    "notes" "text",
    "expense_id" "uuid",
    "charge_id" "uuid",
    "recorded_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "unit_payments_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "unit_payments_method_check" CHECK (("method" = ANY (ARRAY['transfer'::"text", 'cash'::"text", 'check'::"text", 'card'::"text", 'online'::"text", 'other'::"text"])))
);

CREATE TABLE IF NOT EXISTS "public"."visitors" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "visitor_name" "text" NOT NULL,
    "unit_id" "text" NOT NULL,
    "entry_time" timestamp with time zone DEFAULT "now"() NOT NULL,
    "exit_time" timestamp with time zone,
    "purpose" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "community_id" "uuid" DEFAULT '00000000-0000-0000-0000-000000000000'::"uuid"
);

-- ============================================================
-- Claves primarias, foraneas y validaciones
-- ============================================================

ALTER TABLE "public"."agent_action_approvals" OWNER TO "postgres";

ALTER TABLE "public"."agent_activity_log" OWNER TO "postgres";

ALTER TABLE "public"."agent_memories" OWNER TO "postgres";

ALTER TABLE "public"."agent_policies" OWNER TO "postgres";

ALTER TABLE "public"."agent_runs" OWNER TO "postgres";

ALTER TABLE "public"."agent_task_steps" OWNER TO "postgres";

ALTER TABLE "public"."agent_tasks" OWNER TO "postgres";

ALTER TABLE "public"."agent_tool_calls" OWNER TO "postgres";

ALTER TABLE "public"."agent_trigger_events" OWNER TO "postgres";

ALTER TABLE "public"."agent_trigger_rules" OWNER TO "postgres";

ALTER TABLE "public"."ai_budgets" OWNER TO "postgres";

ALTER TABLE "public"."ai_usage_events" OWNER TO "postgres";

ALTER TABLE "public"."annual_budgets" OWNER TO "postgres";

ALTER TABLE "public"."api_rate_limits" OWNER TO "postgres";

ALTER TABLE "public"."bank_transactions" OWNER TO "postgres";

ALTER TABLE "public"."billing_runs" OWNER TO "postgres";

ALTER TABLE "public"."building_assets" OWNER TO "postgres";

ALTER TABLE "public"."chat_messages" OWNER TO "postgres";

ALTER TABLE "public"."coco_sessions" OWNER TO "postgres";

ALTER TABLE "public"."coco_user_memory" OWNER TO "postgres";

ALTER TABLE "public"."community_expenses" OWNER TO "postgres";

ALTER TABLE "public"."instagram_connections" OWNER TO "postgres";

ALTER TABLE "public"."maintenance_logs" OWNER TO "postgres";

ALTER TABLE "public"."maintenance_tasks" OWNER TO "postgres";

ALTER TABLE "public"."marketing_reel_campaigns" OWNER TO "postgres";

ALTER TABLE "public"."marketing_reels" OWNER TO "postgres";

ALTER TABLE "public"."marketplace_chats" OWNER TO "postgres";

ALTER TABLE "public"."marketplace_messages" OWNER TO "postgres";

ALTER TABLE "public"."onboarding_import_batches" OWNER TO "postgres";

ALTER TABLE "public"."onboarding_import_documents" OWNER TO "postgres";

ALTER TABLE "public"."onboarding_import_rows" OWNER TO "postgres";

ALTER TABLE "public"."operation_events" OWNER TO "postgres";

ALTER TABLE "public"."parking_access_events" OWNER TO "postgres";

ALTER TABLE "public"."parking_bookings" OWNER TO "postgres";

ALTER TABLE "public"."parking_community_access" OWNER TO "postgres";

ALTER TABLE "public"."parking_drivers" OWNER TO "postgres";

ALTER TABLE "public"."parking_spot_availability" OWNER TO "postgres";

ALTER TABLE "public"."parking_spots" OWNER TO "postgres";

ALTER TABLE "public"."platform_operation_events" OWNER TO "postgres";

ALTER TABLE "public"."reserve_fund_movements" OWNER TO "postgres";

ALTER TABLE "public"."solidarity_applications" OWNER TO "postgres";

ALTER TABLE "public"."solidarity_contributions" OWNER TO "postgres";

ALTER TABLE "public"."solidarity_funds" OWNER TO "postgres";

ALTER TABLE "public"."solidarity_ledger" OWNER TO "postgres";

ALTER TABLE "public"."solidarity_tasks" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_cart_plans" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_group_order_items" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_group_order_members" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_group_orders" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_price_history" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_price_history" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."supermarket_price_history_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE "public"."supermarket_products" OWNER TO "postgres";

ALTER TABLE "public"."supermarket_scrape_runs" OWNER TO "postgres";

ALTER TABLE "public"."unit_charges" OWNER TO "postgres";

ALTER TABLE "public"."unit_payments" OWNER TO "postgres";

ALTER TABLE "public"."visitors" OWNER TO "postgres";

ALTER TABLE ONLY "public"."agent_action_approvals"
    ADD CONSTRAINT "agent_action_approvals_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_activity_log"
    ADD CONSTRAINT "agent_activity_log_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_memories"
    ADD CONSTRAINT "agent_memories_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_policies"
    ADD CONSTRAINT "agent_policies_community_id_agent_key_key" UNIQUE ("community_id", "agent_key");

ALTER TABLE ONLY "public"."agent_policies"
    ADD CONSTRAINT "agent_policies_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_runs"
    ADD CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_task_steps"
    ADD CONSTRAINT "agent_task_steps_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_task_steps"
    ADD CONSTRAINT "agent_task_steps_task_id_position_key" UNIQUE ("task_id", "position");

ALTER TABLE ONLY "public"."agent_task_steps"
    ADD CONSTRAINT "agent_task_steps_task_id_step_key_key" UNIQUE ("task_id", "step_key");

ALTER TABLE ONLY "public"."agent_tasks"
    ADD CONSTRAINT "agent_tasks_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_dedupe_key_key" UNIQUE ("dedupe_key");

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."agent_trigger_rules"
    ADD CONSTRAINT "agent_trigger_rules_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."ai_budgets"
    ADD CONSTRAINT "ai_budgets_pkey" PRIMARY KEY ("community_id");

ALTER TABLE ONLY "public"."ai_usage_events"
    ADD CONSTRAINT "ai_usage_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."annual_budgets"
    ADD CONSTRAINT "annual_budgets_community_id_year_category_key" UNIQUE ("community_id", "year", "category");

ALTER TABLE ONLY "public"."annual_budgets"
    ADD CONSTRAINT "annual_budgets_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."api_rate_limits"
    ADD CONSTRAINT "api_rate_limits_pkey" PRIMARY KEY ("scope", "subject_hash");

ALTER TABLE ONLY "public"."bank_transactions"
    ADD CONSTRAINT "bank_transactions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."billing_runs"
    ADD CONSTRAINT "billing_runs_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."building_assets"
    ADD CONSTRAINT "building_assets_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."coco_sessions"
    ADD CONSTRAINT "coco_sessions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."coco_sessions"
    ADD CONSTRAINT "coco_sessions_user_key_key" UNIQUE ("user_key");

ALTER TABLE ONLY "public"."coco_user_memory"
    ADD CONSTRAINT "coco_user_memory_pkey" PRIMARY KEY ("user_id");

ALTER TABLE ONLY "public"."community_expenses"
    ADD CONSTRAINT "community_expenses_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."instagram_connections"
    ADD CONSTRAINT "instagram_connections_community_id_key" UNIQUE ("community_id");

ALTER TABLE ONLY "public"."instagram_connections"
    ADD CONSTRAINT "instagram_connections_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."maintenance_logs"
    ADD CONSTRAINT "maintenance_logs_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."maintenance_tasks"
    ADD CONSTRAINT "maintenance_tasks_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."marketing_reel_campaigns"
    ADD CONSTRAINT "marketing_reel_campaigns_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."marketing_reels"
    ADD CONSTRAINT "marketing_reels_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."marketplace_chats"
    ADD CONSTRAINT "marketplace_chats_item_id_buyer_id_key" UNIQUE ("item_id", "buyer_id");

ALTER TABLE ONLY "public"."marketplace_chats"
    ADD CONSTRAINT "marketplace_chats_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."marketplace_messages"
    ADD CONSTRAINT "marketplace_messages_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."onboarding_import_batches"
    ADD CONSTRAINT "onboarding_import_batches_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."onboarding_import_documents"
    ADD CONSTRAINT "onboarding_import_documents_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."onboarding_import_rows"
    ADD CONSTRAINT "onboarding_import_rows_batch_id_dedupe_key_key" UNIQUE ("batch_id", "dedupe_key");

ALTER TABLE ONLY "public"."onboarding_import_rows"
    ADD CONSTRAINT "onboarding_import_rows_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."operation_events"
    ADD CONSTRAINT "operation_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_access_events"
    ADD CONSTRAINT "parking_access_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_spot_availability"
    ADD CONSTRAINT "parking_availability_unique" UNIQUE ("spot_id", "weekday", "start_time", "end_time");

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_access_code_unique" UNIQUE ("community_id", "access_code");

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_no_overlap" EXCLUDE USING "gist" ("spot_id" WITH =, "tstzrange"("starts_at", "ends_at", '[)'::"text") WITH &&) WHERE (("status" = ANY (ARRAY['confirmed'::"text", 'active'::"text"])));

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_community_access"
    ADD CONSTRAINT "parking_community_access_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_community_access"
    ADD CONSTRAINT "parking_community_access_unique" UNIQUE ("driver_id", "community_id");

ALTER TABLE ONLY "public"."parking_drivers"
    ADD CONSTRAINT "parking_drivers_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_drivers"
    ADD CONSTRAINT "parking_drivers_profile_id_key" UNIQUE ("profile_id");

ALTER TABLE ONLY "public"."parking_drivers"
    ADD CONSTRAINT "parking_drivers_user_id_key" UNIQUE ("user_id");

ALTER TABLE ONLY "public"."parking_spot_availability"
    ADD CONSTRAINT "parking_spot_availability_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."parking_spots"
    ADD CONSTRAINT "parking_spots_label_unique_per_community" UNIQUE ("community_id", "label");

ALTER TABLE ONLY "public"."parking_spots"
    ADD CONSTRAINT "parking_spots_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."platform_operation_events"
    ADD CONSTRAINT "platform_operation_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."reserve_fund_movements"
    ADD CONSTRAINT "reserve_fund_movements_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."solidarity_applications"
    ADD CONSTRAINT "solidarity_applications_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."solidarity_contributions"
    ADD CONSTRAINT "solidarity_contributions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."solidarity_funds"
    ADD CONSTRAINT "solidarity_funds_community_id_key" UNIQUE ("community_id");

ALTER TABLE ONLY "public"."solidarity_funds"
    ADD CONSTRAINT "solidarity_funds_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."solidarity_ledger"
    ADD CONSTRAINT "solidarity_ledger_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."solidarity_tasks"
    ADD CONSTRAINT "solidarity_tasks_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_cart_plans"
    ADD CONSTRAINT "supermarket_cart_plans_code_key" UNIQUE ("code");

ALTER TABLE ONLY "public"."supermarket_cart_plans"
    ADD CONSTRAINT "supermarket_cart_plans_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_group_order_items"
    ADD CONSTRAINT "supermarket_group_order_items_order_id_user_id_requested_te_key" UNIQUE ("order_id", "user_id", "requested_term");

ALTER TABLE ONLY "public"."supermarket_group_order_items"
    ADD CONSTRAINT "supermarket_group_order_items_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_group_order_members"
    ADD CONSTRAINT "supermarket_group_order_members_pkey" PRIMARY KEY ("order_id", "user_id");

ALTER TABLE ONLY "public"."supermarket_group_orders"
    ADD CONSTRAINT "supermarket_group_orders_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_price_history"
    ADD CONSTRAINT "supermarket_price_history_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_price_history"
    ADD CONSTRAINT "supermarket_price_history_run_id_product_id_query_key" UNIQUE ("run_id", "product_id", "query");

ALTER TABLE ONLY "public"."supermarket_products"
    ADD CONSTRAINT "supermarket_products_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."supermarket_products"
    ADD CONSTRAINT "supermarket_products_store_source_product_key_key" UNIQUE ("store", "source_product_key");

ALTER TABLE ONLY "public"."supermarket_scrape_runs"
    ADD CONSTRAINT "supermarket_scrape_runs_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."unit_charges"
    ADD CONSTRAINT "unit_charges_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."visitors"
    ADD CONSTRAINT "visitors_pkey" PRIMARY KEY ("id");

CREATE OR REPLACE TRIGGER "touch_ai_budget_updated_at_trigger" BEFORE UPDATE ON "public"."ai_budgets" FOR EACH ROW EXECUTE FUNCTION "public"."touch_ai_budget_updated_at"();

CREATE OR REPLACE TRIGGER "trg_parking_bookings_touch" BEFORE UPDATE ON "public"."parking_bookings" FOR EACH ROW EXECUTE FUNCTION "public"."touch_parking_updated_at"();

CREATE OR REPLACE TRIGGER "trg_parking_drivers_normalize" BEFORE INSERT OR UPDATE ON "public"."parking_drivers" FOR EACH ROW EXECUTE FUNCTION "public"."normalize_parking_driver"();

CREATE OR REPLACE TRIGGER "trg_parking_drivers_touch" BEFORE UPDATE ON "public"."parking_drivers" FOR EACH ROW EXECUTE FUNCTION "public"."touch_parking_updated_at"();

CREATE OR REPLACE TRIGGER "trg_parking_spots_rules" BEFORE INSERT OR UPDATE ON "public"."parking_spots" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_parking_spot_rules"();

CREATE OR REPLACE TRIGGER "trg_parking_spots_touch" BEFORE UPDATE ON "public"."parking_spots" FOR EACH ROW EXECUTE FUNCTION "public"."touch_parking_updated_at"();

ALTER TABLE ONLY "public"."agent_action_approvals"
    ADD CONSTRAINT "agent_action_approvals_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_action_approvals"
    ADD CONSTRAINT "agent_action_approvals_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_action_approvals"
    ADD CONSTRAINT "agent_action_approvals_tool_call_id_fkey" FOREIGN KEY ("tool_call_id") REFERENCES "public"."agent_tool_calls"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_action_approvals"
    ADD CONSTRAINT "agent_action_approvals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_activity_log"
    ADD CONSTRAINT "agent_activity_log_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_activity_log"
    ADD CONSTRAINT "agent_activity_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_policies"
    ADD CONSTRAINT "agent_policies_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_policies"
    ADD CONSTRAINT "agent_policies_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_runs"
    ADD CONSTRAINT "agent_runs_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_runs"
    ADD CONSTRAINT "agent_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_task_steps"
    ADD CONSTRAINT "agent_task_steps_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_tasks"
    ADD CONSTRAINT "agent_tasks_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_tasks"
    ADD CONSTRAINT "agent_tasks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "public"."agent_trigger_rules"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_trigger_events"
    ADD CONSTRAINT "agent_trigger_events_tool_call_id_fkey" FOREIGN KEY ("tool_call_id") REFERENCES "public"."agent_tool_calls"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."agent_trigger_rules"
    ADD CONSTRAINT "agent_trigger_rules_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."agent_trigger_rules"
    ADD CONSTRAINT "agent_trigger_rules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."ai_budgets"
    ADD CONSTRAINT "ai_budgets_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."ai_usage_events"
    ADD CONSTRAINT "ai_usage_events_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."ai_usage_events"
    ADD CONSTRAINT "ai_usage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."annual_budgets"
    ADD CONSTRAINT "annual_budgets_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."annual_budgets"
    ADD CONSTRAINT "annual_budgets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."bank_transactions"
    ADD CONSTRAINT "bank_transactions_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."bank_transactions"
    ADD CONSTRAINT "bank_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."bank_transactions"
    ADD CONSTRAINT "bank_transactions_matched_payment_id_fkey" FOREIGN KEY ("matched_payment_id") REFERENCES "public"."unit_payments"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."billing_runs"
    ADD CONSTRAINT "billing_runs_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."billing_runs"
    ADD CONSTRAINT "billing_runs_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."building_assets"
    ADD CONSTRAINT "building_assets_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_receiver_id_fkey" FOREIGN KEY ("receiver_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."coco_user_memory"
    ADD CONSTRAINT "coco_user_memory_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."coco_user_memory"
    ADD CONSTRAINT "coco_user_memory_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."community_expenses"
    ADD CONSTRAINT "community_expenses_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."community_expenses"
    ADD CONSTRAINT "community_expenses_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."maintenance_logs"
    ADD CONSTRAINT "maintenance_logs_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."building_assets"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."maintenance_logs"
    ADD CONSTRAINT "maintenance_logs_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."maintenance_logs"
    ADD CONSTRAINT "maintenance_logs_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "public"."maintenance_tasks"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."maintenance_tasks"
    ADD CONSTRAINT "maintenance_tasks_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."building_assets"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."maintenance_tasks"
    ADD CONSTRAINT "maintenance_tasks_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."marketing_reels"
    ADD CONSTRAINT "marketing_reels_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "public"."marketing_reel_campaigns"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."marketplace_chats"
    ADD CONSTRAINT "marketplace_chats_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."marketplace_chats"
    ADD CONSTRAINT "marketplace_chats_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."marketplace_items"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."marketplace_chats"
    ADD CONSTRAINT "marketplace_chats_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."marketplace_messages"
    ADD CONSTRAINT "marketplace_messages_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "public"."marketplace_chats"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."marketplace_messages"
    ADD CONSTRAINT "marketplace_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."onboarding_import_batches"
    ADD CONSTRAINT "onboarding_import_batches_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."onboarding_import_documents"
    ADD CONSTRAINT "onboarding_import_documents_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."onboarding_import_batches"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."onboarding_import_documents"
    ADD CONSTRAINT "onboarding_import_documents_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."onboarding_import_rows"
    ADD CONSTRAINT "onboarding_import_rows_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."onboarding_import_batches"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."onboarding_import_rows"
    ADD CONSTRAINT "onboarding_import_rows_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."onboarding_import_rows"
    ADD CONSTRAINT "onboarding_import_rows_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."onboarding_import_documents"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."operation_events"
    ADD CONSTRAINT "operation_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."operation_events"
    ADD CONSTRAINT "operation_events_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_access_events"
    ADD CONSTRAINT "parking_access_events_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."parking_bookings"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_access_events"
    ADD CONSTRAINT "parking_access_events_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_access_events"
    ADD CONSTRAINT "parking_access_events_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "public"."parking_drivers"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_bookings"
    ADD CONSTRAINT "parking_bookings_spot_id_fkey" FOREIGN KEY ("spot_id") REFERENCES "public"."parking_spots"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_community_access"
    ADD CONSTRAINT "parking_community_access_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_community_access"
    ADD CONSTRAINT "parking_community_access_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "public"."parking_drivers"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_community_access"
    ADD CONSTRAINT "parking_community_access_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."parking_drivers"
    ADD CONSTRAINT "parking_drivers_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."parking_drivers"
    ADD CONSTRAINT "parking_drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_spot_availability"
    ADD CONSTRAINT "parking_spot_availability_spot_id_fkey" FOREIGN KEY ("spot_id") REFERENCES "public"."parking_spots"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_spots"
    ADD CONSTRAINT "parking_spots_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."parking_spots"
    ADD CONSTRAINT "parking_spots_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."parking_spots"
    ADD CONSTRAINT "parking_spots_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."reserve_fund_movements"
    ADD CONSTRAINT "reserve_fund_movements_billing_run_id_fkey" FOREIGN KEY ("billing_run_id") REFERENCES "public"."billing_runs"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."reserve_fund_movements"
    ADD CONSTRAINT "reserve_fund_movements_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."reserve_fund_movements"
    ADD CONSTRAINT "reserve_fund_movements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."solidarity_applications"
    ADD CONSTRAINT "solidarity_applications_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_applications"
    ADD CONSTRAINT "solidarity_applications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_contributions"
    ADD CONSTRAINT "solidarity_contributions_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_contributions"
    ADD CONSTRAINT "solidarity_contributions_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."solidarity_contributions"
    ADD CONSTRAINT "solidarity_contributions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."solidarity_funds"
    ADD CONSTRAINT "solidarity_funds_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_ledger"
    ADD CONSTRAINT "solidarity_ledger_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_tasks"
    ADD CONSTRAINT "solidarity_tasks_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."solidarity_tasks"
    ADD CONSTRAINT "solidarity_tasks_reserved_by_fkey" FOREIGN KEY ("reserved_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."solidarity_tasks"
    ADD CONSTRAINT "solidarity_tasks_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."supermarket_cart_plans"
    ADD CONSTRAINT "supermarket_cart_plans_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_cart_plans"
    ADD CONSTRAINT "supermarket_cart_plans_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_items"
    ADD CONSTRAINT "supermarket_group_order_items_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_items"
    ADD CONSTRAINT "supermarket_group_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."supermarket_group_orders"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_items"
    ADD CONSTRAINT "supermarket_group_order_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_members"
    ADD CONSTRAINT "supermarket_group_order_members_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_members"
    ADD CONSTRAINT "supermarket_group_order_members_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."supermarket_group_orders"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_order_members"
    ADD CONSTRAINT "supermarket_group_order_members_paid_marked_by_fkey" FOREIGN KEY ("paid_marked_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."supermarket_group_order_members"
    ADD CONSTRAINT "supermarket_group_order_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_orders"
    ADD CONSTRAINT "supermarket_group_orders_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_group_orders"
    ADD CONSTRAINT "supermarket_group_orders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE RESTRICT;

ALTER TABLE ONLY "public"."supermarket_price_history"
    ADD CONSTRAINT "supermarket_price_history_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."supermarket_products"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_price_history"
    ADD CONSTRAINT "supermarket_price_history_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."supermarket_scrape_runs"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."supermarket_products"
    ADD CONSTRAINT "supermarket_products_last_run_id_fkey" FOREIGN KEY ("last_run_id") REFERENCES "public"."supermarket_scrape_runs"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_charges"
    ADD CONSTRAINT "unit_charges_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."unit_charges"
    ADD CONSTRAINT "unit_charges_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_charges"
    ADD CONSTRAINT "unit_charges_source_expense_id_fkey" FOREIGN KEY ("source_expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_charges"
    ADD CONSTRAINT "unit_charges_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "public"."unit_charges"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."unit_payments"
    ADD CONSTRAINT "unit_payments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."visitors"
    ADD CONSTRAINT "visitors_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE CASCADE;

-- ============================================================
-- Indices
-- ============================================================

CREATE INDEX "coco_sessions_user_key_idx" ON "public"."coco_sessions" USING "btree" ("user_key");

CREATE INDEX "idx_agent_activity_log_community_created" ON "public"."agent_activity_log" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_agent_policies_community" ON "public"."agent_policies" USING "btree" ("community_id", "agent_key");

CREATE INDEX "idx_agent_runs_community_created" ON "public"."agent_runs" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_agent_runs_user_created" ON "public"."agent_runs" USING "btree" ("user_id", "created_at" DESC);

CREATE INDEX "idx_agent_task_steps_task_position" ON "public"."agent_task_steps" USING "btree" ("task_id", "position");

CREATE INDEX "idx_agent_tasks_community_status_updated" ON "public"."agent_tasks" USING "btree" ("community_id", "status", "updated_at" DESC);

CREATE INDEX "idx_agent_tasks_next_run" ON "public"."agent_tasks" USING "btree" ("next_run_at") WHERE ("status" = ANY (ARRAY['planned'::"text", 'failed'::"text"]));

CREATE INDEX "idx_agent_tool_calls_run" ON "public"."agent_tool_calls" USING "btree" ("run_id");

CREATE INDEX "idx_agent_trigger_events_community_created" ON "public"."agent_trigger_events" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_agent_trigger_rules_due" ON "public"."agent_trigger_rules" USING "btree" ("enabled", "next_run_at");

CREATE UNIQUE INDEX "agent_trigger_rules_community_signal_unique" ON "public"."agent_trigger_rules" USING "btree" ("community_id", "signal_key") WHERE ("signal_key" <> 'coco_reminder'::"text");

CREATE INDEX "idx_agent_memories_coco_facts" ON "public"."agent_memories" USING "btree" ("condominio_id", "scope", "user_id");

CREATE INDEX "idx_ai_usage_events_community_created" ON "public"."ai_usage_events" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_ai_usage_events_module_created" ON "public"."ai_usage_events" USING "btree" ("module", "created_at" DESC);

CREATE INDEX "idx_ai_usage_events_user_created" ON "public"."ai_usage_events" USING "btree" ("user_id", "created_at" DESC);

CREATE INDEX "idx_annual_budgets_community_year" ON "public"."annual_budgets" USING "btree" ("community_id", "year");

CREATE INDEX "idx_bank_transactions_community" ON "public"."bank_transactions" USING "btree" ("community_id", "txn_date" DESC);

CREATE UNIQUE INDEX "idx_bank_transactions_import_key" ON "public"."bank_transactions" USING "btree" ("community_id", "import_key") WHERE ("import_key" IS NOT NULL);

CREATE UNIQUE INDEX "idx_bank_transactions_payment_once" ON "public"."bank_transactions" USING "btree" ("matched_payment_id") WHERE ("matched_payment_id" IS NOT NULL);

CREATE INDEX "idx_bank_transactions_status" ON "public"."bank_transactions" USING "btree" ("community_id", "status");

CREATE UNIQUE INDEX "idx_billing_runs_active_month" ON "public"."billing_runs" USING "btree" ("community_id", "month") WHERE ("status" = 'issued'::"text");

CREATE INDEX "idx_building_assets_community" ON "public"."building_assets" USING "btree" ("community_id");

CREATE INDEX "idx_community_expenses_month" ON "public"."community_expenses" USING "btree" ("community_id", "month");

CREATE INDEX "idx_instagram_connections_community" ON "public"."instagram_connections" USING "btree" ("community_id");

CREATE INDEX "idx_maintenance_logs_community_date" ON "public"."maintenance_logs" USING "btree" ("community_id", "date" DESC);

CREATE INDEX "idx_maintenance_tasks_community_status" ON "public"."maintenance_tasks" USING "btree" ("community_id", "status");

CREATE INDEX "idx_marketing_reel_campaigns_community" ON "public"."marketing_reel_campaigns" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_marketing_reels_community_created" ON "public"."marketing_reels" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_marketing_reels_schedule" ON "public"."marketing_reels" USING "btree" ("status", "scheduled_at") WHERE ("scheduled_at" IS NOT NULL);

CREATE INDEX "idx_memories_embedding" ON "public"."agent_memories" USING "hnsw" ("embedding" "public"."vector_cosine_ops");

CREATE INDEX "idx_memories_user" ON "public"."agent_memories" USING "btree" ("condominio_id", "user_id");

CREATE INDEX "idx_operation_events_action" ON "public"."operation_events" USING "btree" ("action");

CREATE INDEX "idx_operation_events_community_created" ON "public"."operation_events" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "idx_operation_events_severity_status" ON "public"."operation_events" USING "btree" ("severity", "status", "created_at" DESC);

CREATE INDEX "idx_platform_operation_events_created" ON "public"."platform_operation_events" USING "btree" ("created_at" DESC);

CREATE INDEX "idx_reserve_fund_community" ON "public"."reserve_fund_movements" USING "btree" ("community_id", "month");

CREATE UNIQUE INDEX "idx_reserve_fund_run_once" ON "public"."reserve_fund_movements" USING "btree" ("billing_run_id") WHERE (("billing_run_id" IS NOT NULL) AND ("kind" = 'contribution'::"text"));

CREATE INDEX "idx_supermarket_cart_plans_code" ON "public"."supermarket_cart_plans" USING "btree" ("code");

CREATE INDEX "idx_supermarket_cart_plans_expiry" ON "public"."supermarket_cart_plans" USING "btree" ("expires_at");

CREATE INDEX "idx_supermarket_group_items_community" ON "public"."supermarket_group_order_items" USING "btree" ("community_id", "order_id");

CREATE INDEX "idx_supermarket_group_members_community" ON "public"."supermarket_group_order_members" USING "btree" ("community_id", "order_id");

CREATE INDEX "idx_supermarket_group_orders_community" ON "public"."supermarket_group_orders" USING "btree" ("community_id", "status", "created_at" DESC);

CREATE INDEX "idx_supermarket_history_product_observed" ON "public"."supermarket_price_history" USING "btree" ("product_id", "observed_at" DESC);

CREATE INDEX "idx_supermarket_products_freshness" ON "public"."supermarket_products" USING "btree" ("last_seen_at" DESC) WHERE "in_stock";

CREATE INDEX "idx_supermarket_products_name" ON "public"."supermarket_products" USING "gin" ("to_tsvector"('"spanish"'::"regconfig", "name"));

CREATE INDEX "idx_supermarket_products_store_price" ON "public"."supermarket_products" USING "btree" ("store", "price") WHERE "in_stock";

CREATE INDEX "idx_unit_charges_community_status" ON "public"."unit_charges" USING "btree" ("community_id", "status");

CREATE UNIQUE INDEX "idx_unit_charges_interest_once" ON "public"."unit_charges" USING "btree" ("source_expense_id", "month") WHERE (("kind" = 'interest'::"text") AND ("status" <> 'cancelled'::"text"));

CREATE INDEX "idx_unit_charges_unit" ON "public"."unit_charges" USING "btree" ("unit_id", "month");

CREATE INDEX "idx_unit_payments_community" ON "public"."unit_payments" USING "btree" ("community_id", "paid_at" DESC);

CREATE UNIQUE INDEX "idx_unit_payments_reference_once" ON "public"."unit_payments" USING "btree" ("community_id", "unit_id", "reference") WHERE (("reference" IS NOT NULL) AND ("reference" <> ''::"text"));

CREATE INDEX "idx_unit_payments_unit" ON "public"."unit_payments" USING "btree" ("unit_id", "paid_at" DESC);

CREATE INDEX "idx_visitors_entry_time" ON "public"."visitors" USING "btree" ("entry_time" DESC);

CREATE INDEX "idx_visitors_unit" ON "public"."visitors" USING "btree" ("unit_id");

CREATE INDEX "onboarding_batches_community_created_idx" ON "public"."onboarding_import_batches" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "onboarding_documents_batch_idx" ON "public"."onboarding_import_documents" USING "btree" ("batch_id", "created_at");

CREATE INDEX "onboarding_documents_search_idx" ON "public"."onboarding_import_documents" USING "gin" ("search_vector");

CREATE INDEX "onboarding_rows_batch_status_idx" ON "public"."onboarding_import_rows" USING "btree" ("batch_id", "status");

CREATE INDEX "parking_access_events_booking_idx" ON "public"."parking_access_events" USING "btree" ("booking_id", "created_at" DESC);

CREATE INDEX "parking_access_events_community_idx" ON "public"."parking_access_events" USING "btree" ("community_id", "created_at" DESC);

CREATE INDEX "parking_bookings_community_window_idx" ON "public"."parking_bookings" USING "btree" ("community_id", "starts_at", "ends_at");

CREATE INDEX "parking_bookings_driver_idx" ON "public"."parking_bookings" USING "btree" ("driver_id", "starts_at" DESC);

CREATE INDEX "parking_bookings_owner_idx" ON "public"."parking_bookings" USING "btree" ("owner_id", "starts_at" DESC);

CREATE INDEX "parking_community_access_pending_idx" ON "public"."parking_community_access" USING "btree" ("community_id", "status");

CREATE INDEX "parking_drivers_plate_idx" ON "public"."parking_drivers" USING "btree" ("plate");

CREATE INDEX "parking_spot_availability_spot_idx" ON "public"."parking_spot_availability" USING "btree" ("spot_id", "weekday");

CREATE INDEX "parking_spots_community_published_idx" ON "public"."parking_spots" USING "btree" ("community_id", "status") WHERE ("status" = 'published'::"text");

CREATE INDEX "parking_spots_floor_level_idx" ON "public"."parking_spots" USING "btree" ("community_id", "floor_level");

CREATE INDEX "parking_spots_owner_idx" ON "public"."parking_spots" USING "btree" ("owner_id");

CREATE UNIQUE INDEX "solidarity_round_up_expense_unique" ON "public"."solidarity_contributions" USING "btree" ("expense_id") WHERE (("type" = 'round_up'::"text") AND ("expense_id" IS NOT NULL));

CREATE INDEX "supermarket_group_order_members_pending_idx" ON "public"."supermarket_group_order_members" USING "btree" ("order_id") WHERE ("paid_at" IS NULL);

CREATE INDEX "supermarket_products_missing_offer_id_idx" ON "public"."supermarket_products" USING "btree" ("store", "sku") WHERE ("offer_id" IS NULL);

CREATE INDEX "supermarket_products_reconciliation_counts_idx" ON "public"."supermarket_products" USING "btree" ("store", "last_seen_at") INCLUDE ("in_stock");

CREATE INDEX "supermarket_products_stock_freshness_idx" ON "public"."supermarket_products" USING "btree" ("store", "last_seen_at") WHERE ("in_stock" = true);

CREATE UNIQUE INDEX "uq_operation_events_coco_tool_request" ON "public"."operation_events" USING "btree" ("community_id", "action", "request_id") WHERE (("request_id" IS NOT NULL) AND ("action" ~~ 'coco.tool.%'::"text"));

CREATE UNIQUE INDEX "uq_supermarket_group_orders_create_request" ON "public"."supermarket_group_orders" USING "btree" ("created_by", "client_request_id") WHERE ("client_request_id" IS NOT NULL);

-- ============================================================
-- Row Level Security y politicas
-- ============================================================

CREATE POLICY "Admins can manage marketing campaigns" ON "public"."marketing_reel_campaigns" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reel_campaigns"."community_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reel_campaigns"."community_id")))));

CREATE POLICY "Admins can manage marketing reels" ON "public"."marketing_reels" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reels"."community_id"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reels"."community_id")))));

CREATE POLICY "Admins can read marketing campaigns" ON "public"."marketing_reel_campaigns" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reel_campaigns"."community_id")))));

CREATE POLICY "Admins can read marketing reels" ON "public"."marketing_reels" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "marketing_reels"."community_id")))));

CREATE POLICY "Admins can read own community operation events" ON public.operation_events
    FOR SELECT USING (
        community_id = public.get_my_community_id()
        AND public.get_my_role() = 'admin'
        AND (action NOT LIKE 'coco.%' OR actor_role IS NULL OR actor_role IN ('admin', 'concierge', 'superadmin'))
    );

CREATE POLICY "Admins can read own instagram connection" ON "public"."instagram_connections" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "instagram_connections"."community_id")))));

CREATE POLICY "Authenticated users can insert own community operation events" ON "public"."operation_events" FOR INSERT WITH CHECK (("community_id" = "public"."get_my_community_id"()));

CREATE POLICY "Backend has full access to agent_memories" ON "public"."agent_memories" TO "service_role" USING (true) WITH CHECK (true);

CREATE POLICY "Users create chats" ON "public"."marketplace_chats" FOR INSERT WITH CHECK (("auth"."uid"() = "buyer_id"));

CREATE POLICY "Users insert messages" ON "public"."marketplace_messages" FOR INSERT WITH CHECK ((("auth"."uid"() = "sender_id") AND (EXISTS ( SELECT 1
   FROM "public"."marketplace_chats" "c"
  WHERE (("c"."id" = "marketplace_messages"."chat_id") AND (("c"."buyer_id" = "auth"."uid"()) OR ("c"."seller_id" = "auth"."uid"())))))));

CREATE POLICY "Users update own chats" ON "public"."marketplace_chats" FOR UPDATE USING ((("auth"."uid"() = "buyer_id") OR ("auth"."uid"() = "seller_id")));

CREATE POLICY "Users update own messages (read receipt)" ON "public"."marketplace_messages" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."marketplace_chats" "c"
  WHERE (("c"."id" = "marketplace_messages"."chat_id") AND (("c"."buyer_id" = "auth"."uid"()) OR ("c"."seller_id" = "auth"."uid"()))))));

CREATE POLICY "Users view chat messages" ON "public"."marketplace_messages" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."marketplace_chats" "c"
  WHERE (("c"."id" = "marketplace_messages"."chat_id") AND (("c"."buyer_id" = "auth"."uid"()) OR ("c"."seller_id" = "auth"."uid"()))))));

CREATE POLICY "Users view own chats" ON "public"."marketplace_chats" FOR SELECT USING ((("auth"."uid"() = "buyer_id") OR ("auth"."uid"() = "seller_id")));

ALTER TABLE "public"."agent_action_approvals" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_action_approvals_tenant_select" ON "public"."agent_action_approvals" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR (("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))));

ALTER TABLE "public"."agent_activity_log" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_activity_log_tenant_select" ON "public"."agent_activity_log" FOR SELECT USING (("community_id" = ( SELECT "profiles"."community_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));

ALTER TABLE "public"."agent_memories" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_memories_select_community" ON "public"."agent_memories" FOR SELECT TO "authenticated" USING ((("condominio_id" = "public"."current_profile_community_id"()) AND ((("scope" = 'user'::"text") AND ("user_id" = "auth"."uid"())) OR ("scope" = 'community'::"text"))));

CREATE POLICY "agent_memories_write_own" ON "public"."agent_memories" TO "authenticated" USING ((("scope" = 'user'::"text") AND ("user_id" = "auth"."uid"()) AND ("condominio_id" = "public"."current_profile_community_id"()))) WITH CHECK ((("scope" = 'user'::"text") AND ("user_id" = "auth"."uid"()) AND ("condominio_id" = "public"."current_profile_community_id"()) AND ("category" = ANY (ARRAY['preferencia'::"text", 'general'::"text"]))));

CREATE POLICY "agent_memories_admin_community_write" ON "public"."agent_memories" TO "authenticated" USING ((("scope" = 'community'::"text") AND ("condominio_id" = "public"."current_profile_community_id"()) AND ("public"."current_profile_role"() = 'admin'::"text"))) WITH CHECK ((("scope" = 'community'::"text") AND ("user_id" = "auth"."uid"()) AND ("condominio_id" = "public"."current_profile_community_id"()) AND ("public"."current_profile_role"() = 'admin'::"text")));

ALTER TABLE "public"."agent_policies" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_policies_admin_write" ON "public"."agent_policies" USING ((("community_id" = ( SELECT "profiles"."community_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text")))))) WITH CHECK ((("community_id" = ( SELECT "profiles"."community_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text"))))));

CREATE POLICY "agent_policies_tenant_select" ON "public"."agent_policies" FOR SELECT USING (("community_id" = ( SELECT "profiles"."community_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))));

ALTER TABLE "public"."agent_runs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_runs_tenant_select" ON "public"."agent_runs" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR (("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))));

ALTER TABLE "public"."agent_task_steps" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_task_steps_admin_write" ON "public"."agent_task_steps" USING ((EXISTS ( SELECT 1
   FROM "public"."agent_tasks" "task"
  WHERE (("task"."id" = "agent_task_steps"."task_id") AND ("task"."community_id" = ( SELECT "profiles"."community_id"
           FROM "public"."profiles"
          WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
           FROM "public"."profiles"
          WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text")))))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."agent_tasks" "task"
  WHERE (("task"."id" = "agent_task_steps"."task_id") AND ("task"."community_id" = ( SELECT "profiles"."community_id"
           FROM "public"."profiles"
          WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
           FROM "public"."profiles"
          WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text"))))))));

CREATE POLICY "agent_task_steps_tenant_select" ON "public"."agent_task_steps" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."agent_tasks" "task"
  WHERE (("task"."id" = "agent_task_steps"."task_id") AND ("task"."community_id" = ( SELECT "profiles"."community_id"
           FROM "public"."profiles"
          WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
           FROM "public"."profiles"
          WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text"))))))));

ALTER TABLE "public"."agent_tasks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_tasks_admin_write" ON public.agent_tasks
    USING (
        community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
        AND (created_by IS NULL OR public.is_staff_profile(created_by))
    )
    WITH CHECK (
        community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "agent_tasks_tenant_select" ON public.agent_tasks
    FOR SELECT USING (
        community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
        AND (created_by IS NULL OR public.is_staff_profile(created_by))
    );

ALTER TABLE "public"."agent_tool_calls" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_tool_calls_tenant_select" ON "public"."agent_tool_calls" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR (("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))));

ALTER TABLE "public"."agent_trigger_events" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_trigger_events_admin" ON "public"."agent_trigger_events" FOR SELECT USING ((("community_id" = ( SELECT "profiles"."community_id"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"()))) AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text"))))));

ALTER TABLE "public"."agent_trigger_rules" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agent_trigger_rules_admin" ON public.agent_trigger_rules
    USING (
        community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
        AND (signal_key <> 'coco_reminder' OR created_by IS NULL OR public.is_staff_profile(created_by))
    )
    WITH CHECK (
        community_id = (SELECT community_id FROM public.profiles WHERE id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
    );

ALTER TABLE "public"."ai_budgets" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ai_budgets_admin_read" ON "public"."ai_budgets" FOR SELECT USING ((("community_id" = "public"."current_profile_community_id"()) AND ("public"."current_profile_role"() = 'admin'::"text")));

CREATE POLICY "ai_usage_admin_read" ON public.ai_usage_events
    FOR SELECT USING (
        community_id = public.current_profile_community_id()
        AND public.current_profile_role() = 'admin'
        AND (user_id IS NULL OR public.is_staff_profile(user_id))
    );

ALTER TABLE "public"."ai_usage_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."annual_budgets" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "annual_budgets_read" ON "public"."annual_budgets" FOR SELECT TO "authenticated" USING (("community_id" = "public"."get_my_community_id"()));

CREATE POLICY "annual_budgets_service_role" ON "public"."annual_budgets" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."api_rate_limits" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "applications_admin_all" ON "public"."solidarity_applications" USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text")));

CREATE POLICY "applications_insert_own" ON "public"."solidarity_applications" FOR INSERT WITH CHECK ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND ("user_id" = "auth"."uid"())));

CREATE POLICY "applications_select_own_or_admin" ON "public"."solidarity_applications" FOR SELECT USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (("user_id" = "auth"."uid"()) OR (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text"))));

ALTER TABLE "public"."bank_transactions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "bank_transactions_admin_read" ON "public"."bank_transactions" FOR SELECT TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = 'admin'::"text")));

CREATE POLICY "bank_transactions_service_role" ON "public"."bank_transactions" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."billing_runs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "billing_runs_admin_read" ON "public"."billing_runs" FOR SELECT TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = 'admin'::"text")));

CREATE POLICY "billing_runs_service_role" ON "public"."billing_runs" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."building_assets" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "building_assets_admin_write" ON "public"."building_assets" TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))) WITH CHECK ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"]))));

CREATE POLICY "building_assets_read_authenticated" ON "public"."building_assets" FOR SELECT TO "authenticated" USING (("community_id" = "public"."get_my_community_id"()));

CREATE POLICY "chat_global_select" ON "public"."chat_messages" FOR SELECT USING (((("receiver_id" IS NULL) AND ("sender_id" IN ( SELECT "profiles"."id"
   FROM "public"."profiles"
  WHERE ("profiles"."community_id" = "public"."get_my_community_id"())))) OR ("sender_id" = "auth"."uid"()) OR ("receiver_id" = "auth"."uid"())));

CREATE POLICY "chat_insert" ON "public"."chat_messages" FOR INSERT WITH CHECK (("auth"."uid"() = "sender_id"));

ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."coco_sessions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.coco_outbound_media ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."coco_user_memory" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "coco_user_memory_own_read" ON "public"."coco_user_memory" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));

CREATE POLICY "coco_user_memory_service_role" ON "public"."coco_user_memory" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."community_expenses" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "community_expenses_admin_read" ON "public"."community_expenses" FOR SELECT TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = 'admin'::"text")));

CREATE POLICY "community_expenses_service_role" ON "public"."community_expenses" TO "service_role" USING (true) WITH CHECK (true);

CREATE POLICY "contributions_insert_own" ON "public"."solidarity_contributions" FOR INSERT WITH CHECK ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND ("user_id" = "auth"."uid"())));

CREATE POLICY "contributions_select_own" ON "public"."solidarity_contributions" FOR SELECT USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (("user_id" = "auth"."uid"()) OR (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text"))));

CREATE POLICY "funds_admin_all" ON "public"."solidarity_funds" USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text")));

CREATE POLICY "funds_select_community" ON "public"."solidarity_funds" FOR SELECT USING (("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)));

ALTER TABLE "public"."instagram_connections" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ledger_admin_all" ON "public"."solidarity_ledger" USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text")));

CREATE POLICY "ledger_select_community" ON "public"."solidarity_ledger" FOR SELECT USING (("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)));

ALTER TABLE "public"."maintenance_logs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "maintenance_logs_admin_write" ON "public"."maintenance_logs" TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))) WITH CHECK ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"]))));

CREATE POLICY "maintenance_logs_read_authenticated" ON "public"."maintenance_logs" FOR SELECT TO "authenticated" USING (("community_id" = "public"."get_my_community_id"()));

ALTER TABLE "public"."maintenance_tasks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "maintenance_tasks_admin_write" ON "public"."maintenance_tasks" TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])))) WITH CHECK ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"]))));

CREATE POLICY "maintenance_tasks_read_authenticated" ON "public"."maintenance_tasks" FOR SELECT TO "authenticated" USING (("community_id" = "public"."get_my_community_id"()));

ALTER TABLE "public"."marketing_reel_campaigns" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."marketing_reels" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."marketplace_chats" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."marketplace_messages" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "onboarding_batches_admin_select" ON "public"."onboarding_import_batches" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "onboarding_import_batches"."community_id")))));

CREATE POLICY "onboarding_documents_admin_select" ON "public"."onboarding_import_documents" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "onboarding_import_documents"."community_id")))));

ALTER TABLE "public"."onboarding_import_batches" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."onboarding_import_documents" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."onboarding_import_rows" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "onboarding_rows_admin_select" ON "public"."onboarding_import_rows" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text") AND ("p"."community_id" = "onboarding_import_rows"."community_id")))));

ALTER TABLE "public"."operation_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."parking_access_events" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "parking_access_events_read" ON "public"."parking_access_events" FOR SELECT TO "authenticated" USING (((("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) AND ("community_id" = "public"."get_my_community_id"())) OR (EXISTS ( SELECT 1
   FROM ("public"."parking_bookings" "b"
     LEFT JOIN "public"."parking_drivers" "d" ON (("d"."id" = "b"."driver_id")))
  WHERE (("b"."id" = "parking_access_events"."booking_id") AND (("b"."owner_id" = ( SELECT "auth"."uid"() AS "uid")) OR ("d"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))));

CREATE POLICY "parking_availability_owner_write" ON "public"."parking_spot_availability" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."parking_spots" "s"
  WHERE (("s"."id" = "parking_spot_availability"."spot_id") AND ("s"."owner_id" = ( SELECT "auth"."uid"() AS "uid")))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."parking_spots" "s"
  WHERE (("s"."id" = "parking_spot_availability"."spot_id") AND ("s"."owner_id" = ( SELECT "auth"."uid"() AS "uid"))))));

CREATE POLICY "parking_availability_read" ON "public"."parking_spot_availability" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."parking_spots" "s"
  WHERE ("s"."id" = "parking_spot_availability"."spot_id"))));

ALTER TABLE "public"."parking_bookings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "parking_bookings_read" ON "public"."parking_bookings" FOR SELECT TO "authenticated" USING ((("owner_id" = ( SELECT "auth"."uid"() AS "uid")) OR ("driver_id" = "public"."my_parking_driver_id"()) OR (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) AND ("community_id" = "public"."get_my_community_id"()))));

ALTER TABLE "public"."parking_community_access" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "parking_community_access_read" ON "public"."parking_community_access" FOR SELECT TO "authenticated" USING ((("driver_id" = "public"."my_parking_driver_id"()) OR (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) AND ("community_id" = "public"."get_my_community_id"()))));

ALTER TABLE "public"."parking_drivers" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "parking_drivers_self_select" ON "public"."parking_drivers" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR (("public"."get_my_role"() = ANY (ARRAY['concierge'::"text", 'admin'::"text"])) AND "public"."parking_driver_linked_to_community"("id", "public"."get_my_community_id"()))));

CREATE POLICY "parking_drivers_self_update" ON "public"."parking_drivers" FOR UPDATE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));

ALTER TABLE "public"."parking_spot_availability" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."parking_spots" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "parking_spots_owner_delete" ON "public"."parking_spots" FOR DELETE TO "authenticated" USING (("owner_id" = ( SELECT "auth"."uid"() AS "uid")));

CREATE POLICY "parking_spots_owner_insert" ON "public"."parking_spots" FOR INSERT TO "authenticated" WITH CHECK (("owner_id" = ( SELECT "auth"."uid"() AS "uid")));

CREATE POLICY "parking_spots_owner_update" ON "public"."parking_spots" FOR UPDATE TO "authenticated" USING ((("owner_id" = ( SELECT "auth"."uid"() AS "uid")) OR (("public"."get_my_role"() = 'admin'::"text") AND ("community_id" = "public"."get_my_community_id"())))) WITH CHECK ((("owner_id" = ( SELECT "auth"."uid"() AS "uid")) OR (("public"."get_my_role"() = 'admin'::"text") AND ("community_id" = "public"."get_my_community_id"()))));

CREATE POLICY "parking_spots_read" ON "public"."parking_spots" FOR SELECT TO "authenticated" USING ((("owner_id" = ( SELECT "auth"."uid"() AS "uid")) OR (("status" = 'published'::"text") AND ("community_id" = "public"."get_my_community_id"())) OR (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) AND ("community_id" = "public"."get_my_community_id"())) OR (("status" = 'published'::"text") AND "allows_external" AND (EXISTS ( SELECT 1
   FROM "public"."communities" "c"
  WHERE (("c"."id" = "parking_spots"."community_id") AND "c"."parking_external_enabled"))) AND ("public"."my_parking_driver_id"() IS NOT NULL))));

ALTER TABLE "public"."platform_operation_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."reserve_fund_movements" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "reserve_fund_read" ON "public"."reserve_fund_movements" FOR SELECT TO "authenticated" USING (("community_id" = "public"."get_my_community_id"()));

CREATE POLICY "reserve_fund_service_role" ON "public"."reserve_fund_movements" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."solidarity_applications" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."solidarity_contributions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."solidarity_funds" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."solidarity_ledger" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."solidarity_tasks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."supermarket_cart_plans" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "supermarket_cart_plans_service_role" ON "public"."supermarket_cart_plans" TO "service_role" USING (true) WITH CHECK (true);

CREATE POLICY "supermarket_group_items_insert_own" ON "public"."supermarket_group_order_items" FOR INSERT TO "authenticated" WITH CHECK ((("community_id" = "public"."current_profile_community_id"()) AND ("user_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."supermarket_group_orders" "orders"
  WHERE (("orders"."id" = "supermarket_group_order_items"."order_id") AND ("orders"."community_id" = "supermarket_group_order_items"."community_id") AND ("orders"."status" = ANY (ARRAY['open'::"text", 'ready'::"text"])))))));

CREATE POLICY "supermarket_group_items_read_community" ON "public"."supermarket_group_order_items" FOR SELECT TO "authenticated" USING (("community_id" = "public"."current_profile_community_id"()));

CREATE POLICY "supermarket_group_items_update_own" ON "public"."supermarket_group_order_items" FOR UPDATE TO "authenticated" USING ((("community_id" = "public"."current_profile_community_id"()) AND ("user_id" = "auth"."uid"()))) WITH CHECK ((("community_id" = "public"."current_profile_community_id"()) AND ("user_id" = "auth"."uid"())));

CREATE POLICY "supermarket_group_members_insert_own" ON "public"."supermarket_group_order_members" FOR INSERT TO "authenticated" WITH CHECK ((("community_id" = "public"."current_profile_community_id"()) AND ("user_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."supermarket_group_orders" "orders"
  WHERE (("orders"."id" = "supermarket_group_order_members"."order_id") AND ("orders"."community_id" = "supermarket_group_order_members"."community_id") AND ("orders"."status" = ANY (ARRAY['open'::"text", 'ready'::"text"])))))));

CREATE POLICY "supermarket_group_members_read_community" ON "public"."supermarket_group_order_members" FOR SELECT TO "authenticated" USING (("community_id" = "public"."current_profile_community_id"()));

ALTER TABLE "public"."supermarket_group_order_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."supermarket_group_order_members" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."supermarket_group_orders" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "supermarket_group_orders_insert_own" ON "public"."supermarket_group_orders" FOR INSERT TO "authenticated" WITH CHECK ((("community_id" = "public"."current_profile_community_id"()) AND ("created_by" = "auth"."uid"())));

CREATE POLICY "supermarket_group_orders_read_community" ON "public"."supermarket_group_orders" FOR SELECT TO "authenticated" USING (("community_id" = "public"."current_profile_community_id"()));

CREATE POLICY "supermarket_group_orders_update_owner_admin" ON "public"."supermarket_group_orders" FOR UPDATE TO "authenticated" USING ((("community_id" = "public"."current_profile_community_id"()) AND (("created_by" = "auth"."uid"()) OR ("public"."current_profile_role"() = 'admin'::"text")))) WITH CHECK ((("community_id" = "public"."current_profile_community_id"()) AND (("created_by" = "auth"."uid"()) OR ("public"."current_profile_role"() = 'admin'::"text"))));

CREATE POLICY "supermarket_history_authenticated_read" ON "public"."supermarket_price_history" FOR SELECT TO "authenticated" USING (true);

ALTER TABLE "public"."supermarket_price_history" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."supermarket_products" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "supermarket_products_authenticated_read" ON "public"."supermarket_products" FOR SELECT TO "authenticated" USING (true);

CREATE POLICY "supermarket_runs_authenticated_read" ON "public"."supermarket_scrape_runs" FOR SELECT TO "authenticated" USING (true);

ALTER TABLE "public"."supermarket_scrape_runs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tasks_admin_all" ON "public"."solidarity_tasks" USING ((("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)) AND (( SELECT "p"."role"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1) = 'admin'::"text")));

CREATE POLICY "tasks_select_community" ON "public"."solidarity_tasks" FOR SELECT USING (("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)));

CREATE POLICY "tasks_update_community_members" ON "public"."solidarity_tasks" FOR UPDATE USING (("community_id" = ( SELECT "p"."community_id"
   FROM "public"."profiles" "p"
  WHERE ("p"."id" = "auth"."uid"())
 LIMIT 1)));

ALTER TABLE "public"."unit_charges" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "unit_charges_read" ON "public"."unit_charges" FOR SELECT TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) OR ("unit_id" IN ( SELECT "units"."id"
   FROM "public"."units"
  WHERE ("units"."owner_id" = "auth"."uid"()))))));

CREATE POLICY "unit_charges_service_role" ON "public"."unit_charges" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."unit_payments" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "unit_payments_read" ON "public"."unit_payments" FOR SELECT TO "authenticated" USING ((("community_id" = "public"."get_my_community_id"()) AND (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"])) OR ("unit_id" IN ( SELECT "units"."id"
   FROM "public"."units"
  WHERE ("units"."owner_id" = "auth"."uid"()))))));

CREATE POLICY "unit_payments_service_role" ON "public"."unit_payments" TO "service_role" USING (true) WITH CHECK (true);

ALTER TABLE "public"."visitors" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "visitors_all_staff_community" ON "public"."visitors" USING ((("community_id" = "public"."get_my_community_id"()) AND ("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'concierge'::"text"]))));

CREATE POLICY "visitors_select_community_only" ON "public"."visitors" FOR SELECT USING (("community_id" = "public"."get_my_community_id"()));

COMMIT;

-- Confirmed purchases and atomic history preference (20260906164806)
-- Previous rows are comparisons, not confirmed purchases. Keep them out of
-- repurchase suggestions without deleting the user's existing data.
ALTER TABLE public.supermarket_purchase_history
  ADD COLUMN IF NOT EXISTS confirmed boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.set_supermarket_history_enabled(p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'Authentication and preference required';
  END IF;
  UPDATE public.profiles
  SET supermarket_history_enabled = p_enabled
  WHERE id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile unavailable';
  END IF;
  IF NOT p_enabled THEN
    DELETE FROM public.supermarket_purchase_history WHERE user_id = auth.uid();
  END IF;
  RETURN p_enabled;
END;
$$;

REVOKE ALL ON FUNCTION public.set_supermarket_history_enabled(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supermarket_history_enabled(boolean) TO authenticated;

-- =====================================================================
-- FORMACIÓN TRAZABLE, VERSIONADA Y CERTIFICADA (20260917162913 / 163902)
-- Espejo de las migraciones aplicadas para instalaciones nuevas.
-- =====================================================================

-- Professional learning operations for administrators and concierge staff.
-- Adds immutable course versions, assignments, auditable attempts/responses,
-- downloadable certificates and an origin-bound completion bridge for embeds.

BEGIN;

ALTER TABLE public.training_modules
  ADD COLUMN IF NOT EXISTS version_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS quality_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completion_mode text NOT NULL DEFAULT 'interactive',
  ADD COLUMN IF NOT EXISTS embed_allowed_origin text,
  ADD COLUMN IF NOT EXISTS published_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.training_modules
SET completion_mode = CASE WHEN embed_url IS NULL THEN 'interactive' ELSE 'embed_manual' END,
    embed_allowed_origin = CASE
      WHEN embed_url ~ '^https://[^/]+' THEN substring(embed_url from '^https://[^/]+')
      ELSE NULL
    END
WHERE completion_mode = 'interactive';

ALTER TABLE public.training_modules DROP CONSTRAINT IF EXISTS training_modules_version_number_check;
ALTER TABLE public.training_modules ADD CONSTRAINT training_modules_version_number_check CHECK (version_number > 0);
ALTER TABLE public.training_modules DROP CONSTRAINT IF EXISTS training_modules_quality_score_check;
ALTER TABLE public.training_modules ADD CONSTRAINT training_modules_quality_score_check CHECK (quality_score BETWEEN 0 AND 100);
ALTER TABLE public.training_modules DROP CONSTRAINT IF EXISTS training_modules_completion_mode_check;
ALTER TABLE public.training_modules ADD CONSTRAINT training_modules_completion_mode_check
  CHECK (completion_mode IN ('interactive', 'embed_post_message', 'embed_manual'));
ALTER TABLE public.training_modules DROP CONSTRAINT IF EXISTS training_modules_embed_completion_check;
ALTER TABLE public.training_modules ADD CONSTRAINT training_modules_embed_completion_check
  CHECK (
    completion_mode NOT IN ('embed_post_message', 'embed_manual')
    OR (embed_url IS NOT NULL AND embed_allowed_origin IS NOT NULL)
  );

CREATE TABLE IF NOT EXISTS public.training_module_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id uuid NOT NULL REFERENCES public.training_modules(id),
  community_id uuid REFERENCES public.communities(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  title text NOT NULL,
  description text NOT NULL,
  target_audience text NOT NULL CHECK (target_audience IN ('admin', 'concierge', 'all')),
  lesson_title text NOT NULL,
  lesson_content text NOT NULL,
  embed_url text,
  completion_mode text NOT NULL CHECK (completion_mode IN ('interactive', 'embed_post_message', 'embed_manual')),
  embed_allowed_origin text,
  learning_objectives jsonb NOT NULL DEFAULT '[]'::jsonb,
  estimated_minutes integer NOT NULL CHECK (estimated_minutes BETWEEN 5 AND 480),
  quality_score integer NOT NULL CHECK (quality_score BETWEEN 0 AND 100),
  change_summary text NOT NULL DEFAULT 'Publicación inicial',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (module_id, version_number)
);

CREATE TABLE IF NOT EXISTS public.training_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id uuid NOT NULL REFERENCES public.training_modules(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  module_version integer NOT NULL CHECK (module_version > 0),
  mandatory boolean NOT NULL DEFAULT true,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed', 'cancelled')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (module_id, user_id, module_version)
);

CREATE TABLE IF NOT EXISTS public.training_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id uuid NOT NULL REFERENCES public.training_modules(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  assignment_id uuid REFERENCES public.training_assignments(id) ON DELETE SET NULL,
  module_version integer NOT NULL CHECK (module_version > 0),
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  score numeric(5,2) CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  passed boolean,
  completion_source text NOT NULL DEFAULT 'interactive' CHECK (completion_source IN ('interactive', 'embed_post_message', 'legacy')),
  embed_nonce uuid NOT NULL DEFAULT gen_random_uuid(),
  completion_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, module_id, module_version, attempt_number)
);

CREATE TABLE IF NOT EXISTS public.training_activity_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.training_attempts(id) ON DELETE CASCADE,
  slide_id text NOT NULL,
  activity_type text NOT NULL CHECK (activity_type IN ('knowledge_check', 'scenario', 'checklist')),
  response_number integer NOT NULL CHECK (response_number > 0),
  answer jsonb NOT NULL,
  is_correct boolean NOT NULL,
  score numeric(5,2) NOT NULL CHECK (score BETWEEN 0 AND 100),
  responded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, slide_id, response_number)
);

-- Repaso diferido a partir de siete días después de aprobar el curso.
-- El servidor valida identidad, comunidad, versión y fecha; sin acceso directo del cliente.
CREATE TABLE IF NOT EXISTS public.training_retention_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.training_attempts(id) ON DELETE CASCADE,
  module_id uuid NOT NULL REFERENCES public.training_modules(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  module_version integer NOT NULL CHECK (module_version > 0),
  slide_id text NOT NULL,
  answer jsonb NOT NULL,
  is_correct boolean NOT NULL,
  responded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, slide_id)
);

CREATE TABLE IF NOT EXISTS public.training_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL UNIQUE REFERENCES public.training_attempts(id),
  module_id uuid NOT NULL REFERENCES public.training_modules(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  certificate_number text NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_training_versions_module ON public.training_module_versions(module_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_training_versions_community ON public.training_module_versions(community_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_training_assignments_user ON public.training_assignments(user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_training_assignments_community ON public.training_assignments(community_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_training_assignments_module ON public.training_assignments(module_id, module_version);
CREATE INDEX IF NOT EXISTS idx_training_assignments_due_active ON public.training_assignments(due_at)
  WHERE status IN ('assigned', 'in_progress') AND due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_training_attempts_user_module ON public.training_attempts(user_id, module_id, module_version, attempt_number DESC);
CREATE INDEX IF NOT EXISTS idx_training_attempts_community ON public.training_attempts(community_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_training_attempts_assignment ON public.training_attempts(assignment_id) WHERE assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_training_responses_attempt ON public.training_activity_responses(attempt_id, slide_id, response_number DESC);
CREATE INDEX IF NOT EXISTS idx_training_retention_community_module ON public.training_retention_checks(community_id, module_id, responded_at DESC);
CREATE INDEX IF NOT EXISTS idx_training_retention_user ON public.training_retention_checks(user_id, module_id, responded_at DESC);
CREATE INDEX IF NOT EXISTS idx_training_certificates_user ON public.training_certificates(user_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_training_certificates_community ON public.training_certificates(community_id, issued_at DESC);

-- Enrich every existing structured course with a visual layout vocabulary.
-- IDs and progress remain intact while the renderer gets professional layouts.
UPDATE public.training_lessons lesson
SET content = (
  SELECT jsonb_agg(
    item || jsonb_build_object(
      'layout', CASE
        WHEN ordinal = 1 THEN 'opening'
        WHEN item #>> '{activity,type}' = 'scenario' THEN 'scenario'
        WHEN item #>> '{activity,type}' = 'checklist' THEN 'checklist'
        WHEN ordinal = 3 THEN 'process'
        WHEN ordinal = jsonb_array_length(lesson.content::jsonb) THEN 'summary'
        ELSE 'framework'
      END,
      'lead', COALESCE(NULLIF(item->>'lead', ''), item #>> '{bullets,0}', item->>'title'),
      'role_cards', CASE
        WHEN ordinal = 3 THEN jsonb_build_array(
          jsonb_build_object('role', 'Administración', 'responsibility', 'Define criterio, responsable y control', 'action', 'Autoriza, asigna y verifica el cierre'),
          jsonb_build_object('role', 'Conserjería', 'responsibility', 'Observa y activa el protocolo', 'action', 'Registra hechos y escala dentro de sus atribuciones')
        )
        ELSE COALESCE(item->'role_cards', '[]'::jsonb)
      END
    ) ORDER BY ordinal
  ) AS content
  FROM jsonb_array_elements(lesson.content::jsonb) WITH ORDINALITY AS entries(item, ordinal)
)
WHERE left(ltrim(lesson.content), 1) = '['
  AND jsonb_typeof(lesson.content::jsonb) = 'array';

UPDATE public.training_modules
SET quality_version = GREATEST(quality_version, 4),
    quality_score = CASE WHEN embed_url IS NULL THEN 92 ELSE 85 END,
    updated_at = now();

INSERT INTO public.training_module_versions (
  module_id, community_id, version_number, title, description, target_audience,
  lesson_title, lesson_content, embed_url, completion_mode, embed_allowed_origin,
  learning_objectives, estimated_minutes, quality_score, change_summary, created_by, created_at
)
SELECT module.id, module.community_id, module.version_number, module.title, COALESCE(module.description, ''),
       COALESCE(module.target_audience, 'all'), COALESCE(lesson.title, 'Curso interactivo'),
       COALESCE(lesson.content, ''), module.embed_url, module.completion_mode, module.embed_allowed_origin,
       module.learning_objectives, module.estimated_minutes, module.quality_score,
       'Versión base incorporada al historial', module.created_by, COALESCE(module.published_at, module.created_at)
FROM public.training_modules module
LEFT JOIN LATERAL (
  SELECT title, content FROM public.training_lessons
  WHERE module_id = module.id ORDER BY order_index ASC LIMIT 1
) lesson ON true
ON CONFLICT (module_id, version_number) DO NOTHING;

-- Preserve historical progress as an auditable legacy attempt.
INSERT INTO public.training_attempts (
  module_id, user_id, community_id, module_version, attempt_number, status,
  score, passed, completion_source, started_at, completed_at, updated_at
)
SELECT progress.module_id, progress.user_id, progress.community_id, module.version_number, 1,
       progress.status, CASE WHEN progress.status = 'completed' THEN 100 ELSE NULL END,
       CASE WHEN progress.status = 'completed' THEN true ELSE NULL END,
       'legacy', progress.started_at, progress.completed_at, progress.updated_at
FROM public.user_training_progress progress
JOIN public.training_modules module ON module.id = progress.module_id
ON CONFLICT (user_id, module_id, module_version, attempt_number) DO NOTHING;

-- Atomic creation and publication keep the module, lesson and immutable snapshot aligned.
CREATE OR REPLACE FUNCTION public.training_create_module_version(
  p_actor_id uuid,
  p_community_id uuid,
  p_title text,
  p_description text,
  p_target_audience text,
  p_lesson_title text,
  p_lesson_content text,
  p_embed_url text,
  p_completion_mode text,
  p_embed_allowed_origin text,
  p_learning_objectives jsonb,
  p_estimated_minutes integer,
  p_quality_score integer
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_module_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_actor_id AND community_id = p_community_id AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'training_admin_required';
  END IF;

  INSERT INTO public.training_modules (
    title, description, target_audience, is_active, community_id, created_by,
    embed_url, learning_objectives, estimated_minutes, quality_version,
    version_number, quality_score, completion_mode, embed_allowed_origin,
    published_at, updated_at
  ) VALUES (
    p_title, p_description, p_target_audience, true, p_community_id, p_actor_id,
    p_embed_url, p_learning_objectives, p_estimated_minutes, 4,
    1, p_quality_score, p_completion_mode, p_embed_allowed_origin,
    now(), now()
  ) RETURNING id INTO v_module_id;

  INSERT INTO public.training_lessons (module_id, title, content, order_index)
  VALUES (v_module_id, p_lesson_title, p_lesson_content, 0);

  INSERT INTO public.training_module_versions (
    module_id, community_id, version_number, title, description, target_audience,
    lesson_title, lesson_content, embed_url, completion_mode, embed_allowed_origin,
    learning_objectives, estimated_minutes, quality_score, change_summary, created_by
  ) VALUES (
    v_module_id, p_community_id, 1, p_title, p_description, p_target_audience,
    p_lesson_title, p_lesson_content, p_embed_url, p_completion_mode, p_embed_allowed_origin,
    p_learning_objectives, p_estimated_minutes, p_quality_score, 'Publicación inicial', p_actor_id
  );

  RETURN v_module_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.training_publish_module_version(
  p_module_id uuid,
  p_actor_id uuid,
  p_community_id uuid,
  p_title text,
  p_description text,
  p_target_audience text,
  p_lesson_title text,
  p_lesson_content text,
  p_embed_url text,
  p_completion_mode text,
  p_embed_allowed_origin text,
  p_learning_objectives jsonb,
  p_estimated_minutes integer,
  p_quality_score integer,
  p_change_summary text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_next_version integer;
  v_lesson_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_actor_id AND community_id = p_community_id AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'training_admin_required';
  END IF;

  SELECT version_number + 1 INTO v_next_version
  FROM public.training_modules
  WHERE id = p_module_id AND community_id = p_community_id
  FOR UPDATE;

  IF v_next_version IS NULL THEN
    RAISE EXCEPTION 'training_module_not_editable';
  END IF;

  UPDATE public.training_modules
  SET title = p_title,
      description = p_description,
      target_audience = p_target_audience,
      embed_url = p_embed_url,
      completion_mode = p_completion_mode,
      embed_allowed_origin = p_embed_allowed_origin,
      learning_objectives = p_learning_objectives,
      estimated_minutes = p_estimated_minutes,
      quality_version = 4,
      quality_score = p_quality_score,
      version_number = v_next_version,
      is_active = true,
      published_at = now(),
      updated_at = now()
  WHERE id = p_module_id AND community_id = p_community_id;

  SELECT id INTO v_lesson_id
  FROM public.training_lessons
  WHERE module_id = p_module_id
  ORDER BY order_index ASC
  LIMIT 1
  FOR UPDATE;

  IF v_lesson_id IS NULL THEN
    INSERT INTO public.training_lessons (module_id, title, content, order_index)
    VALUES (p_module_id, p_lesson_title, p_lesson_content, 0);
  ELSE
    UPDATE public.training_lessons
    SET title = p_lesson_title, content = p_lesson_content
    WHERE id = v_lesson_id;
  END IF;

  INSERT INTO public.training_module_versions (
    module_id, community_id, version_number, title, description, target_audience,
    lesson_title, lesson_content, embed_url, completion_mode, embed_allowed_origin,
    learning_objectives, estimated_minutes, quality_score, change_summary, created_by
  ) VALUES (
    p_module_id, p_community_id, v_next_version, p_title, p_description, p_target_audience,
    p_lesson_title, p_lesson_content, p_embed_url, p_completion_mode, p_embed_allowed_origin,
    p_learning_objectives, p_estimated_minutes, p_quality_score,
    COALESCE(NULLIF(trim(p_change_summary), ''), 'Actualización del curso'), p_actor_id
  );

  RETURN v_next_version;
END;
$$;

REVOKE ALL ON FUNCTION public.training_create_module_version(uuid, uuid, text, text, text, text, text, text, text, text, jsonb, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.training_publish_module_version(uuid, uuid, uuid, text, text, text, text, text, text, text, text, jsonb, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.training_create_module_version(uuid, uuid, text, text, text, text, text, text, text, text, jsonb, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.training_publish_module_version(uuid, uuid, uuid, text, text, text, text, text, text, text, text, jsonb, integer, integer, text) TO service_role;

ALTER TABLE public.training_module_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_activity_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_retention_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.training_retention_checks FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.training_retention_checks TO service_role;
ALTER TABLE public.training_certificates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS training_modules_read_visible ON public.training_modules;
CREATE POLICY training_modules_read_visible ON public.training_modules FOR SELECT TO authenticated
USING (
  is_active = true
  AND public.current_profile_role() IN ('admin', 'concierge')
  AND (community_id IS NULL OR community_id = public.current_profile_community_id())
  AND (public.current_profile_role() = 'admin' OR target_audience IN ('all', public.current_profile_role()))
);

DROP POLICY IF EXISTS training_lessons_read_visible ON public.training_lessons;
CREATE POLICY training_lessons_read_visible ON public.training_lessons FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.training_modules module
  WHERE module.id = training_lessons.module_id
    AND module.is_active = true
    AND public.current_profile_role() IN ('admin', 'concierge')
    AND (module.community_id IS NULL OR module.community_id = public.current_profile_community_id())
    AND (public.current_profile_role() = 'admin' OR module.target_audience IN ('all', public.current_profile_role()))
));

CREATE POLICY training_versions_read_visible ON public.training_module_versions FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.training_modules module
  WHERE module.id = training_module_versions.module_id
    AND public.current_profile_role() IN ('admin', 'concierge')
    AND (module.community_id IS NULL OR module.community_id = public.current_profile_community_id())
    AND (public.current_profile_role() = 'admin' OR module.target_audience IN ('all', public.current_profile_role()))
));
CREATE POLICY training_versions_admin_write ON public.training_module_versions FOR ALL TO authenticated
USING (community_id = public.current_profile_community_id() AND public.current_profile_role() = 'admin')
WITH CHECK (community_id = public.current_profile_community_id() AND public.current_profile_role() = 'admin');

CREATE POLICY training_assignments_read ON public.training_assignments FOR SELECT TO authenticated
USING (
  community_id = public.current_profile_community_id()
  AND (user_id = (SELECT auth.uid()) OR public.current_profile_role() = 'admin')
);
CREATE POLICY training_assignments_admin_write ON public.training_assignments FOR ALL TO authenticated
USING (community_id = public.current_profile_community_id() AND public.current_profile_role() = 'admin')
WITH CHECK (community_id = public.current_profile_community_id() AND public.current_profile_role() = 'admin');

CREATE POLICY training_attempts_read ON public.training_attempts FOR SELECT TO authenticated
USING (
  community_id = public.current_profile_community_id()
  AND (user_id = (SELECT auth.uid()) OR public.current_profile_role() = 'admin')
);
CREATE POLICY training_attempts_insert_own ON public.training_attempts FOR INSERT TO authenticated
WITH CHECK (community_id = public.current_profile_community_id() AND user_id = (SELECT auth.uid()));
CREATE POLICY training_attempts_update_own ON public.training_attempts FOR UPDATE TO authenticated
USING (community_id = public.current_profile_community_id() AND user_id = (SELECT auth.uid()))
WITH CHECK (community_id = public.current_profile_community_id() AND user_id = (SELECT auth.uid()));

CREATE POLICY training_responses_read ON public.training_activity_responses FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.training_attempts attempt
  WHERE attempt.id = training_activity_responses.attempt_id
    AND attempt.community_id = public.current_profile_community_id()
    AND (attempt.user_id = (SELECT auth.uid()) OR public.current_profile_role() = 'admin')
));
CREATE POLICY training_responses_insert_own ON public.training_activity_responses FOR INSERT TO authenticated
WITH CHECK (EXISTS (
  SELECT 1 FROM public.training_attempts attempt
  WHERE attempt.id = training_activity_responses.attempt_id
    AND attempt.community_id = public.current_profile_community_id()
    AND attempt.user_id = (SELECT auth.uid())
));

CREATE POLICY training_certificates_read ON public.training_certificates FOR SELECT TO authenticated
USING (
  community_id = public.current_profile_community_id()
  AND (user_id = (SELECT auth.uid()) OR public.current_profile_role() = 'admin')
);

GRANT SELECT ON public.training_module_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.training_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.training_attempts TO authenticated;
GRANT SELECT, INSERT ON public.training_activity_responses TO authenticated;
GRANT SELECT ON public.training_certificates TO authenticated;

COMMIT;

-- Cleanup de políticas heredadas al reconstruir desde este esquema maestro
-- (20260920043353_training_policy_bootstrap_cleanup).
BEGIN;

DROP POLICY IF EXISTS training_modules_select ON public.training_modules;
DROP POLICY IF EXISTS training_modules_admin_write ON public.training_modules;
DROP POLICY IF EXISTS training_lessons_select ON public.training_lessons;
DROP POLICY IF EXISTS training_lessons_admin_write ON public.training_lessons;
DROP POLICY IF EXISTS user_training_progress_own ON public.user_training_progress;

COMMIT;

-- Follow-up hardening from Supabase security/performance advisors.
-- Course versions stay immutable from browser clients; server RPCs own writes.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_training_assignments_assigned_by ON public.training_assignments(assigned_by) WHERE assigned_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_training_attempts_module ON public.training_attempts(module_id);
CREATE INDEX IF NOT EXISTS idx_training_certificates_module ON public.training_certificates(module_id);
CREATE INDEX IF NOT EXISTS idx_training_lessons_module ON public.training_lessons(module_id);
CREATE INDEX IF NOT EXISTS idx_training_versions_created_by ON public.training_module_versions(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_training_modules_created_by ON public.training_modules(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_training_progress_module ON public.user_training_progress(module_id);

DROP POLICY IF EXISTS training_versions_admin_write ON public.training_module_versions;
DROP POLICY IF EXISTS training_assignments_admin_write ON public.training_assignments;

DROP POLICY IF EXISTS training_modules_admin_insert ON public.training_modules;
CREATE POLICY training_modules_admin_insert ON public.training_modules FOR INSERT TO authenticated
WITH CHECK (
  community_id = public.current_profile_community_id()
  AND created_by = (SELECT auth.uid())
  AND public.current_profile_role() = 'admin'
);

DROP POLICY IF EXISTS user_training_progress_read_own ON public.user_training_progress;
CREATE POLICY user_training_progress_read_own ON public.user_training_progress FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) AND community_id = public.current_profile_community_id());

DROP POLICY IF EXISTS user_training_progress_insert_own ON public.user_training_progress;
CREATE POLICY user_training_progress_insert_own ON public.user_training_progress FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()) AND community_id = public.current_profile_community_id());

DROP POLICY IF EXISTS user_training_progress_update_own ON public.user_training_progress;
CREATE POLICY user_training_progress_update_own ON public.user_training_progress FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()) AND community_id = public.current_profile_community_id())
WITH CHECK (user_id = (SELECT auth.uid()) AND community_id = public.current_profile_community_id());

COMMIT;

-- Convenios, remuneraciones y libro diario. El cobro en linea sigue fuera.

CREATE TABLE IF NOT EXISTS public.payment_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  title text NOT NULL,
  total_amount integer NOT NULL,
  installment_count integer NOT NULL,
  status text NOT NULL DEFAULT 'active',
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_agreement_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.payment_agreements(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  sequence_number integer NOT NULL,
  due_date date NOT NULL,
  amount integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  paid_at date,
  payment_id uuid REFERENCES public.unit_payments(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.community_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  role_title text NOT NULL,
  monthly_amount integer NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  entry_date date NOT NULL,
  memo text NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.journal_entries(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.ledger_accounts(id),
  debit integer NOT NULL DEFAULT 0,
  credit integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  month text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  total_amount integer NOT NULL DEFAULT 0,
  paid_at date,
  payment_reference text,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  expense_id uuid REFERENCES public.community_expenses(id) ON DELETE SET NULL,
  expense_note text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payroll_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES public.community_employees(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  role_title text NOT NULL,
  amount integer NOT NULL
);

-- Respaldo financiero privado y vínculo desde el desglose emitido.
ALTER TABLE public.expense_items ADD COLUMN IF NOT EXISTS source_expense_id uuid REFERENCES public.community_expenses(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS community_expenses_document_sha256_uniq
  ON public.community_expenses (community_id, document_sha256) WHERE document_sha256 IS NOT NULL;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('finance-documents', 'finance-documents', false, 10485760,
  ARRAY['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/plain','text/csv'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760;


-- Operational request boundaries (20261006192053):
-- Requests preserve identity, tenant boundaries and lifecycle; notifications commit atomically.
BEGIN;
ALTER TABLE public.service_requests DROP CONSTRAINT service_requests_status_check;
ALTER TABLE public.service_requests ADD CONSTRAINT service_requests_status_check
CHECK (status IN ('pending','accepted','awaiting_confirmation','completed','cancelled'));

CREATE OR REPLACE FUNCTION public.guard_service_request_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.user_id AND p.community_id = NEW.community_id) THEN
      RAISE EXCEPTION 'requester-community-mismatch';
    END IF;
    IF NEW.provider_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.service_providers p WHERE p.id = NEW.provider_id
        AND (p.community_id IS NULL OR p.community_id = NEW.community_id)
    ) THEN RAISE EXCEPTION 'provider-community-mismatch'; END IF;
    IF NEW.status <> 'pending' THEN RAISE EXCEPTION 'request-must-start-pending'; END IF;
  ELSE
    IF (NEW.community_id, NEW.user_id, NEW.created_at) IS DISTINCT FROM (OLD.community_id, OLD.user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'request-identity-immutable';
    END IF;
    IF NEW.provider_id IS DISTINCT FROM OLD.provider_id THEN
      IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'assignment-requires-pending'; END IF;
      IF NEW.provider_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.service_providers p WHERE p.id = NEW.provider_id
        AND (p.community_id IS NULL OR p.community_id = NEW.community_id)) THEN RAISE EXCEPTION 'provider-community-mismatch'; END IF;
    END IF;
    IF OLD.status = 'awaiting_confirmation' AND NEW.status = 'completed' AND auth.uid() IS NOT NULL AND auth.uid() <> NEW.user_id
      THEN RAISE EXCEPTION 'resident-confirmation-required'; END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'pending' AND NEW.status IN ('accepted','cancelled')) OR
      (OLD.status = 'accepted' AND NEW.status IN ('pending','awaiting_confirmation','cancelled')) OR
      (OLD.status = 'awaiting_confirmation' AND NEW.status = 'completed')
    ) THEN RAISE EXCEPTION 'invalid-request-transition'; END IF;
    IF OLD.status IN ('completed','cancelled') AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'closed-request-immutable';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_service_request_lifecycle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS service_request_lifecycle_guard ON public.service_requests;
CREATE TRIGGER service_request_lifecycle_guard BEFORE INSERT OR UPDATE ON public.service_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_service_request_lifecycle();

-- Resident/provider writes go through the authenticated API. Staff assignment remains community scoped.
DROP POLICY IF EXISTS users_update_own_requests ON public.service_requests;
DROP POLICY IF EXISTS providers_update_request_status ON public.service_requests;
DROP POLICY IF EXISTS users_create_requests ON public.service_requests;
CREATE POLICY users_create_requests ON public.service_requests FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND community_id = public.get_my_community_id() AND status = 'pending');

CREATE OR REPLACE FUNCTION public.notify_service_request_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_provider_user uuid; v_provider_name text; v_actor_name text; v_responsible_count integer := 0;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status, NEW.provider_id, NEW.preferred_date, NEW.preferred_time)
     IS NOT DISTINCT FROM (OLD.status, OLD.provider_id, OLD.preferred_date, OLD.preferred_time) THEN RETURN NEW; END IF;
  SELECT p.user_id, p.name INTO v_provider_user, v_provider_name FROM public.service_providers p WHERE p.id = NEW.provider_id;
  -- Only a linked profile in this tenant receives a tenant-specific notification.
  IF v_provider_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_provider_user AND community_id = NEW.community_id) THEN
    INSERT INTO public.notifications(user_id,type,category,title,body,link,community_id)
    VALUES (v_provider_user,'info','service_request','Solicitud de servicio: ' || NEW.status,
      NEW.description,'/services/provider-dashboard',NEW.community_id);
    v_responsible_count := 1;
  ELSE
    INSERT INTO public.notifications(user_id,type,category,title,body,link,community_id)
    SELECT id,'warning','service_request','Solicitud requiere gestión de administración',NEW.description,
      '/admin/mantenimiento',NEW.community_id FROM public.profiles
      WHERE community_id = NEW.community_id AND role IN ('admin','concierge');
    GET DIAGNOSTICS v_responsible_count = ROW_COUNT;
  END IF;
  IF TG_OP = 'INSERT' AND v_responsible_count = 0 THEN RAISE EXCEPTION 'request-has-no-responsible-profile'; END IF;
  INSERT INTO public.notifications(user_id,type,category,title,body,link,community_id)
  VALUES (NEW.user_id,'info','service_request',
    CASE NEW.status WHEN 'awaiting_confirmation' THEN 'Confirma el servicio recibido'
      WHEN 'completed' THEN 'Servicio confirmado y cerrado' WHEN 'cancelled' THEN 'Solicitud cancelada'
      WHEN 'accepted' THEN 'Solicitud aceptada' ELSE 'Solicitud registrada' END,
    COALESCE(v_provider_name,'Administración') || ': ' || NEW.description,
    '/services/my-requests',NEW.community_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_service_request_lifecycle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS service_request_lifecycle_notify ON public.service_requests;
CREATE TRIGGER service_request_lifecycle_notify AFTER INSERT OR UPDATE ON public.service_requests
FOR EACH ROW EXECUTE FUNCTION public.notify_service_request_lifecycle();

CREATE OR REPLACE FUNCTION public.guard_participation_request_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.requester_id AND p.community_id = NEW.community_id)
      OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.coordinator_id AND p.community_id = NEW.community_id)
    THEN RAISE EXCEPTION 'participation-profile-community-mismatch'; END IF;
  ELSE
    IF (NEW.community_id,NEW.requester_id,NEW.coordinator_id,NEW.initiative_type,NEW.initiative_id,NEW.created_at)
      IS DISTINCT FROM (OLD.community_id,OLD.requester_id,OLD.coordinator_id,OLD.initiative_type,OLD.initiative_id,OLD.created_at)
      THEN RAISE EXCEPTION 'participation-identity-immutable'; END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND (OLD.status <> 'pending' OR NEW.status NOT IN ('accepted','rejected'))
      THEN RAISE EXCEPTION 'invalid-participation-transition'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_participation_request_identity() FROM PUBLIC, anon, authenticated;
-- Alphabetical order: existing validation resolves coordinator before this guard runs.
DROP TRIGGER IF EXISTS z_participation_identity_guard ON public.community_participation_requests;
CREATE TRIGGER z_participation_identity_guard BEFORE INSERT OR UPDATE ON public.community_participation_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_participation_request_identity();
COMMIT;
-- Cancelar una emisión y sus asientos derivados en una sola transacción.
-- Bloquear los cobros impide que entre un abono con destino explícito entre
-- la comprobación y el borrado (la FK de unit_payments espera el bloqueo).
CREATE OR REPLACE FUNCTION public.cancel_billing_run_safe(
  p_community_id uuid,
  p_run_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_run public.billing_runs%ROWTYPE;
  v_expense_ids uuid[];
BEGIN
  SELECT * INTO v_run
  FROM public.billing_runs
  WHERE id = p_run_id AND community_id = p_community_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  IF v_run.status <> 'issued' THEN
    RETURN jsonb_build_object('status', 'not_issued');
  END IF;

  -- FOR UPDATE serializa pagos asignados, cambios de estado y cancelación.
  PERFORM 1 FROM public.expenses WHERE billing_run_id = p_run_id FOR UPDATE;
  SELECT array_agg(id) INTO v_expense_ids
  FROM public.expenses WHERE billing_run_id = p_run_id;

  IF EXISTS (
    SELECT 1 FROM public.expenses
    WHERE billing_run_id = p_run_id AND status = 'paid'
  ) THEN
    RETURN jsonb_build_object('status', 'has_paid');
  END IF;
  IF v_expense_ids IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.unit_payments
    WHERE expense_id = ANY(v_expense_ids)
  ) THEN
    RETURN jsonb_build_object('status', 'has_payment');
  END IF;
  IF v_expense_ids IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.unit_charges WHERE source_expense_id = ANY(v_expense_ids))
    OR EXISTS (SELECT 1 FROM public.solidarity_contributions WHERE expense_id = ANY(v_expense_ids))
  ) THEN
    RETURN jsonb_build_object('status', 'has_related_records');
  END IF;

  DELETE FROM public.expenses WHERE billing_run_id = p_run_id;
  DELETE FROM public.reserve_fund_movements
  WHERE billing_run_id = p_run_id AND kind = 'contribution';
  UPDATE public.billing_runs SET status = 'cancelled' WHERE id = p_run_id;

  RETURN jsonb_build_object('status', 'cancelled', 'month', v_run.month);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_billing_run_safe(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_billing_run_safe(uuid, uuid) TO service_role;

-- Revisión del comité del gasto común (migración 20261010150842)
-- Revisión independiente del prorrateo antes de emitir el gasto común.
-- Cada solicitud conserva una foto de la propuesta; una nueva solicitud no
-- sobreescribe decisiones anteriores.
CREATE TABLE IF NOT EXISTS public.finance_committee_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  due_date date NOT NULL,
  quota_amount numeric(14, 2),
  quota_method text CHECK (quota_method IN ('share', 'equal')),
  snapshot_digest text NOT NULL CHECK (snapshot_digest ~ '^[0-9a-f]{64}$'),
  snapshot jsonb NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  review_note text CHECK (length(review_note) <= 1000),
  CONSTRAINT finance_committee_review_distinct_actors CHECK (reviewer_id <> requested_by)
);

CREATE INDEX IF NOT EXISTS finance_committee_reviews_latest
  ON public.finance_committee_reviews(community_id, month, requested_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS finance_committee_reviews_reviewer
  ON public.finance_committee_reviews(reviewer_id, requested_at DESC);

ALTER TABLE public.finance_committee_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_committee_reviews FROM anon, authenticated;
GRANT ALL ON public.finance_committee_reviews TO service_role;

ALTER TABLE public.billing_runs
  ADD COLUMN IF NOT EXISTS committee_review_id uuid REFERENCES public.finance_committee_reviews(id) ON DELETE SET NULL;

-- 20261011004910_finance_committee_governance_and_closures.sql

-- Gobierno financiero: integrantes vigentes, convenios sujetos a aprobación y
-- estados financieros cerrados por período. Solo el servidor usa estas tablas.
CREATE TABLE public.finance_committee_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  resident_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  appointed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  appointed_at timestamptz NOT NULL DEFAULT now(),
  starts_on date NOT NULL DEFAULT CURRENT_DATE,
  ended_at timestamptz,
  ended_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CHECK (ended_at IS NULL OR ended_at::date >= starts_on)
);
CREATE UNIQUE INDEX finance_committee_one_open_membership
  ON public.finance_committee_members(community_id, resident_id)
  WHERE ended_at IS NULL;
CREATE INDEX finance_committee_members_active
  ON public.finance_committee_members(community_id, starts_on, ended_at);
ALTER TABLE public.finance_committee_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_committee_members FROM anon, authenticated;
GRANT ALL ON public.finance_committee_members TO service_role;

ALTER TABLE public.payment_agreements
  DROP CONSTRAINT IF EXISTS payment_agreements_status_check;
ALTER TABLE public.payment_agreements
  ADD CONSTRAINT payment_agreements_status_check
  CHECK (status IN ('pending_committee', 'active', 'completed', 'cancelled', 'rejected'));
ALTER TABLE public.payment_agreements
  ADD COLUMN committee_reviewer_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN committee_reviewed_at timestamptz,
  ADD COLUMN committee_review_note text CHECK (length(committee_review_note) <= 1000);
DROP INDEX IF EXISTS public.payment_agreements_one_active;
CREATE UNIQUE INDEX payment_agreements_one_open
  ON public.payment_agreements(community_id, unit_id)
  WHERE status IN ('pending_committee', 'active');

CREATE TABLE public.finance_period_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  opening_cash bigint NOT NULL CHECK (opening_cash >= 0),
  statements jsonb NOT NULL,
  closed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, month)
);
CREATE INDEX finance_period_closures_latest
  ON public.finance_period_closures(community_id, month DESC);
ALTER TABLE public.finance_period_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_period_closures FROM anon, authenticated;
REVOKE ALL ON public.finance_period_closures FROM service_role;
GRANT SELECT, INSERT ON public.finance_period_closures TO service_role;

-- Un corte bloquea también períodos anteriores. Las correcciones se registran
-- en un período abierto, preservando la foto contable del mes cerrado.
CREATE FUNCTION public.assert_finance_period_open() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  subject jsonb;
  subject_month text;
  subject_community uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    subject := to_jsonb(OLD);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    subject := to_jsonb(NEW);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.assert_finance_period_open() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_finance_period_open() TO service_role;

CREATE TRIGGER expenses_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('month');
CREATE TRIGGER community_expenses_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.community_expenses
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('month');
CREATE TRIGGER unit_charges_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.unit_charges
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('month');
CREATE TRIGGER unit_payments_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.unit_payments
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('paid_at');
CREATE TRIGGER reserve_fund_movements_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.reserve_fund_movements
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('month');
CREATE TRIGGER journal_entries_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.assert_finance_period_open('entry_date');

CREATE FUNCTION public.assert_journal_line_period_open() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  subject_entry uuid;
  subject_community uuid;
  subject_month text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    subject_entry := OLD.entry_id;
    SELECT community_id, left(entry_date::text, 7) INTO subject_community, subject_month
      FROM public.journal_entries WHERE id = subject_entry;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El asiento pertenece a un período cerrado.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    subject_entry := NEW.entry_id;
    SELECT community_id, left(entry_date::text, 7) INTO subject_community, subject_month
      FROM public.journal_entries WHERE id = subject_entry;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El asiento pertenece a un período cerrado.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.assert_journal_line_period_open() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_journal_line_period_open() TO service_role;
CREATE TRIGGER journal_lines_open_period BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.assert_journal_line_period_open();


-- 20261011005322_allow_settlement_updates_after_finance_close.sql

-- Un pago posterior puede saldar una deuda de un mes ya cerrado. Esto solo
-- cambia su estado de cobranza; el monto emitido y el corte permanecen iguales.
CREATE OR REPLACE FUNCTION public.assert_finance_period_open() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  subject jsonb;
  subject_month text;
  subject_community uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'expenses'
     AND to_jsonb(NEW) - 'status' - 'paid_at' - 'payment_metadata' - 'unit_uuid'
         = to_jsonb(OLD) - 'status' - 'paid_at' - 'payment_metadata' - 'unit_uuid' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'unit_charges'
     AND OLD.status <> 'cancelled' AND NEW.status <> 'cancelled'
     AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    subject := to_jsonb(OLD);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    subject := to_jsonb(NEW);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;


-- 20261011194026_finance_payment_atomic_journal.sql
-- Registrar la entrada de dinero en el libro dentro de la misma transacción
-- que crea o elimina el pago. No sustituye el saldo de apertura ni la
-- clasificación contable pendiente de validación profesional.
BEGIN;

-- La versión anterior evaluaba OLD.status de unit_charges incluso durante
-- INSERT de unit_payments. PL/pgSQL no garantiza cortocircuito entre AND y el
-- pago fallaba con «record old has no field status».
CREATE OR REPLACE FUNCTION public.assert_finance_period_open() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  subject jsonb;
  subject_month text;
  subject_community uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'expenses' THEN
      IF to_jsonb(NEW) - 'status' - 'paid_at' - 'payment_metadata' - 'unit_uuid'
         = to_jsonb(OLD) - 'status' - 'paid_at' - 'payment_metadata' - 'unit_uuid' THEN
        RETURN NEW;
      END IF;
    ELSIF TG_TABLE_NAME = 'unit_charges' THEN
      IF OLD.status <> 'cancelled' AND NEW.status <> 'cancelled'
         AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    subject := to_jsonb(OLD);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    subject := to_jsonb(NEW);
    subject_month := left(subject ->> TG_ARGV[0], 7);
    subject_community := (subject ->> 'community_id')::uuid;
    IF EXISTS (SELECT 1 FROM public.finance_period_closures
               WHERE community_id = subject_community AND month >= subject_month) THEN
      RAISE EXCEPTION 'El período % está cerrado; registra el ajuste en un mes abierto.', subject_month USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

ALTER TABLE public.journal_entries
  ADD COLUMN IF NOT EXISTS source_record_id uuid;
ALTER TABLE public.journal_entries
  DROP CONSTRAINT IF EXISTS journal_entries_source_check;
ALTER TABLE public.journal_entries
  ADD CONSTRAINT journal_entries_source_check
  CHECK (source IN ('manual', 'agreement', 'payroll', 'payment', 'payment_reversal'));
CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_source_record_once
  ON public.journal_entries (community_id, source, source_record_id)
  WHERE source_record_id IS NOT NULL;

-- La versión anterior de la aplicación contabilizaba una cuota de convenio
-- como ingreso nuevo después de registrar su pago. El pago ya genera su
-- asiento correcto, por lo que se rechaza ese segundo asiento hasta que el
-- despliegue de la aplicación retire la llamada antigua.
CREATE OR REPLACE FUNCTION public.finance_reject_legacy_agreement_journal()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.source = 'agreement' THEN
    RAISE EXCEPTION 'Las cuotas de convenio se contabilizan con el pago de unidad.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_reject_legacy_agreement_journal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_reject_legacy_agreement_journal() TO service_role;
DROP TRIGGER IF EXISTS finance_reject_legacy_agreement_journal ON public.journal_entries;
CREATE TRIGGER finance_reject_legacy_agreement_journal
  BEFORE INSERT ON public.journal_entries FOR EACH ROW
  EXECUTE FUNCTION public.finance_reject_legacy_agreement_journal();

CREATE OR REPLACE FUNCTION public.finance_journal_unit_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry uuid;
  v_bank uuid;
  v_receivable uuid;
  v_amount integer;
  v_community uuid;
  v_payment uuid;
  v_paid_at date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.community_id IS DISTINCT FROM OLD.community_id
      OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
      OR NEW.amount IS DISTINCT FROM OLD.amount
      OR NEW.paid_at IS DISTINCT FROM OLD.paid_at THEN
      RAISE EXCEPTION 'Corrige el pago mediante anulación y nuevo registro.';
    END IF;
    RETURN NEW;
  END IF;

  v_community := CASE WHEN TG_OP = 'INSERT' THEN NEW.community_id ELSE OLD.community_id END;
  v_payment := CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END;
  v_paid_at := CASE WHEN TG_OP = 'INSERT' THEN NEW.paid_at ELSE OLD.paid_at END;
  IF TG_OP = 'INSERT' THEN v_amount := NEW.amount; ELSE v_amount := OLD.amount; END IF;
  IF v_amount <= 0 OR v_amount > 2147483647 OR
    (CASE WHEN TG_OP = 'INSERT' THEN NEW.amount ELSE OLD.amount END) <> v_amount THEN
    RAISE EXCEPTION 'El monto del pago debe ser un número entero de pesos dentro del rango contable.';
  END IF;

  INSERT INTO public.ledger_accounts (community_id, code, name, kind)
  VALUES (v_community, '1100', 'Banco', 'asset'),
         (v_community, '1200', 'Cuentas por cobrar a unidades', 'asset')
  ON CONFLICT (community_id, code) DO NOTHING;
  SELECT id INTO STRICT v_bank FROM public.ledger_accounts
    WHERE community_id = v_community AND code = '1100';
  SELECT id INTO STRICT v_receivable FROM public.ledger_accounts
    WHERE community_id = v_community AND code = '1200';

  INSERT INTO public.journal_entries
    (community_id, entry_date, memo, source, source_record_id, created_by)
  VALUES
    (v_community, v_paid_at,
     CASE WHEN TG_OP = 'INSERT' THEN 'Pago de unidad' ELSE 'Reversa de pago de unidad' END,
     CASE WHEN TG_OP = 'INSERT' THEN 'payment' ELSE 'payment_reversal' END,
     v_payment,
     CASE WHEN TG_OP = 'INSERT' THEN NEW.recorded_by ELSE OLD.recorded_by END)
  RETURNING id INTO v_entry;

  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit)
  VALUES
    (v_entry, v_bank,
     CASE WHEN TG_OP = 'INSERT' THEN v_amount ELSE 0 END,
     CASE WHEN TG_OP = 'DELETE' THEN v_amount ELSE 0 END),
    (v_entry, v_receivable,
     CASE WHEN TG_OP = 'DELETE' THEN v_amount ELSE 0 END,
     CASE WHEN TG_OP = 'INSERT' THEN v_amount ELSE 0 END);
  RETURN CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
END;
$$;

REVOKE ALL ON FUNCTION public.finance_journal_unit_payment() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_journal_unit_payment() TO service_role;

DROP TRIGGER IF EXISTS finance_journal_unit_payment_insert ON public.unit_payments;
CREATE TRIGGER finance_journal_unit_payment_insert
  AFTER INSERT ON public.unit_payments FOR EACH ROW
  EXECUTE FUNCTION public.finance_journal_unit_payment();
DROP TRIGGER IF EXISTS finance_journal_unit_payment_delete ON public.unit_payments;
CREATE TRIGGER finance_journal_unit_payment_delete
  AFTER DELETE ON public.unit_payments FOR EACH ROW
  EXECUTE FUNCTION public.finance_journal_unit_payment();
DROP TRIGGER IF EXISTS finance_journal_unit_payment_update ON public.unit_payments;
CREATE TRIGGER finance_journal_unit_payment_update
  BEFORE UPDATE ON public.unit_payments FOR EACH ROW
  EXECUTE FUNCTION public.finance_journal_unit_payment();

-- Pago de convenio: pago, asiento, cuota y estado del convenio se confirman
-- juntos. Un fallo en cualquiera de ellos revierte la operación completa.
CREATE OR REPLACE FUNCTION public.pay_agreement_installment_atomic(
  p_community_id uuid, p_installment_id uuid, p_paid_at date,
  p_method text, p_reference text, p_recorded_by uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_installment record;
  v_payment uuid;
  v_reference text;
BEGIN
  SELECT i.id, i.agreement_id, i.amount, i.status AS installment_status,
         i.sequence_number, a.unit_id, a.title, a.status AS agreement_status
  INTO v_installment
  FROM public.payment_agreement_installments i
  JOIN public.payment_agreements a ON a.id = i.agreement_id
  WHERE i.id = p_installment_id AND i.community_id = p_community_id
    AND a.community_id = p_community_id
  FOR UPDATE OF i, a;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  IF v_installment.agreement_status <> 'active' THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;
  IF v_installment.installment_status = 'paid' THEN
    RETURN jsonb_build_object('status', 'already_paid');
  END IF;
  v_reference := coalesce(nullif(trim(p_reference), ''),
    'convenio-' || left(p_installment_id::text, 8) || '-' || v_installment.sequence_number);
  INSERT INTO public.unit_payments
    (community_id, unit_id, amount, paid_at, method, reference, notes, recorded_by)
  VALUES
    (p_community_id, v_installment.unit_id, v_installment.amount,
     p_paid_at, p_method, v_reference,
     'Cuota ' || v_installment.sequence_number || ' del convenio «' || v_installment.title || '».',
     p_recorded_by)
  RETURNING id INTO v_payment;
  UPDATE public.payment_agreement_installments
    SET status = 'paid', paid_at = p_paid_at, payment_id = v_payment
    WHERE id = p_installment_id;
  UPDATE public.payment_agreements
    SET status = CASE WHEN EXISTS (
      SELECT 1 FROM public.payment_agreement_installments
      WHERE agreement_id = v_installment.agreement_id AND status = 'pending'
    ) THEN 'active' ELSE 'completed' END,
    updated_at = now()
    WHERE id = v_installment.agreement_id;
  RETURN jsonb_build_object('status', 'paid', 'paymentId', v_payment,
    'unitId', v_installment.unit_id);
END;
$$;
REVOKE ALL ON FUNCTION public.pay_agreement_installment_atomic(uuid, uuid, date, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_agreement_installment_atomic(uuid, uuid, date, text, text, uuid)
  TO service_role;

-- Los pagos anteriores al trigger quedan trazados sin modificar su fecha.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.unit_payments
             WHERE amount <> trunc(amount) OR amount > 2147483647) THEN
    RAISE EXCEPTION 'Hay pagos históricos fuera del rango de pesos enteros; revisa antes de migrar.';
  END IF;
END $$;
INSERT INTO public.ledger_accounts (community_id, code, name, kind)
SELECT DISTINCT community_id, '1100', 'Banco', 'asset' FROM public.unit_payments
ON CONFLICT (community_id, code) DO NOTHING;
INSERT INTO public.ledger_accounts (community_id, code, name, kind)
SELECT DISTINCT community_id, '1200', 'Cuentas por cobrar a unidades', 'asset' FROM public.unit_payments
ON CONFLICT (community_id, code) DO NOTHING;

WITH inserted AS (
  INSERT INTO public.journal_entries
    (community_id, entry_date, memo, source, source_record_id, created_by)
  SELECT p.community_id, p.paid_at, 'Pago de unidad (histórico)', 'payment', p.id, p.recorded_by
  FROM public.unit_payments p
  WHERE p.amount = trunc(p.amount) AND p.amount <= 2147483647
  ON CONFLICT DO NOTHING
  RETURNING id, community_id, source_record_id
)
INSERT INTO public.journal_lines (entry_id, account_id, debit, credit)
SELECT i.id, a.id,
  CASE WHEN a.code = '1100' THEN p.amount::integer ELSE 0 END,
  CASE WHEN a.code = '1200' THEN p.amount::integer ELSE 0 END
FROM inserted i
JOIN public.unit_payments p ON p.id = i.source_record_id
JOIN public.ledger_accounts a ON a.community_id = i.community_id AND a.code IN ('1100', '1200');

COMMIT;

-- Migration: 20261012020322_finance_payroll_atomic_payment.sql

-- Confirmar remuneración, egreso y asiento en una única transacción.
-- La clasificación final de cuentas sigue pendiente de validación profesional.
BEGIN;

CREATE OR REPLACE FUNCTION public.finance_reject_unlinked_payroll_journal()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.source = 'payroll' AND NEW.source_record_id IS NULL THEN
    RAISE EXCEPTION 'El asiento de remuneraciones debe registrarse junto con la liquidación.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_reject_unlinked_payroll_journal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_reject_unlinked_payroll_journal() TO service_role;
DROP TRIGGER IF EXISTS finance_reject_unlinked_payroll_journal ON public.journal_entries;
CREATE TRIGGER finance_reject_unlinked_payroll_journal
  BEFORE INSERT ON public.journal_entries FOR EACH ROW
  EXECUTE FUNCTION public.finance_reject_unlinked_payroll_journal();

CREATE OR REPLACE FUNCTION public.pay_payroll_run_atomic(
  p_community_id uuid, p_run_id uuid, p_paid_at date,
  p_reference text, p_actor_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_run record;
  v_line_total bigint;
  v_expense_id uuid;
  v_entry_id uuid;
  v_salary_account uuid;
  v_bank_account uuid;
BEGIN
  IF p_paid_at IS NULL THEN
    RAISE EXCEPTION 'Indica la fecha del pago.';
  END IF;
  SELECT id, month, status, total_amount, journal_entry_id, expense_id
    INTO v_run FROM public.payroll_runs
    WHERE id = p_run_id AND community_id = p_community_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  IF v_run.status = 'paid' THEN RETURN jsonb_build_object('status', 'already_paid'); END IF;
  IF v_run.journal_entry_id IS NOT NULL OR v_run.expense_id IS NOT NULL THEN
    RAISE EXCEPTION 'La liquidación tiene registros parciales; revísala antes de pagar.';
  END IF;
  SELECT sum(amount)::bigint INTO v_line_total FROM public.payroll_lines
    WHERE run_id = p_run_id;
  IF v_run.total_amount <= 0 OR v_line_total IS NULL
     OR v_line_total <> v_run.total_amount OR v_line_total > 2147483647 THEN
    RAISE EXCEPTION 'El total de las liquidaciones no coincide con el pago.';
  END IF;

  INSERT INTO public.community_expenses
    (community_id, month, category, label, amount, notes, prorate_method, created_by)
  VALUES
    (p_community_id, v_run.month, 'salaries', 'Remuneraciones ' || v_run.month,
     v_line_total, nullif(left(trim(coalesce(p_reference, '')), 500), ''),
     'share', p_actor_id)
  RETURNING id INTO v_expense_id;

  INSERT INTO public.ledger_accounts (community_id, code, name, kind)
  VALUES (p_community_id, '1100', 'Banco', 'asset'),
         (p_community_id, '5100', 'Remuneraciones', 'expense')
  ON CONFLICT (community_id, code) DO NOTHING;
  SELECT id INTO STRICT v_bank_account FROM public.ledger_accounts
    WHERE community_id = p_community_id AND code = '1100';
  SELECT id INTO STRICT v_salary_account FROM public.ledger_accounts
    WHERE community_id = p_community_id AND code = '5100';

  INSERT INTO public.journal_entries
    (community_id, entry_date, memo, source, source_record_id, created_by)
  VALUES
    (p_community_id, p_paid_at, 'Remuneraciones ' || v_run.month,
     'payroll', p_run_id, p_actor_id)
  RETURNING id INTO v_entry_id;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit)
  VALUES (v_entry_id, v_salary_account, v_line_total::integer, 0),
         (v_entry_id, v_bank_account, 0, v_line_total::integer);

  UPDATE public.payroll_runs
    SET status = 'paid', paid_at = p_paid_at,
        payment_reference = nullif(left(trim(coalesce(p_reference, '')), 120), ''),
        journal_entry_id = v_entry_id, expense_id = v_expense_id,
        expense_note = 'Incluido en los egresos del mes.'
    WHERE id = p_run_id;
  RETURN jsonb_build_object('status', 'paid', 'id', p_run_id,
    'expenseId', v_expense_id, 'journalEntryId', v_entry_id);
END;
$$;
REVOKE ALL ON FUNCTION public.pay_payroll_run_atomic(uuid, uuid, date, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_payroll_run_atomic(uuid, uuid, date, text, uuid)
  TO service_role;

COMMIT;

-- Migration: 20261012020841_finance_manual_journal_atomic.sql

-- Un asiento manual solo existe si todas sus líneas quedan guardadas y cuadradas.
BEGIN;

CREATE OR REPLACE FUNCTION public.post_manual_journal_atomic(
  p_community_id uuid, p_entry_date date, p_memo text,
  p_actor_id uuid, p_lines jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_entry record;
  v_line jsonb;
  v_account_id uuid;
  v_debit integer;
  v_credit integer;
  v_debits bigint := 0;
  v_credits bigint := 0;
BEGIN
  IF p_entry_date IS NULL OR nullif(trim(p_memo), '') IS NULL THEN
    RAISE EXCEPTION 'El asiento necesita fecha y glosa.';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_lines) NOT BETWEEN 2 AND 8 THEN
    RAISE EXCEPTION 'El asiento necesita entre 2 y 8 líneas.';
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_account_id := (v_line ->> 'account_id')::uuid;
    v_debit := (v_line ->> 'debit')::integer;
    v_credit := (v_line ->> 'credit')::integer;
    IF v_account_id IS NULL OR v_debit IS NULL OR v_credit IS NULL
       OR v_debit < 0 OR v_credit < 0
       OR (v_debit = 0 AND v_credit = 0)
       OR (v_debit > 0 AND v_credit > 0)
       OR NOT EXISTS (SELECT 1 FROM public.ledger_accounts
                      WHERE id = v_account_id AND community_id = p_community_id) THEN
      RAISE EXCEPTION 'Hay una línea inválida o una cuenta ajena a la comunidad.';
    END IF;
    v_debits := v_debits + v_debit;
    v_credits := v_credits + v_credit;
  END LOOP;
  IF v_debits <= 0 OR v_debits <> v_credits THEN
    RAISE EXCEPTION 'El asiento no está cuadrado.';
  END IF;

  INSERT INTO public.journal_entries
    (community_id, entry_date, memo, source, created_by)
  VALUES (p_community_id, p_entry_date, left(trim(p_memo), 240), 'manual', p_actor_id)
  RETURNING id, entry_date, memo, source, created_at INTO v_entry;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit)
    VALUES (v_entry.id, (v_line ->> 'account_id')::uuid,
            (v_line ->> 'debit')::integer, (v_line ->> 'credit')::integer);
  END LOOP;
  RETURN jsonb_build_object('id', v_entry.id, 'entry_date', v_entry.entry_date,
    'memo', v_entry.memo, 'source', v_entry.source,
    'created_at', v_entry.created_at, 'total', v_debits);
END;
$$;
REVOKE ALL ON FUNCTION public.post_manual_journal_atomic(uuid, date, text, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_manual_journal_atomic(uuid, date, text, uuid, jsonb)
  TO service_role;

COMMIT;

-- Migration: 20261012024209_finance_atomic_billing_issue.sql

-- La corrida, sus cobros, desgloses y aporte de reserva se confirman juntos.
BEGIN;

CREATE OR REPLACE FUNCTION public.issue_billing_run_atomic(
  p_community_id uuid, p_month text, p_due_date date, p_issued_by uuid,
  p_fallback_equal_split boolean, p_committee_review_id uuid, p_units jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_unit jsonb;
  v_item jsonb;
  v_unit_id uuid;
  v_seen_units uuid[] := '{}';
  v_total numeric := 0;
  v_unit_total numeric;
  v_item_total numeric;
  v_item_amount numeric;
  v_source_id uuid;
  v_run_id uuid;
  v_expense_id uuid;
  v_reserve_rate numeric;
  v_reserve_amount numeric := 0;
BEGIN
  IF p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR p_due_date IS NULL THEN
    RAISE EXCEPTION 'Indica un mes y vencimiento válidos.';
  END IF;
  IF jsonb_typeof(p_units) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_units) NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'La emisión necesita unidades con cobro.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.communities WHERE id=p_community_id) THEN
    RAISE EXCEPTION 'La comunidad no existe.';
  END IF;
  IF p_committee_review_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.finance_committee_reviews
    WHERE id=p_committee_review_id AND community_id=p_community_id
      AND month=p_month AND status='approved'
  ) THEN
    RAISE EXCEPTION 'La revisión del comité ya no está aprobada.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billing_runs
             WHERE community_id=p_community_id AND month=p_month AND status='issued') THEN
    RETURN jsonb_build_object('status','already_issued');
  END IF;
  IF EXISTS (SELECT 1 FROM public.expenses
             WHERE community_id=p_community_id AND month=p_month) THEN
    RETURN jsonb_build_object('status','existing_charges');
  END IF;

  FOR v_unit IN SELECT value FROM jsonb_array_elements(p_units) LOOP
    v_unit_id := (v_unit ->> 'unitId')::uuid;
    IF v_unit_id IS NULL OR v_unit_id = ANY(v_seen_units)
       OR NOT EXISTS (SELECT 1 FROM public.units
                      WHERE id=v_unit_id AND community_id=p_community_id) THEN
      RAISE EXCEPTION 'Hay una unidad duplicada o ajena a la comunidad.';
    END IF;
    v_seen_units := array_append(v_seen_units, v_unit_id);
    IF (v_unit ->> 'total') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'Hay un cobro sin monto entero positivo.';
    END IF;
    v_unit_total := (v_unit ->> 'total')::numeric;
    IF jsonb_typeof(v_unit -> 'items') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_unit -> 'items') = 0 THEN
      RAISE EXCEPTION 'Un cobro no tiene desglose.';
    END IF;
    v_item_total := 0;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_unit -> 'items') LOOP
      IF (v_item ->> 'amount') !~ '^[0-9]+$'
         OR nullif(trim(v_item ->> 'label'), '') IS NULL THEN
        RAISE EXCEPTION 'Hay un ítem de cobro inválido.';
      END IF;
      v_item_amount := (v_item ->> 'amount')::numeric;
      IF v_item_amount >= 100000000 THEN
        RAISE EXCEPTION 'Un ítem supera el rango permitido.';
      END IF;
      v_item_total := v_item_total + v_item_amount;
      IF nullif(v_item ->> 'sourceExpenseId', '') IS NOT NULL THEN
        v_source_id := (v_item ->> 'sourceExpenseId')::uuid;
        IF NOT EXISTS (SELECT 1 FROM public.community_expenses
                       WHERE id=v_source_id AND community_id=p_community_id
                         AND month=p_month) THEN
          RAISE EXCEPTION 'Un ítem apunta a un egreso ajeno al período.';
        END IF;
      END IF;
    END LOOP;
    IF v_item_total <> v_unit_total THEN
      RAISE EXCEPTION 'El desglose no coincide con el cobro de la unidad.';
    END IF;
    v_total := v_total + v_unit_total;
  END LOOP;

  INSERT INTO public.billing_runs
    (community_id,month,status,total_amount,units_count,due_date,
     fallback_equal_split,issued_by,committee_review_id)
  VALUES
    (p_community_id,p_month,'issued',v_total,array_length(v_seen_units,1),
     p_due_date,coalesce(p_fallback_equal_split,false),p_issued_by,
     p_committee_review_id)
  RETURNING id INTO v_run_id;

  FOR v_unit IN SELECT value FROM jsonb_array_elements(p_units) LOOP
    INSERT INTO public.expenses
      (unit_id,community_id,month,amount,status,due_date,billing_run_id)
    VALUES
      (v_unit ->> 'unitId',p_community_id,p_month,
       (v_unit ->> 'total')::numeric,'pending',p_due_date,v_run_id)
    RETURNING id INTO v_expense_id;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_unit -> 'items') LOOP
      INSERT INTO public.expense_items
        (expense_id,source_expense_id,category,label,amount)
      VALUES
        (v_expense_id,nullif(v_item ->> 'sourceExpenseId','')::uuid,
         v_item ->> 'category',v_item ->> 'label',
         (v_item ->> 'amount')::numeric);
    END LOOP;
  END LOOP;

  SELECT coalesce(reserve_fund_rate,0) INTO v_reserve_rate
    FROM public.communities WHERE id=p_community_id;
  IF v_reserve_rate > 0 THEN
    v_reserve_amount := round(v_total * v_reserve_rate / 100);
    IF v_reserve_amount > 0 THEN
      INSERT INTO public.reserve_fund_movements
        (community_id,kind,amount,month,label,billing_run_id,created_by)
      VALUES
        (p_community_id,'contribution',v_reserve_amount,p_month,
         'Aporte del gasto común ' || p_month || ' (' || v_reserve_rate || '%)',
         v_run_id,p_issued_by);
    END IF;
  END IF;
  RETURN jsonb_build_object('status','issued','runId',v_run_id,
    'issuedUnits',array_length(v_seen_units,1),
    'totalCharged',v_total,'reserveContribution',v_reserve_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.issue_billing_run_atomic(uuid,text,date,uuid,boolean,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_billing_run_atomic(uuid,text,date,uuid,boolean,uuid,jsonb)
  TO service_role;

COMMIT;

-- Migration: 20261012024737_finance_atomic_single_charge.sql

-- El cobro puntual del Agent Center y su desglose se confirman juntos.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_unit_expense_atomic(
  p_community_id uuid, p_unit_id uuid, p_month text,
  p_amount numeric, p_due_date date, p_label text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_expense record;
  v_unit_number text;
BEGIN
  IF p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR p_due_date IS NULL THEN
    RAISE EXCEPTION 'Indica un mes y vencimiento válidos.';
  END IF;
  IF p_amount IS NULL OR p_amount <> trunc(p_amount)
     OR p_amount <= 0 OR p_amount >= 100000000 THEN
    RAISE EXCEPTION 'El monto debe ser entero, positivo y estar dentro del rango permitido.';
  END IF;
  IF nullif(trim(p_label),'') IS NULL THEN
    RAISE EXCEPTION 'El cobro necesita una descripción.';
  END IF;
  SELECT number::text INTO v_unit_number FROM public.units
    WHERE id=p_unit_id AND community_id=p_community_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unit_not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.expenses
             WHERE community_id=p_community_id AND unit_id=p_unit_id::text
               AND month=p_month) THEN
    RETURN jsonb_build_object('status','already_charged','unitNumber',v_unit_number);
  END IF;

  INSERT INTO public.expenses
    (unit_id,community_id,month,amount,status,due_date)
  VALUES (p_unit_id::text,p_community_id,p_month,p_amount,'pending',p_due_date)
  RETURNING id,month,amount,status,due_date INTO v_expense;
  INSERT INTO public.expense_items (expense_id,category,label,amount)
  VALUES (v_expense.id,'other',left(trim(p_label),160),p_amount);
  RETURN jsonb_build_object('status','created','unitNumber',v_unit_number,
    'expense',jsonb_build_object('id',v_expense.id,'month',v_expense.month,
      'amount',v_expense.amount,'status',v_expense.status,'due_date',v_expense.due_date));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('status','already_charged','unitNumber',v_unit_number);
END;
$$;
REVOKE ALL ON FUNCTION public.create_unit_expense_atomic(uuid,uuid,text,numeric,date,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_unit_expense_atomic(uuid,uuid,text,numeric,date,text)
  TO service_role;

COMMIT;

-- Informes de transferencia del residente, pendientes de revisión administrativa.
-- Aplicada en producción por 20261002030221_resident_transfer_reports.sql; el
-- código que la usa vive en la rama codex/resident-transfer-review, sin mergear.
create table if not exists public.transfer_reports (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  reported_by uuid not null references public.profiles(id),
  amount numeric(12,2) not null check (amount > 0),
  paid_at date not null,
  reference text not null check (char_length(btrim(reference)) between 4 and 120),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists transfer_reports_active_reference_uniq
  on public.transfer_reports (community_id, unit_id, lower(btrim(reference)))
  where status in ('pending', 'confirmed');
create index if not exists transfer_reports_review_queue_idx
  on public.transfer_reports (community_id, status, created_at desc);
alter table public.transfer_reports enable row level security;
revoke all on public.transfer_reports from anon, authenticated;
grant all on public.transfer_reports to service_role;
alter table public.unit_payments
  add column if not exists transfer_report_id uuid references public.transfer_reports(id) on delete set null;

-- Liquidación legal chilena (20261012160000_payroll_chile_liquidations.sql).
CREATE TABLE IF NOT EXISTS public.payroll_indicators (
  month text PRIMARY KEY CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  "values" jsonb NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.payroll_indicators ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_indicators FROM anon, authenticated;
GRANT ALL ON public.payroll_indicators TO service_role;
-- Las personas existentes quedan en 'fixed': siguen pagándose igual que antes.
ALTER TABLE public.community_employees
  ADD COLUMN IF NOT EXISTS calculation text NOT NULL DEFAULT 'fixed'
    CHECK (calculation IN ('fixed', 'chile')),
  ADD COLUMN IF NOT EXISTS rut text,
  ADD COLUMN IF NOT EXISTS afp text,
  ADD COLUMN IF NOT EXISTS health_system text NOT NULL DEFAULT 'fonasa'
    CHECK (health_system IN ('fonasa', 'isapre')),
  ADD COLUMN IF NOT EXISTS isapre_name text,
  ADD COLUMN IF NOT EXISTS isapre_plan_uf numeric(8,4) CHECK (isapre_plan_uf IS NULL OR isapre_plan_uf > 0),
  ADD COLUMN IF NOT EXISTS contract_type text NOT NULL DEFAULT 'indefinido'
    CHECK (contract_type IN ('indefinido', 'plazo_fijo', 'indefinido_11')),
  ADD COLUMN IF NOT EXISTS gratification boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS taxable_bonus integer NOT NULL DEFAULT 0 CHECK (taxable_bonus >= 0),
  ADD COLUMN IF NOT EXISTS meal_allowance integer NOT NULL DEFAULT 0 CHECK (meal_allowance >= 0),
  ADD COLUMN IF NOT EXISTS transport_allowance integer NOT NULL DEFAULT 0 CHECK (transport_allowance >= 0),
  ADD COLUMN IF NOT EXISTS family_dependents smallint NOT NULL DEFAULT 0 CHECK (family_dependents BETWEEN 0 AND 20),
  ADD COLUMN IF NOT EXISTS hire_date date,
  -- Datos que exige el archivo de 105 campos de Previred.
  ADD COLUMN IF NOT EXISTS first_names text,
  ADD COLUMN IF NOT EXISTS father_last_name text,
  ADD COLUMN IF NOT EXISTS mother_last_name text,
  ADD COLUMN IF NOT EXISTS sex text CHECK (sex IS NULL OR sex IN ('M', 'F')),
  ADD COLUMN IF NOT EXISTS foreign_national boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS isapre_code text CHECK (isapre_code IS NULL OR isapre_code ~ '^\d{2}$'),
  ADD COLUMN IF NOT EXISTS part_time boolean NOT NULL DEFAULT false;

-- Seguro de accidentes del trabajo (Ley 16.744): tasa básica 0,90% + 0,03% Ley SANNA.
-- Cambia por comunidad cuando la mutual asigna cotización adicional.
ALTER TABLE public.communities
  ADD COLUMN IF NOT EXISTS payroll_accident_rate numeric(6,4) NOT NULL DEFAULT 0.0093
    CHECK (payroll_accident_rate >= 0 AND payroll_accident_rate < 0.2),
  -- Códigos Previred: '00' = sin CCAF; mutual '00' = cotiza accidentes al ISL.
  ADD COLUMN IF NOT EXISTS payroll_ccaf_code text NOT NULL DEFAULT '00'
    CHECK (payroll_ccaf_code IN ('00', '01', '02', '03', '04')),
  ADD COLUMN IF NOT EXISTS payroll_mutual_code text NOT NULL DEFAULT '00'
    CHECK (payroll_mutual_code IN ('00', '01', '02', '03'));
ALTER TABLE public.payroll_lines
  ADD COLUMN IF NOT EXISTS gross_amount integer,
  ADD COLUMN IF NOT EXISTS net_amount integer,
  ADD COLUMN IF NOT EXISTS breakdown jsonb;
ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS indicators_month text;

-- Citófono digital (20261012170000_digital_intercom.sql).
CREATE TABLE IF NOT EXISTS public.intercom_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  visitor_name text NOT NULL CHECK (char_length(btrim(visitor_name)) BETWEEN 2 AND 120),
  visit_kind text NOT NULL DEFAULT 'visit' CHECK (visit_kind IN ('visit', 'delivery', 'service', 'other')),
  note text CHECK (note IS NULL OR char_length(note) <= 200),
  status text NOT NULL DEFAULT 'ringing'
    CHECK (status IN ('ringing', 'approved', 'rejected', 'cancelled', 'expired', 'admitted')),
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  answered_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  answered_at timestamptz,
  expires_at timestamptz NOT NULL,
  visitor_log_id uuid REFERENCES public.visitor_logs(id) ON DELETE SET NULL,
  gate_status text CHECK (gate_status IS NULL OR gate_status IN ('opened', 'failed', 'not_configured')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intercom_calls_community_recent_idx
  ON public.intercom_calls (community_id, created_at DESC);
CREATE INDEX IF NOT EXISTS intercom_calls_unit_ringing_idx
  ON public.intercom_calls (unit_id) WHERE status = 'ringing';
ALTER TABLE public.intercom_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.intercom_calls FROM anon, authenticated;
GRANT ALL ON public.intercom_calls TO service_role;

-- Portón o barrera: cualquier controlador que reciba un POST firmado (HMAC
-- SHA-256) puede abrir al aprobar una visita. El secreto nunca vuelve al cliente.
ALTER TABLE public.communities
  ADD COLUMN IF NOT EXISTS access_webhook_url text
    CHECK (access_webhook_url IS NULL OR access_webhook_url ~ '^https://'),
  ADD COLUMN IF NOT EXISTS access_webhook_secret text;

-- API pública y portal del fiscalizador (20261013010000_public_api_and_oversight.sql).
CREATE TABLE IF NOT EXISTS public.community_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL CHECK (
    cardinality(scopes) > 0 AND scopes <@ ARRAY['units', 'finance', 'access']::text[]
  ),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS community_api_keys_community_idx
  ON public.community_api_keys (community_id, created_at DESC);
ALTER TABLE public.community_api_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.community_api_keys FROM anon, authenticated;
GRANT ALL ON public.community_api_keys TO service_role;

-- Enlace de solo lectura para un fiscalizador, auditor o comité de vigilancia.
CREATE TABLE IF NOT EXISTS public.oversight_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 120),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  view_count integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS oversight_links_community_idx
  ON public.oversight_links (community_id, created_at DESC);
ALTER TABLE public.oversight_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.oversight_links FROM anon, authenticated;
GRANT ALL ON public.oversight_links TO service_role;

-- Facturación electrónica (20261013020000_electronic_invoicing.sql).
CREATE TABLE IF NOT EXISTS public.invoicing_settings (
  community_id uuid PRIMARY KEY REFERENCES public.communities(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'openfactura' CHECK (provider IN ('openfactura')),
  environment text NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'production')),
  api_key_sealed text NOT NULL,
  api_key_hint text NOT NULL,
  emitter jsonb NOT NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.invoicing_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoicing_settings FROM anon, authenticated;
GRANT ALL ON public.invoicing_settings TO service_role;

CREATE TABLE IF NOT EXISTS public.tax_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  dte_type smallint NOT NULL CHECK (dte_type IN (33, 34)),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'issued', 'failed')),
  folio integer,
  provider_token text,
  receiver jsonb NOT NULL,
  items jsonb NOT NULL,
  net_amount integer NOT NULL DEFAULT 0 CHECK (net_amount >= 0),
  exempt_amount integer NOT NULL DEFAULT 0 CHECK (exempt_amount >= 0),
  tax_amount integer NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount integer NOT NULL CHECK (total_amount > 0),
  issue_date date NOT NULL,
  pdf_path text,
  warnings jsonb,
  error text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tax_documents_community_idx
  ON public.tax_documents (community_id, created_at DESC);
ALTER TABLE public.tax_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tax_documents FROM anon, authenticated;
GRANT ALL ON public.tax_documents TO service_role;

-- Libro de cobros de estacionamientos (20261013160000_parking_charges_ledger.sql).
-- Un cobro por reserva; por defecto se carga como unit_charges (kind 'service')
-- en la cuenta de la unidad del residente. Triggers y RPCs en la migración.
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS parking_billing_method text NOT NULL DEFAULT 'common_expenses'
  CHECK (parking_billing_method IN ('common_expenses', 'haulmer'));
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS parking_free_cancellation_hours integer NOT NULL DEFAULT 2
  CHECK (parking_free_cancellation_hours BETWEEN 0 AND 168);
ALTER TABLE public.parking_bookings ADD COLUMN IF NOT EXISTS cancelled_by_party text
  CHECK (cancelled_by_party IS NULL OR cancelled_by_party IN ('driver', 'owner', 'admin', 'system'));

CREATE TABLE IF NOT EXISTS public.parking_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL UNIQUE REFERENCES public.parking_bookings(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.parking_drivers(id) ON DELETE CASCADE,
  payer_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'CLP' CHECK (currency = 'CLP'),
  method text NOT NULL CHECK (method IN ('common_expenses', 'haulmer', 'none')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'charged', 'paid', 'failed', 'voided', 'refunded')),
  unit_charge_id uuid UNIQUE REFERENCES public.unit_charges(id) ON DELETE SET NULL,
  provider_reference text,
  payment_url text,
  failure_reason text,
  needs_review boolean NOT NULL DEFAULT false,
  charged_at timestamptz,
  paid_at timestamptz,
  voided_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parking_charges_community_status_idx
  ON public.parking_charges (community_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS parking_charges_driver_idx ON public.parking_charges (driver_id);
CREATE INDEX IF NOT EXISTS parking_charges_review_idx ON public.parking_charges (community_id) WHERE needs_review;
ALTER TABLE public.parking_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parking_charges FROM anon, authenticated;
GRANT SELECT ON public.parking_charges TO authenticated;
GRANT ALL ON public.parking_charges TO service_role;

CREATE TABLE IF NOT EXISTS public.parking_charge_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  charge_id uuid NOT NULL REFERENCES public.parking_charges(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 3 AND 60),
  from_status text,
  to_status text,
  amount integer,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS parking_charge_events_charge_idx ON public.parking_charge_events (charge_id, seq);
CREATE INDEX IF NOT EXISTS parking_charge_events_community_idx ON public.parking_charge_events (community_id, created_at DESC);
ALTER TABLE public.parking_charge_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parking_charge_events FROM anon, authenticated;
GRANT SELECT ON public.parking_charge_events TO authenticated;
GRANT SELECT, INSERT ON public.parking_charge_events TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS idx_unit_charges_parking_booking_once
  ON public.unit_charges (notes)
  WHERE notes LIKE 'parking_booking:%' AND status <> 'cancelled';

-- Liquidación al dueño de los arriendos (20261015060000_parking_owner_payouts.sql).
-- Una liquidación por cobro pagado; bruto = comisión + neto. Destino elegido por
-- el dueño (transferencia, abono a GC o donación al fondo de reserva) y congelado.
-- Triggers, RPCs y el asiento 2400 del abono están en la migración.
ALTER TABLE public.communities DROP CONSTRAINT IF EXISTS communities_parking_commission_range;
ALTER TABLE public.communities ADD CONSTRAINT communities_parking_commission_range
  CHECK (parking_commission_percent >= 0 AND parking_commission_percent <= 100);

CREATE TABLE IF NOT EXISTS public.parking_owner_payout_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  destination text CHECK (destination IS NULL OR destination IN ('bank_transfer', 'common_expenses_credit', 'reserve_fund_donation')),
  credit_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  bank_name text,
  bank_account_type text CHECK (bank_account_type IS NULL OR bank_account_type IN ('corriente', 'vista', 'ahorro')),
  bank_account_number text,
  holder_rut text,
  holder_name text,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, profile_id)
);
ALTER TABLE public.parking_owner_payout_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parking_owner_payout_settings FROM anon, authenticated;
GRANT SELECT ON public.parking_owner_payout_settings TO authenticated;

CREATE TABLE IF NOT EXISTS public.parking_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  charge_id uuid NOT NULL UNIQUE REFERENCES public.parking_charges(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL REFERENCES public.parking_bookings(id) ON DELETE CASCADE,
  spot_id uuid REFERENCES public.parking_spots(id) ON DELETE SET NULL,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  gross_amount integer NOT NULL CHECK (gross_amount > 0),
  commission_percent numeric(5, 2),
  commission_source text NOT NULL CHECK (commission_source IN ('booking', 'community_rate')),
  commission_amount integer NOT NULL CHECK (commission_amount >= 0),
  net_amount integer NOT NULL CHECK (net_amount >= 0),
  currency text NOT NULL DEFAULT 'CLP' CHECK (currency = 'CLP'),
  destination text NOT NULL CHECK (destination IN ('bank_transfer', 'common_expenses_credit', 'reserve_fund_donation')),
  destination_source text NOT NULL CHECK (destination_source IN ('owner_choice', 'default_bank', 'default_credit')),
  bank_snapshot jsonb,
  credit_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'on_hold', 'paid', 'credited', 'donated', 'retained', 'cancelled')),
  needs_review boolean NOT NULL DEFAULT false,
  review_reason text,
  unit_payment_id uuid UNIQUE REFERENCES public.unit_payments(id) ON DELETE SET NULL,
  reserve_fund_movement_id uuid UNIQUE REFERENCES public.reserve_fund_movements(id) ON DELETE SET NULL,
  paid_on date,
  payment_reference text,
  payment_note text,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  settled_at timestamptz,
  settled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  credit_reconciled_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (gross_amount = commission_amount + net_amount)
);
ALTER TABLE public.parking_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parking_payouts FROM anon, authenticated;
GRANT SELECT ON public.parking_payouts TO authenticated;

CREATE TABLE IF NOT EXISTS public.parking_payout_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  payout_id uuid NOT NULL REFERENCES public.parking_payouts(id) ON DELETE CASCADE,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  from_status text,
  to_status text,
  amount integer,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.parking_payout_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parking_payout_events FROM anon, authenticated;
GRANT SELECT ON public.parking_payout_events TO authenticated;

-- Monthly finance close: the snapshot and its operation event commit together.
CREATE TABLE IF NOT EXISTS public.finance_period_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  opening_cash bigint NOT NULL CHECK (opening_cash >= 0),
  statements jsonb NOT NULL,
  closed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, month)
);
CREATE INDEX IF NOT EXISTS finance_period_closures_latest
  ON public.finance_period_closures(community_id, month DESC);
ALTER TABLE public.finance_period_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_period_closures FROM anon, authenticated;
REVOKE ALL ON public.finance_period_closures FROM service_role;
GRANT SELECT, INSERT ON public.finance_period_closures TO service_role;

CREATE OR REPLACE FUNCTION public.audit_finance_period_closure()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  INSERT INTO public.operation_events (
    community_id, actor_id, actor_role, action, entity_type, entity_id,
    severity, status, summary, metadata
  ) VALUES (
    NEW.community_id, NEW.closed_by, 'admin', 'finance.period_snapshot_saved',
    'finance_period_closure', NEW.month, 'info', 'success',
    'Corte financiero ' || NEW.month || ' guardado',
    jsonb_build_object(
      'month', NEW.month,
      'openingCash', NEW.opening_cash,
      'totalIncome', NEW.statements #> '{income,totalIncome}',
      'totalExpenses', NEW.statements #> '{income,totalExpenses}'
    )
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_finance_period_closure() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_finance_period_closure() TO service_role;
DROP TRIGGER IF EXISTS finance_period_closure_audit ON public.finance_period_closures;
CREATE TRIGGER finance_period_closure_audit
  AFTER INSERT ON public.finance_period_closures
  FOR EACH ROW EXECUTE FUNCTION public.audit_finance_period_closure();

-- Tablas que existían en producción sin declarar aquí (asambleas Ley 21.442, digest
-- semanal del comité, cotizaciones de mantención). Generadas desde el catálogo de la
-- base el 2026-11-10, al reparar el historial de migraciones.

CREATE TABLE IF NOT EXISTS public.assemblies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    community_id uuid NOT NULL,
    title text NOT NULL,
    session_type text NOT NULL,
    modality text NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    video_url text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    citation_text text DEFAULT ''::text NOT NULL,
    citation_source text,
    cited_at timestamp with time zone,
    citation_date date,
    request_received_on date,
    request_rights_share numeric,
    secretary_profile_id uuid,
    notary_required boolean DEFAULT false NOT NULL,
    notary_name text DEFAULT ''::text NOT NULL,
    rights_method text,
    rights_snapshot jsonb,
    rights_total numeric,
    started_at timestamp with time zone,
    closed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assemblies_citation_source_check CHECK ((citation_source = ANY (ARRAY['ai'::text, 'fallback'::text, 'manual'::text]))),
    CONSTRAINT assemblies_citation_text_check CHECK ((char_length(citation_text) <= 12000)),
    CONSTRAINT assemblies_cited_has_text CHECK (((status = ANY (ARRAY['draft'::text, 'cancelled'::text])) OR ((cited_at IS NOT NULL) AND (char_length(citation_text) > 0)))),
    CONSTRAINT assemblies_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assemblies_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assemblies_link_for_online CHECK (((status = ANY (ARRAY['draft'::text, 'cancelled'::text])) OR (modality = 'in_person'::text) OR (char_length(video_url) > 0))),
    CONSTRAINT assemblies_location_check CHECK ((char_length(location) <= 300)),
    CONSTRAINT assemblies_modality_check CHECK ((modality = ANY (ARRAY['in_person'::text, 'remote'::text, 'hybrid'::text]))),
    CONSTRAINT assemblies_notary_name_check CHECK ((char_length(notary_name) <= 160)),
    CONSTRAINT assemblies_pkey PRIMARY KEY (id),
    CONSTRAINT assemblies_request_rights_share_check CHECK (((request_rights_share IS NULL) OR ((request_rights_share >= (0)::numeric) AND (request_rights_share <= (1)::numeric)))),
    CONSTRAINT assemblies_rights_method_check CHECK ((rights_method = ANY (ARRAY['share'::text, 'equal'::text]))),
    CONSTRAINT assemblies_secretary_profile_id_fkey FOREIGN KEY (secretary_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assemblies_session_type_check CHECK ((session_type = ANY (ARRAY['ordinary'::text, 'extraordinary'::text, 'reinforced'::text]))),
    CONSTRAINT assemblies_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'cited'::text, 'in_progress'::text, 'closed'::text, 'minutes_signed'::text, 'cancelled'::text]))),
    CONSTRAINT assemblies_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 160))),
    CONSTRAINT assemblies_video_url_check CHECK ((char_length(video_url) <= 500))
);

CREATE TABLE IF NOT EXISTS public.assembly_agenda_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    "position" integer NOT NULL,
    matter_code text NOT NULL,
    title text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    quorum_class text NOT NULL,
    requires_notary boolean DEFAULT false NOT NULL,
    voting_status text DEFAULT 'pending'::text NOT NULL,
    opened_at timestamp with time zone,
    closed_at timestamp with time zone,
    outcome text,
    result jsonb,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_agenda_items_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_agenda_items_closed_has_result CHECK (((voting_status <> 'closed'::text) OR ((outcome IS NOT NULL) AND (result IS NOT NULL)))),
    CONSTRAINT assembly_agenda_items_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_agenda_items_description_check CHECK ((char_length(description) <= 2000)),
    CONSTRAINT assembly_agenda_items_matter_code_check CHECK (((char_length(matter_code) >= 3) AND (char_length(matter_code) <= 60))),
    CONSTRAINT assembly_agenda_items_notes_check CHECK ((char_length(notes) <= 2000)),
    CONSTRAINT assembly_agenda_items_outcome_check CHECK ((outcome = ANY (ARRAY['approved'::text, 'rejected'::text, 'no_quorum'::text]))),
    CONSTRAINT assembly_agenda_items_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_agenda_items_position UNIQUE (assembly_id, "position"),
    CONSTRAINT assembly_agenda_items_position_check CHECK ((("position" >= 1) AND ("position" <= 50))),
    CONSTRAINT assembly_agenda_items_quorum_class_check CHECK ((quorum_class = ANY (ARRAY['ordinary'::text, 'absolute'::text, 'reinforced'::text]))),
    CONSTRAINT assembly_agenda_items_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 200))),
    CONSTRAINT assembly_agenda_items_voting_status_check CHECK ((voting_status = ANY (ARRAY['pending'::text, 'open'::text, 'closed'::text])))
);

CREATE TABLE IF NOT EXISTS public.assembly_attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    unit_label text DEFAULT ''::text NOT NULL,
    weight numeric DEFAULT 0 NOT NULL,
    attendee_profile_id uuid,
    attendee_name text DEFAULT ''::text NOT NULL,
    capacity text DEFAULT 'owner'::text NOT NULL,
    proxy_id uuid,
    mode text DEFAULT 'in_person'::text NOT NULL,
    status text DEFAULT 'confirmed'::text NOT NULL,
    rsvp_at timestamp with time zone,
    checked_in_at timestamp with time zone,
    identity_verified_at timestamp with time zone,
    identity_verified_by uuid,
    left_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_attendance_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_attendance_attendee_name_check CHECK ((char_length(attendee_name) <= 160)),
    CONSTRAINT assembly_attendance_attendee_profile_id_fkey FOREIGN KEY (attendee_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_attendance_capacity_check CHECK ((capacity = ANY (ARRAY['owner'::text, 'proxy'::text, 'occupant'::text]))),
    CONSTRAINT assembly_attendance_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_attendance_identity_verified_by_fkey FOREIGN KEY (identity_verified_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_attendance_mode_check CHECK ((mode = ANY (ARRAY['in_person'::text, 'remote'::text]))),
    CONSTRAINT assembly_attendance_one_per_unit UNIQUE (assembly_id, unit_id),
    CONSTRAINT assembly_attendance_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_attendance_proxy_id_fkey FOREIGN KEY (proxy_id) REFERENCES assembly_proxies(id) ON DELETE SET NULL,
    CONSTRAINT assembly_attendance_proxy_needs_poder CHECK (((capacity <> 'proxy'::text) OR (proxy_id IS NOT NULL))),
    CONSTRAINT assembly_attendance_status_check CHECK ((status = ANY (ARRAY['confirmed'::text, 'present'::text, 'left'::text]))),
    CONSTRAINT assembly_attendance_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE,
    CONSTRAINT assembly_attendance_verified_by CHECK (((identity_verified_at IS NULL) OR (identity_verified_by IS NOT NULL))),
    CONSTRAINT assembly_attendance_weight_check CHECK ((weight >= (0)::numeric))
);

CREATE TABLE IF NOT EXISTS public.assembly_eligibility_certificates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    cutoff_date date NOT NULL,
    rights_method text NOT NULL,
    total_units integer NOT NULL,
    eligible_units integer NOT NULL,
    total_rights numeric NOT NULL,
    eligible_rights numeric NOT NULL,
    status text DEFAULT 'current'::text NOT NULL,
    issued_by uuid,
    issued_by_name text DEFAULT ''::text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    legal_basis text DEFAULT 'Ley 21.442, arts. 2 N°13, 6 y 15; DS 7 de 2025, arts. 9 y 14'::text NOT NULL,
    CONSTRAINT assembly_eligibility_certificates_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_certificates_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_certificates_eligible_rights_check CHECK ((eligible_rights >= (0)::numeric)),
    CONSTRAINT assembly_eligibility_certificates_eligible_units_check CHECK ((eligible_units >= 0)),
    CONSTRAINT assembly_eligibility_certificates_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_eligibility_certificates_issued_by_name_check CHECK ((char_length(issued_by_name) <= 160)),
    CONSTRAINT assembly_eligibility_certificates_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_eligibility_certificates_rights_method_check CHECK ((rights_method = ANY (ARRAY['share'::text, 'equal'::text]))),
    CONSTRAINT assembly_eligibility_certificates_status_check CHECK ((status = ANY (ARRAY['current'::text, 'superseded'::text]))),
    CONSTRAINT assembly_eligibility_certificates_total_rights_check CHECK ((total_rights >= (0)::numeric)),
    CONSTRAINT assembly_eligibility_certificates_total_units_check CHECK ((total_units >= 0)),
    CONSTRAINT assembly_eligibility_counts CHECK (((eligible_units <= total_units) AND (eligible_rights <= total_rights))),
    CONSTRAINT assembly_eligibility_superseded CHECK (((status = 'superseded'::text) = (superseded_at IS NOT NULL)))
);

CREATE TABLE IF NOT EXISTS public.assembly_eligibility_units (
    certificate_id uuid NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    eligible boolean NOT NULL,
    basis text NOT NULL,
    weight numeric DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_eligibility_units_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_units_basis CHECK ((eligible = (basis = ANY (ARRAY['up_to_date'::text, 'agreement'::text])))),
    CONSTRAINT assembly_eligibility_units_basis_check CHECK ((basis = ANY (ARRAY['up_to_date'::text, 'agreement'::text, 'overdue'::text, 'agreement_lapsed'::text, 'other_unit'::text]))),
    CONSTRAINT assembly_eligibility_units_certificate_id_fkey FOREIGN KEY (certificate_id) REFERENCES assembly_eligibility_certificates(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_units_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_units_pkey PRIMARY KEY (certificate_id, unit_id),
    CONSTRAINT assembly_eligibility_units_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE,
    CONSTRAINT assembly_eligibility_units_weight_check CHECK ((weight >= (0)::numeric))
);

CREATE TABLE IF NOT EXISTS public.assembly_minutes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    content text NOT NULL,
    generated_content text NOT NULL,
    source text DEFAULT 'fallback'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    due_on date NOT NULL,
    signers text DEFAULT ''::text NOT NULL,
    signed_at timestamp with time zone,
    signed_by uuid,
    edited_by uuid,
    edited_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_minutes_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_minutes_assembly_id_key UNIQUE (assembly_id),
    CONSTRAINT assembly_minutes_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_minutes_content_check CHECK (((char_length(content) >= 1) AND (char_length(content) <= 40000))),
    CONSTRAINT assembly_minutes_edited_by_fkey FOREIGN KEY (edited_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_minutes_generated_content_check CHECK (((char_length(generated_content) >= 1) AND (char_length(generated_content) <= 40000))),
    CONSTRAINT assembly_minutes_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_minutes_signed CHECK (((status <> 'signed'::text) OR ((signed_at IS NOT NULL) AND (signed_by IS NOT NULL) AND (char_length(signers) > 0)))),
    CONSTRAINT assembly_minutes_signed_by_fkey FOREIGN KEY (signed_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_minutes_signers_check CHECK ((char_length(signers) <= 1000)),
    CONSTRAINT assembly_minutes_source_check CHECK ((source = ANY (ARRAY['ai'::text, 'fallback'::text, 'manual'::text]))),
    CONSTRAINT assembly_minutes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'signed'::text])))
);

CREATE TABLE IF NOT EXISTS public.assembly_proxies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    community_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    kind text DEFAULT 'proxy'::text NOT NULL,
    grantor_profile_id uuid,
    proxy_profile_id uuid,
    proxy_name text DEFAULT ''::text NOT NULL,
    covers_reinforced boolean DEFAULT false NOT NULL,
    document_note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_proxies_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_proxies_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_proxies_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_proxies_document_note_check CHECK ((char_length(document_note) <= 500)),
    CONSTRAINT assembly_proxies_grantor_profile_id_fkey FOREIGN KEY (grantor_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_proxies_has_representative CHECK (((kind = 'occupant_opt_out'::text) OR (proxy_profile_id IS NOT NULL) OR (char_length(proxy_name) > 0))),
    CONSTRAINT assembly_proxies_kind_check CHECK ((kind = ANY (ARRAY['proxy'::text, 'occupant_authorization'::text, 'occupant_opt_out'::text]))),
    CONSTRAINT assembly_proxies_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_proxies_proxy_name_check CHECK ((char_length(proxy_name) <= 160)),
    CONSTRAINT assembly_proxies_proxy_profile_id_fkey FOREIGN KEY (proxy_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_proxies_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_proxies_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text, 'revoked'::text]))),
    CONSTRAINT assembly_proxies_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.assembly_votes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assembly_id uuid NOT NULL,
    agenda_item_id uuid NOT NULL,
    community_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    attendance_id uuid NOT NULL,
    choice text NOT NULL,
    weight numeric NOT NULL,
    mode text NOT NULL,
    cast_by_profile_id uuid,
    recorded_by_profile_id uuid,
    identity_verified_at timestamp with time zone,
    identity_verified_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assembly_votes_agenda_item_id_fkey FOREIGN KEY (agenda_item_id) REFERENCES assembly_agenda_items(id) ON DELETE CASCADE,
    CONSTRAINT assembly_votes_assembly_id_fkey FOREIGN KEY (assembly_id) REFERENCES assemblies(id) ON DELETE CASCADE,
    CONSTRAINT assembly_votes_attendance_id_fkey FOREIGN KEY (attendance_id) REFERENCES assembly_attendance(id) ON DELETE CASCADE,
    CONSTRAINT assembly_votes_cast_by_profile_id_fkey FOREIGN KEY (cast_by_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_votes_choice_check CHECK ((choice = ANY (ARRAY['yes'::text, 'no'::text, 'abstain'::text]))),
    CONSTRAINT assembly_votes_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT assembly_votes_identity_verified_by_fkey FOREIGN KEY (identity_verified_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_votes_mode_check CHECK ((mode = ANY (ARRAY['in_person'::text, 'remote'::text]))),
    CONSTRAINT assembly_votes_one_per_unit UNIQUE (agenda_item_id, unit_id),
    CONSTRAINT assembly_votes_pkey PRIMARY KEY (id),
    CONSTRAINT assembly_votes_recorded_by_profile_id_fkey FOREIGN KEY (recorded_by_profile_id) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT assembly_votes_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE,
    CONSTRAINT assembly_votes_weight_check CHECK ((weight >= (0)::numeric))
);

CREATE TABLE IF NOT EXISTS public.committee_digests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    community_id uuid NOT NULL,
    week_start date NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    audience text DEFAULT 'committee'::text NOT NULL,
    source text DEFAULT 'fallback'::text NOT NULL,
    content text NOT NULL,
    generated_content text NOT NULL,
    metrics jsonb DEFAULT '{}'::jsonb NOT NULL,
    proposal_id uuid,
    generated_by uuid,
    edited_by uuid,
    edited_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT committee_digests_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT committee_digests_audience_check CHECK ((audience = ANY (ARRAY['committee'::text, 'admins'::text]))),
    CONSTRAINT committee_digests_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT committee_digests_content_check CHECK (((char_length(content) >= 1) AND (char_length(content) <= 6000))),
    CONSTRAINT committee_digests_edited_by_fkey FOREIGN KEY (edited_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT committee_digests_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT committee_digests_generated_content_check CHECK (((char_length(generated_content) >= 1) AND (char_length(generated_content) <= 6000))),
    CONSTRAINT committee_digests_one_per_week UNIQUE (community_id, week_start),
    CONSTRAINT committee_digests_period CHECK ((period_end >= period_start)),
    CONSTRAINT committee_digests_pkey PRIMARY KEY (id),
    CONSTRAINT committee_digests_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES agent_tool_calls(id) ON DELETE SET NULL,
    CONSTRAINT committee_digests_published_approved CHECK (((status <> 'published'::text) OR ((approved_at IS NOT NULL) AND (approved_by IS NOT NULL)))),
    CONSTRAINT committee_digests_source_check CHECK ((source = ANY (ARRAY['ai'::text, 'fallback'::text]))),
    CONSTRAINT committee_digests_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'discarded'::text]))),
    CONSTRAINT committee_digests_week_is_monday CHECK ((EXTRACT(isodow FROM week_start) = (1)::numeric))
);

CREATE TABLE IF NOT EXISTS public.maintenance_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    community_id uuid NOT NULL,
    task_id uuid,
    service_request_id uuid,
    provider_id uuid NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    amount numeric,
    valid_until date,
    notes text,
    decision_note text,
    requested_by uuid,
    decided_by uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    received_at timestamp with time zone,
    decided_at timestamp with time zone,
    CONSTRAINT maintenance_quotes_amount_check CHECK (((amount IS NULL) OR (amount >= (0)::numeric))),
    CONSTRAINT maintenance_quotes_amount_when_received CHECK (((status <> ALL (ARRAY['received'::text, 'selected'::text])) OR (amount IS NOT NULL))),
    CONSTRAINT maintenance_quotes_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT maintenance_quotes_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT maintenance_quotes_one_target CHECK ((num_nonnulls(task_id, service_request_id) = 1)),
    CONSTRAINT maintenance_quotes_pkey PRIMARY KEY (id),
    CONSTRAINT maintenance_quotes_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES service_providers(id) ON DELETE RESTRICT,
    CONSTRAINT maintenance_quotes_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES profiles(id) ON DELETE SET NULL,
    CONSTRAINT maintenance_quotes_service_request_id_fkey FOREIGN KEY (service_request_id) REFERENCES service_requests(id) ON DELETE CASCADE,
    CONSTRAINT maintenance_quotes_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'received'::text, 'selected'::text, 'rejected'::text]))),
    CONSTRAINT maintenance_quotes_task_id_fkey FOREIGN KEY (task_id) REFERENCES maintenance_tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.unit_rights_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    community_id uuid NOT NULL,
    method text NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    source_note text DEFAULT ''::text NOT NULL,
    previous_values jsonb DEFAULT '[]'::jsonb NOT NULL,
    new_values jsonb DEFAULT '[]'::jsonb NOT NULL,
    total_permille numeric,
    units_count integer DEFAULT 0 NOT NULL,
    saved_by uuid,
    saved_by_name text DEFAULT ''::text NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT unit_rights_revisions_community_id_fkey FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    CONSTRAINT unit_rights_revisions_method_check CHECK ((method = ANY (ARRAY['manual'::text, 'csv'::text, 'expense_prorate'::text, 'verify'::text, 'direct'::text, 'onboarding'::text]))),
    CONSTRAINT unit_rights_revisions_pkey PRIMARY KEY (id),
    CONSTRAINT unit_rights_revisions_saved_by_name_check CHECK ((char_length(saved_by_name) <= 160)),
    CONSTRAINT unit_rights_revisions_source_note_check CHECK ((char_length(source_note) <= 500)),
    CONSTRAINT unit_rights_revisions_verified_has_source CHECK (((NOT verified) OR (char_length(btrim(source_note)) > 0)))
);

-- Bodegas: arriendo mensual entre vecinos (migración 20261110200000_storage_rentals).

CREATE TABLE IF NOT EXISTS public.storage_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  floor_level TEXT NOT NULL DEFAULT '',
  area_m2 NUMERIC(6,2),
  monthly_rate INTEGER NOT NULL,
  min_months INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT storage_units_label_check CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
  CONSTRAINT storage_units_description_check CHECK (char_length(description) <= 500),
  CONSTRAINT storage_units_floor_level_check CHECK (char_length(floor_level) <= 20),
  CONSTRAINT storage_units_area_check CHECK (area_m2 IS NULL OR (area_m2 > 0 AND area_m2 <= 200)),
  CONSTRAINT storage_units_monthly_rate_check CHECK (monthly_rate > 0 AND monthly_rate <= 2000000),
  CONSTRAINT storage_units_min_months_check CHECK (min_months BETWEEN 1 AND 24),
  CONSTRAINT storage_units_status_check CHECK (status IN ('pending_approval', 'published', 'paused', 'rejected'))
);

CREATE TABLE IF NOT EXISTS public.storage_rentals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  storage_id UUID NOT NULL REFERENCES public.storage_units(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_unit_id UUID NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  starts_on DATE NOT NULL,
  months INTEGER NOT NULL,
  ends_on DATE NOT NULL,
  monthly_rate INTEGER NOT NULL,
  total_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  cancelled_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT storage_rentals_months_check CHECK (months BETWEEN 1 AND 24),
  CONSTRAINT storage_rentals_range_valid CHECK (ends_on > starts_on),
  CONSTRAINT storage_rentals_amount_check CHECK (monthly_rate > 0 AND total_amount = monthly_rate * months),
  CONSTRAINT storage_rentals_status_check CHECK (status IN ('active', 'cancelled', 'completed')),
  CONSTRAINT storage_rentals_cancel_reason_check CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 300),
  CONSTRAINT storage_rentals_no_overlap EXCLUDE USING gist (
    storage_id WITH =,
    daterange(starts_on, ends_on, '[)') WITH &&
  ) WHERE (status = 'active')
);

CREATE TABLE IF NOT EXISTS public.storage_rental_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  rental_id UUID NOT NULL REFERENCES public.storage_rentals(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  amount INTEGER NOT NULL,
  unit_charge_id UUID NOT NULL REFERENCES public.unit_charges(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT storage_rental_charges_period_check CHECK (period ~ '^\d{4}-\d{2}$'),
  CONSTRAINT storage_rental_charges_amount_check CHECK (amount > 0),
  CONSTRAINT storage_rental_charges_unique_period UNIQUE (rental_id, period)
);

-- Convenios comunitarios (migración 20261111120000_community_deals).

CREATE TABLE IF NOT EXISTS public.community_deals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'proposed',
  interest_goal INTEGER,
  needs_assembly BOOLEAN NOT NULL DEFAULT FALSE,
  assembly_note TEXT NOT NULL DEFAULT '',
  reference_price INTEGER,
  deal_price INTEGER,
  price_unit TEXT NOT NULL DEFAULT 'unit_month',
  selected_quote_id UUID,
  terms TEXT NOT NULL DEFAULT '',
  schedule TEXT NOT NULL DEFAULT '',
  starts_on DATE,
  ends_on DATE,
  review_note TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT community_deals_title_check CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  CONSTRAINT community_deals_kind_check CHECK (kind IN ('vendor_visit', 'bulk_service', 'space_income')),
  CONSTRAINT community_deals_description_check CHECK (char_length(description) <= 2000),
  CONSTRAINT community_deals_status_check CHECK (status IN ('proposed', 'gauging', 'quoting', 'active', 'closed', 'rejected')),
  CONSTRAINT community_deals_interest_goal_check CHECK (interest_goal IS NULL OR interest_goal BETWEEN 1 AND 5000),
  CONSTRAINT community_deals_assembly_note_check CHECK (char_length(assembly_note) <= 1000),
  CONSTRAINT community_deals_prices_check CHECK (
    (reference_price IS NULL OR reference_price >= 0) AND (deal_price IS NULL OR deal_price >= 0)
  ),
  CONSTRAINT community_deals_price_unit_check CHECK (price_unit IN ('unit_month', 'unit_once', 'community_month', 'discount_percent')),
  CONSTRAINT community_deals_terms_check CHECK (char_length(terms) <= 3000 AND char_length(schedule) <= 300),
  CONSTRAINT community_deals_dates_check CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS public.community_deal_interests (
  deal_id UUID NOT NULL REFERENCES public.community_deals(id) ON DELETE CASCADE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (deal_id, user_id),
  CONSTRAINT community_deal_interests_note_check CHECK (char_length(note) <= 300)
);

CREATE TABLE IF NOT EXISTS public.community_deal_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL REFERENCES public.community_deals(id) ON DELETE CASCADE,
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  provider_name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  offer TEXT NOT NULL DEFAULT '',
  price INTEGER,
  price_unit TEXT NOT NULL DEFAULT 'unit_month',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT community_deal_quotes_provider_check CHECK (char_length(btrim(provider_name)) BETWEEN 2 AND 120),
  CONSTRAINT community_deal_quotes_text_check CHECK (char_length(contact) <= 200 AND char_length(offer) <= 2000),
  CONSTRAINT community_deal_quotes_price_check CHECK (price IS NULL OR price >= 0),
  CONSTRAINT community_deal_quotes_price_unit_check CHECK (price_unit IN ('unit_month', 'unit_once', 'community_month', 'discount_percent'))
);

-- Portal del maestro externo (migración 20261113120000_service_provider_portal).

CREATE TABLE IF NOT EXISTS public.service_provider_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE,
  provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  use_count INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT service_provider_links_expiry_check CHECK (expires_at > created_at)
);

-- Fotos de trabajos del maestro: visibles para quien ve al proveedor.
CREATE TABLE IF NOT EXISTS public.service_provider_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  url TEXT NOT NULL,
  caption TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Invitaciones entre vecinos por WhatsApp (/unirse/<código>): solo del servidor.
CREATE TABLE IF NOT EXISTS public.neighbor_invites (
  code TEXT PRIMARY KEY CHECK (code ~ '^[A-Z2-9]{8}$'),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  inviter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  uses INTEGER NOT NULL DEFAULT 0,
  UNIQUE (community_id, inviter_id)
);

-- Documentos del maestro (antecedentes, cédula): solo del servidor.
CREATE TABLE IF NOT EXISTS public.service_provider_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('background_certificate', 'identity')),
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  auto_check JSONB NOT NULL DEFAULT '{}'::jsonb,
  issued_on DATE,
  review_note TEXT,
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  uploaded_via TEXT NOT NULL DEFAULT 'app',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- =====================================================================
-- CANCELAR ESTACIONAMIENTO Y BODEGA (interfaz y CoCo)
-- Migración: 20261116120000_coco_cancel_parking_storage.sql
-- La lógica vive en <dominio>_cancel_as(p_user_id, ...). Las funciones de la
-- interfaz pasan auth.uid(); las coco_* (solo service_role) pasan el perfil
-- autenticado de CoCo. Ver docs en la migración.
-- =====================================================================
-- ── Estacionamiento ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.parking_cancel_as(
  p_user_id UUID,
  p_booking_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.parking_bookings%ROWTYPE;
  v_driver_user UUID;
  v_role TEXT;
  v_community UUID;
  v_party TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere autenticación' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_booking FROM public.parking_bookings WHERE id = p_booking_id;
  IF v_booking.id IS NULL THEN
    RAISE EXCEPTION 'La reserva no existe' USING ERRCODE = '22023';
  END IF;

  SELECT user_id INTO v_driver_user FROM public.parking_drivers WHERE id = v_booking.driver_id;
  SELECT role, community_id INTO v_role, v_community FROM public.profiles WHERE id = p_user_id;

  v_party := CASE
    WHEN p_user_id = v_driver_user THEN 'driver'
    WHEN p_user_id = v_booking.owner_id THEN 'owner'
    WHEN v_role = 'admin' AND v_community = v_booking.community_id THEN 'admin'
    ELSE NULL
  END;

  IF v_party IS NULL THEN
    RAISE EXCEPTION 'No puedes cancelar esta reserva' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status NOT IN ('confirmed', 'active') THEN
    RAISE EXCEPTION 'La reserva ya no se puede cancelar' USING ERRCODE = '22023';
  END IF;

  UPDATE public.parking_bookings
  SET status = 'cancelled',
      cancelled_at = NOW(),
      cancelled_by = CASE WHEN EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id)
                          THEN p_user_id ELSE NULL END,
      cancelled_by_party = v_party,
      cancellation_reason = NULLIF(btrim(COALESCE(p_reason, '')), '')
  WHERE id = p_booking_id;

  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.parking_cancel_as(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cancel_parking_booking(
  p_booking_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_cancel_as(auth.uid(), p_booking_id, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_parking_booking(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_parking_booking(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_cancel_parking_booking(
  p_user_id UUID,
  p_booking_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_cancel_as(p_user_id, p_booking_id, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_cancel_parking_booking(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_cancel_parking_booking(UUID, UUID, TEXT) TO service_role;

-- ── Bodega ──────────────────────────────────────────────────
-- Anula los cargos de los meses que aún no empiezan y que siguen pendientes. El
-- mes en curso y los ya pagados no se tocan: devolver plata es una decisión de
-- la administración, fuera de esta función.
CREATE OR REPLACE FUNCTION public.storage_cancel_as(
  p_user_id UUID,
  p_rental_id UUID,
  p_reason TEXT DEFAULT ''
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rental public.storage_rentals%ROWTYPE;
  v_role TEXT;
  v_community UUID;
  v_current TEXT := to_char((NOW() AT TIME ZONE 'America/Santiago')::date, 'YYYY-MM');
  v_cancelled INTEGER;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere autenticación' USING ERRCODE = '42501';
  END IF;

  SELECT role, community_id INTO v_role, v_community FROM public.profiles WHERE id = p_user_id;

  SELECT * INTO v_rental FROM public.storage_rentals WHERE id = p_rental_id FOR UPDATE;
  IF v_rental.id IS NULL
     OR v_rental.community_id IS DISTINCT FROM v_community
     OR NOT (v_rental.tenant_id = p_user_id OR v_role = 'admin') THEN
    RAISE EXCEPTION 'Arriendo no encontrado' USING ERRCODE = '42501';
  END IF;
  IF v_rental.status <> 'active' THEN
    RAISE EXCEPTION 'El arriendo ya no está activo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.storage_rentals
  SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = p_user_id,
      cancel_reason = NULLIF(left(btrim(COALESCE(p_reason, '')), 300), '')
  WHERE id = p_rental_id;

  UPDATE public.unit_charges uc
  SET status = 'cancelled'
  FROM public.storage_rental_charges src
  WHERE src.rental_id = p_rental_id
    AND src.unit_charge_id = uc.id
    AND src.period > v_current
    AND uc.status = 'pending';
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  RETURN v_cancelled;
END;
$$;
REVOKE ALL ON FUNCTION public.storage_cancel_as(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cancel_storage_rental(
  p_rental_id UUID,
  p_reason TEXT DEFAULT ''
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.storage_cancel_as(auth.uid(), p_rental_id, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_storage_rental(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_storage_rental(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_cancel_storage_rental(
  p_user_id UUID,
  p_rental_id UUID,
  p_reason TEXT DEFAULT ''
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.storage_cancel_as(p_user_id, p_rental_id, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_cancel_storage_rental(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_cancel_storage_rental(UUID, UUID, TEXT) TO service_role;


-- =====================================================================
-- EXTENDER RESERVA Y ACCESO DE CONDUCTORES EXTERNOS (interfaz y CoCo)
-- Migración: 20261117120000_coco_parking_extend_access.sql
-- =====================================================================
-- ── Extender una reserva ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.parking_extend_as(
  p_user_id UUID,
  p_booking_id UUID,
  p_additional_minutes INTEGER
)
RETURNS TABLE (new_ends_at TIMESTAMPTZ, additional_amount INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.parking_bookings%ROWTYPE;
  v_spot public.parking_spots%ROWTYPE;
  v_driver_user UUID;
  v_new_end TIMESTAMPTZ;
  v_extra INTEGER;
  v_fee INTEGER;
  v_commission NUMERIC(5,2);
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere autenticación' USING ERRCODE = '42501';
  END IF;

  IF p_additional_minutes IS NULL OR p_additional_minutes <= 0 OR p_additional_minutes > 720 THEN
    RAISE EXCEPTION 'La extensión debe estar entre 1 y 720 minutos' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_booking FROM public.parking_bookings WHERE id = p_booking_id;
  IF v_booking.id IS NULL THEN
    RAISE EXCEPTION 'La reserva no existe' USING ERRCODE = '22023';
  END IF;

  SELECT user_id INTO v_driver_user FROM public.parking_drivers WHERE id = v_booking.driver_id;
  IF v_driver_user IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Solo el conductor puede extender su reserva' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status NOT IN ('confirmed', 'active') THEN
    RAISE EXCEPTION 'Esta reserva ya no se puede extender' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_spot FROM public.parking_spots WHERE id = v_booking.spot_id;
  v_new_end := v_booking.ends_at + make_interval(mins => p_additional_minutes);

  IF NOT public.parking_windows_cover_range(v_booking.spot_id, v_booking.starts_at, v_new_end) THEN
    RAISE EXCEPTION 'El dueño no tiene el estacionamiento disponible hasta esa hora'
      USING ERRCODE = '22023';
  END IF;

  v_extra := GREATEST(
    0,
    public.parking_quote_amount(v_spot.hourly_rate, v_spot.daily_rate, v_booking.starts_at, v_new_end)
      - v_booking.total_amount
  );

  SELECT parking_commission_percent INTO v_commission
  FROM public.communities WHERE id = v_booking.community_id;
  v_fee := ROUND((v_booking.total_amount + v_extra) * COALESCE(v_commission, 0) / 100.0);

  BEGIN
    UPDATE public.parking_bookings
    SET ends_at = v_new_end,
        total_amount = total_amount + v_extra,
        community_fee_amount = v_fee,
        owner_payout_amount = (total_amount + v_extra) - v_fee
    WHERE id = p_booking_id;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'No se puede extender: el estacionamiento ya está reservado por otra persona'
        USING ERRCODE = '23505';
  END;

  RETURN QUERY SELECT v_new_end, v_extra;
END;
$$;
REVOKE ALL ON FUNCTION public.parking_extend_as(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.extend_parking_booking(
  p_booking_id UUID,
  p_additional_minutes INTEGER
)
RETURNS TABLE (new_ends_at TIMESTAMPTZ, additional_amount INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY SELECT * FROM public.parking_extend_as(auth.uid(), p_booking_id, p_additional_minutes);
END;
$$;
REVOKE ALL ON FUNCTION public.extend_parking_booking(UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.extend_parking_booking(UUID, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_extend_parking_booking(
  p_user_id UUID,
  p_booking_id UUID,
  p_additional_minutes INTEGER
)
RETURNS TABLE (new_ends_at TIMESTAMPTZ, additional_amount INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY SELECT * FROM public.parking_extend_as(p_user_id, p_booking_id, p_additional_minutes);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_extend_parking_booking(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_extend_parking_booking(UUID, UUID, INTEGER) TO service_role;

-- ── Revisar la solicitud de un conductor externo ────────────
CREATE OR REPLACE FUNCTION public.parking_access_review_as(
  p_user_id UUID,
  p_access_id UUID,
  p_approved BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_community UUID;
  v_row_community UUID;
BEGIN
  SELECT role, community_id INTO v_role, v_community FROM public.profiles WHERE id = p_user_id;
  IF p_user_id IS NULL OR v_role IS DISTINCT FROM 'admin' OR v_community IS NULL THEN
    RAISE EXCEPTION 'Solo la administración puede aprobar conductores' USING ERRCODE = '42501';
  END IF;

  SELECT community_id INTO v_row_community
  FROM public.parking_community_access WHERE id = p_access_id;

  IF v_row_community IS NULL OR v_row_community <> v_community THEN
    RAISE EXCEPTION 'La solicitud no pertenece a tu comunidad' USING ERRCODE = '42501';
  END IF;

  UPDATE public.parking_community_access
  SET status = CASE WHEN p_approved THEN 'approved' ELSE 'rejected' END,
      reviewed_by = p_user_id,
      reviewed_at = NOW(),
      review_reason = NULLIF(btrim(COALESCE(p_reason, '')), '')
  WHERE id = p_access_id;

  -- Revocar el acceso cancela lo que ese conductor tuviera reservado a futuro.
  IF NOT p_approved THEN
    UPDATE public.parking_bookings b
    SET status = 'cancelled',
        cancelled_at = NOW(),
        cancelled_by = p_user_id,
        cancellation_reason = 'Acceso al condominio revocado por la administración'
    FROM public.parking_community_access a
    WHERE a.id = p_access_id
      AND b.driver_id = a.driver_id
      AND b.community_id = a.community_id
      AND b.driver_is_resident = FALSE
      AND b.status IN ('confirmed', 'active')
      AND b.ends_at > NOW();
  END IF;

  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.parking_access_review_as(UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.review_parking_community_access(
  p_access_id UUID,
  p_approved BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_access_review_as(auth.uid(), p_access_id, p_approved, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.review_parking_community_access(UUID, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_parking_community_access(UUID, BOOLEAN, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_review_parking_community_access(
  p_user_id UUID,
  p_access_id UUID,
  p_approved BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_access_review_as(p_user_id, p_access_id, p_approved, p_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_review_parking_community_access(UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_review_parking_community_access(UUID, UUID, BOOLEAN, TEXT) TO service_role;


-- =====================================================================
-- CALIFICAR UNA RESERVA DE ESTACIONAMIENTO (interfaz y CoCo)
-- Migración: 20261117140000_parking_booking_rating.sql
-- =====================================================================
CREATE OR REPLACE FUNCTION public.parking_rate_as(
  p_user_id UUID,
  p_booking_id UUID,
  p_rating INTEGER,
  p_comment TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking public.parking_bookings%ROWTYPE;
  v_driver_user UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere autenticación' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'La calificación va de 1 a 5 estrellas' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_booking FROM public.parking_bookings WHERE id = p_booking_id;
  IF v_booking.id IS NULL THEN
    RAISE EXCEPTION 'La reserva no existe' USING ERRCODE = '22023';
  END IF;

  SELECT user_id INTO v_driver_user FROM public.parking_drivers WHERE id = v_booking.driver_id;
  IF v_driver_user IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Solo el conductor puede calificar su reserva' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status IN ('cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Esa reserva no se usó: no se puede calificar' USING ERRCODE = '22023';
  END IF;
  IF v_booking.status <> 'completed' AND v_booking.ends_at > NOW() THEN
    RAISE EXCEPTION 'Podrás calificar cuando termine la reserva' USING ERRCODE = '22023';
  END IF;

  UPDATE public.parking_bookings
  SET rating = p_rating,
      rating_comment = NULLIF(left(btrim(COALESCE(p_comment, '')), 500), ''),
      rated_at = NOW()
  WHERE id = p_booking_id;

  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.parking_rate_as(UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rate_parking_booking(
  p_booking_id UUID,
  p_rating INTEGER,
  p_comment TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_rate_as(auth.uid(), p_booking_id, p_rating, p_comment);
END;
$$;
REVOKE ALL ON FUNCTION public.rate_parking_booking(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rate_parking_booking(UUID, INTEGER, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_rate_parking_booking(
  p_user_id UUID,
  p_booking_id UUID,
  p_rating INTEGER,
  p_comment TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.parking_rate_as(p_user_id, p_booking_id, p_rating, p_comment);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_rate_parking_booking(UUID, UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_rate_parking_booking(UUID, UUID, INTEGER, TEXT) TO service_role;

-- Datos agregados de CoCo (17-11-2026): tema, no texto, de cada mensaje de un residente.
CREATE TABLE IF NOT EXISTS public.coco_usage_signals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('web', 'whatsapp')),
    topic TEXT NOT NULL CHECK (topic IN (
        'gastos_comunes', 'reservas', 'mantencion', 'convivencia', 'seguridad_accesos',
        'estacionamientos_bodegas', 'asambleas_votaciones', 'reglamento_legal', 'compras_marketplace', 'otros'
    )),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS coco_usage_signals_community_idx ON public.coco_usage_signals (community_id, created_at DESC);

ALTER TABLE public.coco_usage_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coco_usage_signals FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.coco_usage_signals TO service_role;

COMMENT ON TABLE public.coco_usage_signals IS
    'Tema (no texto) de cada mensaje de un residente a CoCo. Solo el servidor lo lee; la administración ve agregados con mínimo 3 personas por grupo.';

-- Documentos de la comunidad que CoCo lee completos (18-11-2026). Bucket privado: los archivos suben directo desde el navegador.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'community-documents',
    'community-documents',
    false,
    26214400,
    ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'application/vnd.ms-excel', 'application/octet-stream']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.community_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'otro' CHECK (kind IN ('reglamento', 'acta', 'contrato', 'otro')),
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'community')),
    page_count INTEGER NOT NULL DEFAULT 0,
    ocr_pages INTEGER NOT NULL DEFAULT 0,
    -- false: Word, texto o planilla, guardados por secciones (se citan como sección, no como página).
    paginated BOOLEAN NOT NULL DEFAULT TRUE,
    published_at TIMESTAMPTZ,
    published_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS community_documents_community_idx ON public.community_documents (community_id, visibility, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_document_pages (
    document_id UUID NOT NULL REFERENCES public.community_documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    ocr BOOLEAN NOT NULL DEFAULT FALSE,
    fts TSVECTOR GENERATED ALWAYS AS (to_tsvector('spanish', coalesce(text, ''))) STORED,
    PRIMARY KEY (document_id, page_number)
);
CREATE INDEX IF NOT EXISTS community_document_pages_fts_idx ON public.community_document_pages USING GIN (fts);

ALTER TABLE public.community_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_document_pages ENABLE ROW LEVEL SECURITY;

-- Lectura: lo publicado, para toda la comunidad; lo privado, solo para quien lo subió.
DROP POLICY IF EXISTS "community_documents_read" ON public.community_documents;
CREATE POLICY "community_documents_read" ON public.community_documents
    FOR SELECT USING (
        community_id = public.get_my_community_id()
        AND (visibility = 'community' OR uploaded_by = auth.uid())
    );
DROP POLICY IF EXISTS "community_document_pages_read" ON public.community_document_pages;
CREATE POLICY "community_document_pages_read" ON public.community_document_pages
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.community_documents d
        WHERE d.id = community_document_pages.document_id
          AND d.community_id = public.get_my_community_id()
          AND (d.visibility = 'community' OR d.uploaded_by = auth.uid())
    ));

-- Escribe solo el servidor (service_role), que valida rol y comunidad.
REVOKE INSERT, UPDATE, DELETE ON public.community_documents FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.community_document_pages FROM anon, authenticated;
GRANT SELECT ON public.community_documents, public.community_document_pages TO authenticated;
GRANT ALL ON public.community_documents, public.community_document_pages TO service_role;

-- Servicios básicos (20261118180000_utility_bills): cuentas compartidas del
-- condominio y cuentas personales privadas del residente.
-- ── 2. Cuentas compartidas recordadas por condominio ────────────────────────
CREATE TABLE IF NOT EXISTS public.community_utility_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
    service TEXT NOT NULL CHECK (service IN ('electricity', 'water', 'gas')),
    provider TEXT NOT NULL DEFAULT '',
    customer_number TEXT NOT NULL CHECK (length(customer_number) BETWEEN 1 AND 40),
    label TEXT NOT NULL DEFAULT '',
    prorate_method TEXT NOT NULL DEFAULT 'share' CHECK (prorate_method IN ('share', 'equal')),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (community_id, customer_number)
);

ALTER TABLE public.community_utility_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "community_utility_accounts_admin_read" ON public.community_utility_accounts;
CREATE POLICY "community_utility_accounts_admin_read" ON public.community_utility_accounts
    FOR SELECT TO authenticated
    USING (community_id = public.get_my_community_id() AND public.get_my_role() = 'admin');
DROP POLICY IF EXISTS "community_utility_accounts_service_role" ON public.community_utility_accounts;
CREATE POLICY "community_utility_accounts_service_role" ON public.community_utility_accounts
    TO service_role USING (true) WITH CHECK (true);
REVOKE INSERT, UPDATE, DELETE ON public.community_utility_accounts FROM anon, authenticated;
GRANT SELECT ON public.community_utility_accounts TO authenticated;
GRANT ALL ON public.community_utility_accounts TO service_role;

-- ── 3. Cuentas personales del residente (privadas) ──────────────────────────
CREATE TABLE IF NOT EXISTS public.resident_utility_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    service TEXT NOT NULL CHECK (service IN ('electricity', 'water', 'gas', 'internet', 'highway', 'mobile')),
    provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 40),
    customer_number TEXT NOT NULL CHECK (length(customer_number) BETWEEN 1 AND 40),
    alias TEXT NOT NULL DEFAULT '' CHECK (length(alias) <= 60),
    -- Día del mes en que suele vencer. NULL: sin recordatorio de fecha.
    due_day SMALLINT CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 31),
    reminders_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    bill_due_date DATE,
    bill_amount INTEGER CHECK (bill_amount >= 0),
    bill_period TEXT CHECK (bill_period IS NULL OR bill_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    last_paid_bill_due_date DATE,
    -- Últimos pagos marcados con «Ya pagué» (20261201150000_personal_bill_history).
    paid_history JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(paid_history) = 'array'),
    -- "<vencimiento>:<días>" del último aviso por correo a quien no tiene comunidad.
    last_email_reminder TEXT CHECK (last_email_reminder IS NULL OR length(last_email_reminder) <= 40),
    -- Último mes (AAAA-MM) que el residente marcó como pagado: apaga el aviso de ese mes.
    last_paid_period TEXT CHECK (last_paid_period IS NULL OR last_paid_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, provider, customer_number)
);
CREATE INDEX IF NOT EXISTS resident_utility_accounts_reminder_idx
    ON public.resident_utility_accounts (due_day) WHERE reminders_enabled AND due_day IS NOT NULL;

ALTER TABLE public.resident_utility_accounts ENABLE ROW LEVEL SECURITY;
-- Solo el dueño. A propósito no hay política para la administración.
DROP POLICY IF EXISTS "resident_utility_accounts_owner" ON public.resident_utility_accounts;
CREATE POLICY "resident_utility_accounts_owner" ON public.resident_utility_accounts
    FOR ALL TO authenticated
    USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "resident_utility_accounts_service_role" ON public.resident_utility_accounts;
CREATE POLICY "resident_utility_accounts_service_role" ON public.resident_utility_accounts
    TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.resident_utility_accounts TO authenticated;
GRANT ALL ON public.resident_utility_accounts TO service_role;

-- Reenvío personal de boletas (20261130180000_resident_personal_bill_inbox).
-- El token no está en profiles. Ni la administración ni el resto de la
-- comunidad tienen política de lectura.
CREATE TABLE IF NOT EXISTS public.resident_bill_inboxes (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE CHECK (token ~ '^[a-z0-9]{8,24}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rotated_at TIMESTAMPTZ
);
ALTER TABLE public.resident_bill_inboxes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "resident_bill_inboxes_owner" ON public.resident_bill_inboxes;
CREATE POLICY "resident_bill_inboxes_owner" ON public.resident_bill_inboxes
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
DROP POLICY IF EXISTS "resident_bill_inboxes_service_role" ON public.resident_bill_inboxes;
CREATE POLICY "resident_bill_inboxes_service_role" ON public.resident_bill_inboxes
    TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.resident_bill_inboxes FROM anon, authenticated;
GRANT SELECT ON public.resident_bill_inboxes TO authenticated;
GRANT ALL ON public.resident_bill_inboxes TO service_role;

CREATE TABLE IF NOT EXISTS public.resident_bill_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    account_id UUID REFERENCES public.resident_utility_accounts(id) ON DELETE SET NULL,
    email_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    from_address TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded')),
    customer_number TEXT CHECK (customer_number IS NULL OR length(customer_number) BETWEEN 1 AND 40),
    company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 80),
    provider TEXT CHECK (provider IS NULL OR length(provider) BETWEEN 1 AND 40),
    service TEXT CHECK (service IS NULL OR service IN ('electricity', 'water', 'gas', 'internet', 'highway', 'mobile')),
    amount INTEGER CHECK (amount IS NULL OR amount >= 0),
    due_date DATE,
    service_period TEXT CHECK (service_period IS NULL OR service_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ,
    UNIQUE (user_id, email_id, attachment_id)
);
CREATE INDEX IF NOT EXISTS resident_bill_proposals_owner_idx
    ON public.resident_bill_proposals (user_id, received_at DESC)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS resident_bill_proposals_account_idx
    ON public.resident_bill_proposals (account_id)
    WHERE account_id IS NOT NULL;
ALTER TABLE public.resident_bill_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "resident_bill_proposals_owner" ON public.resident_bill_proposals;
CREATE POLICY "resident_bill_proposals_owner" ON public.resident_bill_proposals
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
DROP POLICY IF EXISTS "resident_bill_proposals_service_role" ON public.resident_bill_proposals;
CREATE POLICY "resident_bill_proposals_service_role" ON public.resident_bill_proposals
    TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.resident_bill_proposals FROM anon, authenticated;
GRANT SELECT ON public.resident_bill_proposals TO authenticated;
GRANT ALL ON public.resident_bill_proposals TO service_role;

-- Módulos por comunidad y embarcaciones (20261119000000_community_disabled_modules).
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS disabled_modules TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS extra_modules TEXT[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS public.community_boats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('lancha', 'velero', 'kayak', 'moto_agua', 'bote', 'otro')),
    name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 60),
    registration TEXT NOT NULL DEFAULT '' CHECK (length(registration) <= 40),
    length_m NUMERIC(5, 2) CHECK (length_m IS NULL OR (length_m > 0 AND length_m < 100)),
    notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Boletas por correo (20261119020000_bills_inbox).
ALTER TABLE public.communities ADD COLUMN IF NOT EXISTS bills_inbox_token TEXT UNIQUE;
CREATE TABLE IF NOT EXISTS public.inbound_bill_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
    email_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    from_address TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    storage_path TEXT,
    document_sha256 TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'registered', 'discarded', 'failed')),
    draft JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT,
    expense_id UUID REFERENCES public.community_expenses(id) ON DELETE SET NULL,
    decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Resend reintenta el webhook: el mismo adjunto no entra dos veces.
    UNIQUE (email_id, attachment_id)
);


-- Reporte de actividad de la plataforma, mañana y tarde (19-11-2026). Solo servidor.
CREATE TABLE IF NOT EXISTS public.platform_activity_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_key TEXT NOT NULL UNIQUE,
    window_start TIMESTAMPTZ NOT NULL,
    window_end TIMESTAMPTZ NOT NULL,
    recipients TEXT[] NOT NULL DEFAULT '{}',
    summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    session_offsets JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Contratación personal de la Red Convive (personal_technician_jobs).

-- Separate from community service_requests: no building or staff may read these.
CREATE TABLE IF NOT EXISTS public.personal_technician_enrollments (
    provider_id UUID PRIMARY KEY REFERENCES public.service_providers(id) ON DELETE CASCADE,
    opted_in_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.personal_technician_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
    commune TEXT NOT NULL CHECK (char_length(commune) BETWEEN 2 AND 70),
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 12 AND 1200),
    requester_phone TEXT NOT NULL CHECK (requester_phone ~ '^\+[1-9][0-9]{7,14}$'),
    preferred_date DATE NOT NULL,
    preferred_time TIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'quoted', 'hired', 'declined', 'cancelled')),
    quote_amount_clp INTEGER CHECK (quote_amount_clp BETWEEN 1 AND 10000000),
    quote_details TEXT CHECK (char_length(quote_details) BETWEEN 5 AND 1000),
    quote_date DATE,
    quote_time TIME,
    hired_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT personal_jobs_quote_valid CHECK (
        status NOT IN ('quoted', 'hired') OR
        (quote_amount_clp IS NOT NULL AND quote_details IS NOT NULL AND quote_date IS NOT NULL AND quote_time IS NOT NULL)
    ),
    CONSTRAINT personal_jobs_hire_valid CHECK ((status = 'hired') = (hired_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS personal_jobs_requester_history_idx ON public.personal_technician_jobs (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS personal_jobs_provider_history_idx ON public.personal_technician_jobs (provider_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS personal_jobs_open_pair_idx ON public.personal_technician_jobs (requester_id, provider_id)
    WHERE status IN ('requested', 'quoted');

ALTER TABLE public.personal_technician_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_technician_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_technician_enrollments, public.personal_technician_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.personal_technician_enrollments TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.personal_technician_jobs TO service_role;

-- Comprobantes personales: una copia privada por registro, no conciliación.
CREATE TABLE IF NOT EXISTS public.resident_utility_receipts (
    account_id uuid NOT NULL REFERENCES public.resident_utility_accounts(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    recorded_at text NOT NULL CHECK (length(recorded_at) BETWEEN 20 AND 24),
    mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1572864),
    PRIMARY KEY (account_id, period)
);
CREATE INDEX IF NOT EXISTS resident_utility_receipts_owner_idx ON public.resident_utility_receipts(user_id);

ALTER TABLE public.resident_utility_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resident_utility_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON TABLE public.resident_utility_receipts TO service_role;

-- Locked with the payment record, so deletion or eviction cannot race this insert.
CREATE OR REPLACE FUNCTION public.add_resident_utility_receipt(
    p_user_id uuid, p_account_id uuid, p_period text, p_recorded_at text, p_mime_type text, p_content bytea
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.resident_utility_accounts AS account
    WHERE account.id = p_account_id AND account.user_id = p_user_id
        AND EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(account.paid_history) AS record
            WHERE record->>'period' = p_period AND record->>'paidAt' = p_recorded_at
        )
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002';
    END IF;

    -- Serializa el cupo al adjuntar en cuentas diferentes del mismo titular.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('resident_utility_receipts:' || p_user_id::text, 0));
    IF (SELECT count(*) FROM public.resident_utility_receipts WHERE user_id = p_user_id) >= 24 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.resident_utility_receipts (account_id, user_id, period, recorded_at, mime_type, content)
    VALUES (p_account_id, p_user_id, p_period, p_recorded_at, p_mime_type, p_content);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_resident_utility_receipt(uuid, uuid, text, text, text, bytea) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_resident_utility_receipt(uuid, uuid, text, text, text, bytea) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_resident_utility_receipts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM public.resident_utility_receipts AS receipt
    WHERE receipt.account_id = NEW.id
        AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(NEW.paid_history) AS record
            WHERE record->>'period' = receipt.period AND record->>'paidAt' = receipt.recorded_at
        );
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.prune_resident_utility_receipts() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS prune_resident_utility_receipts ON public.resident_utility_accounts;
CREATE TRIGGER prune_resident_utility_receipts
AFTER UPDATE OF paid_history ON public.resident_utility_accounts
FOR EACH ROW WHEN (OLD.paid_history IS DISTINCT FROM NEW.paid_history)
EXECUTE FUNCTION public.prune_resident_utility_receipts();

-- Asesor de salud (20261201170000_health_plans.sql): planes de isapre de los datos abiertos
-- de la Superintendencia de Salud. Lectura para cualquier sesión; solo el servidor escribe.
CREATE TABLE IF NOT EXISTS public.health_plans (
    isapre_code INTEGER NOT NULL,
    plan_code TEXT NOT NULL CHECK (length(plan_code) BETWEEN 1 AND 100),
    name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 100),
    -- Período del archivo de la Superintendencia (AAAAMM).
    period TEXT NOT NULL CHECK (period ~ '^\d{6}$'),
    selling BOOLEAN NOT NULL DEFAULT FALSE,
    care_mode TEXT NOT NULL CHECK (care_mode IN ('libre_eleccion', 'preferente', 'cerrado')),
    -- Regiones donde se vende: 1-16, con 13 = Metropolitana.
    regions SMALLINT[] NOT NULL DEFAULT '{}',
    price_unit TEXT NOT NULL CHECK (price_unit IN ('UF', 'Pesos', '7%', 'Otra')),
    base_price NUMERIC(14, 4) NOT NULL CHECK (base_price >= 0),
    ambulatory_pct NUMERIC(6, 2),
    hospital_pct NUMERIC(6, 2),
    annual_cap_uf NUMERIC(12, 2),
    restricts_birth BOOLEAN NOT NULL DEFAULT FALSE,
    restricted_services TEXT[] NOT NULL DEFAULT '{}',
    -- Mediana de cobertura por tipo de prestación (consultas, laboratorio, imagenes, hospitalizacion, cirugia).
    coverage JSONB CHECK (coverage IS NULL OR jsonb_typeof(coverage) = 'object'),
    last_adjustment TEXT,
    members INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (isapre_code, plan_code)
);
CREATE INDEX IF NOT EXISTS health_plans_selling_idx ON public.health_plans (selling, price_unit) WHERE selling;
CREATE INDEX IF NOT EXISTS health_plans_regions_idx ON public.health_plans USING GIN (regions);

CREATE TABLE IF NOT EXISTS public.health_data_loads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    period TEXT NOT NULL CHECK (period ~ '^\d{6}$'),
    plans INTEGER NOT NULL,
    selling INTEGER NOT NULL,
    with_coverage INTEGER NOT NULL,
    loaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.health_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_data_loads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_plans_read" ON public.health_plans;
CREATE POLICY "health_plans_read" ON public.health_plans FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "health_plans_service_role" ON public.health_plans;
CREATE POLICY "health_plans_service_role" ON public.health_plans TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "health_data_loads_read" ON public.health_data_loads;
CREATE POLICY "health_data_loads_read" ON public.health_data_loads FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "health_data_loads_service_role" ON public.health_data_loads;
CREATE POLICY "health_data_loads_service_role" ON public.health_data_loads TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON public.health_plans, public.health_data_loads TO authenticated;
GRANT ALL ON public.health_plans, public.health_data_loads TO service_role;
-- Asesor de salud: cuánto devuelve cada plan por prestación frecuente (migración 20261206010000).
ALTER TABLE IF EXISTS public.health_plans ADD COLUMN IF NOT EXISTS benefits JSONB CHECK (benefits IS NULL OR jsonb_typeof(benefits) = 'object');

-- Optimizador de canasta de CoCo (migración 20261207030000): despacho por tienda
-- y registro de cada optimización con su ahorro.
ALTER TABLE IF EXISTS public.supermarket_store_policies
  ADD COLUMN IF NOT EXISTS delivery_fee INTEGER,
  ADD COLUMN IF NOT EXISTS free_delivery_from INTEGER;

CREATE TABLE IF NOT EXISTS public.supermarket_basket_optimizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  community_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  requested_count INTEGER NOT NULL CHECK (requested_count >= 0),
  covered_count INTEGER NOT NULL CHECK (covered_count >= 0),
  store_count INTEGER NOT NULL CHECK (store_count >= 0),
  max_stores INTEGER NOT NULL CHECK (max_stores BETWEEN 1 AND 10),
  total INTEGER NOT NULL CHECK (total >= 0),
  items_total INTEGER NOT NULL CHECK (items_total >= 0),
  delivery_total INTEGER NOT NULL CHECK (delivery_total >= 0),
  delivery_estimated BOOLEAN NOT NULL DEFAULT false,
  stores TEXT[] NOT NULL DEFAULT '{}',
  best_single_store TEXT,
  best_single_total INTEGER CHECK (best_single_total IS NULL OR best_single_total >= 0),
  savings INTEGER CHECK (savings IS NULL OR savings >= 0),
  proven_optimal BOOLEAN NOT NULL,
  constraints JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(constraints) = 'object')
);

ALTER TABLE public.supermarket_basket_optimizations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supermarket_basket_optimizations_own_read" ON public.supermarket_basket_optimizations;
CREATE POLICY "supermarket_basket_optimizations_own_read"
  ON public.supermarket_basket_optimizations
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- CRM comercial de DataWise (migraciones 20261221160000, 20261221160100 y 20261221213000).
CREATE TABLE IF NOT EXISTS public.datawise_crm (
  id bigint generated by default as identity (start with 100000000),
  primary key (id),
  contact jsonb not null check (jsonb_typeof(contact)='object' and length(trim(contact->>'name'))>0 and contact ?& array['name','mail','g','tipo','p']),
  stage text not null default 'Nuevo' check (stage in ('Nuevo','Contactado','Reunión','Demo','Piloto','Propuesta','Ganado','Perdido')),
  owner text not null default '',
  next_step text not null default '',
  due date,
  monthly integer not null default 0 check (monthly >= 0),
  notes text not null default '',
  blocked boolean not null default false,
  reason text not null default '',
  activities jsonb not null default '[]' check (jsonb_typeof(activities)='array'),
  pilots jsonb not null default '[]' check (jsonb_typeof(pilots)='array'),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  CONSTRAINT datawise_crm_reachable CHECK (trim(contact->>'mail') <> '' or trim(coalesce(contact->>'phone', '')) <> ''),
  check (not blocked or (length(trim(reason)) > 0 and due is null and next_step = ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS datawise_crm_mail ON public.datawise_crm (lower(trim(contact->>'mail'))) WHERE trim(contact->>'mail') <> '';
alter table public.datawise_crm enable row level security;
revoke all on public.datawise_crm from public, anon, authenticated, service_role;
grant select, insert, update on public.datawise_crm to service_role;
revoke all on sequence public.datawise_crm_id_seq from public, anon, authenticated;
grant usage on sequence public.datawise_crm_id_seq to service_role;
CREATE TABLE IF NOT EXISTS public.datawise_crm_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 email text not null unique check (email ~ '^[^@]+@datawiseconsultoria[.]com$')
);
alter table public.datawise_crm_members enable row level security;
revoke all on public.datawise_crm_members from public, anon, authenticated, service_role;
grant select on public.datawise_crm_members to service_role;
CREATE UNIQUE INDEX IF NOT EXISTS datawise_crm_phone on public.datawise_crm ((contact->>'phone')) where contact->>'phone' <> '';

-- Gasto de un módulo que no se carga a ninguna comunidad ni persona. Se suma en
-- la base: leer las filas se cortaría en el máximo de filas de la API.
CREATE OR REPLACE FUNCTION public.platform_ai_cost_cents(p_module text, p_since timestamptz)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(sum(estimated_cost_cents), 0)
  FROM public.ai_usage_events
  WHERE module = p_module
    AND community_id IS NULL
    AND user_id IS NULL
    AND status <> 'blocked'
    AND created_at >= p_since;
$$;

REVOKE ALL ON FUNCTION public.platform_ai_cost_cents(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_ai_cost_cents(text, timestamptz) TO service_role;

-- Líder rotation watchdog (20261226045000)
-- The two schedulers share one rolling interval, including failed attempts.
create schema if not exists lider_ops;
revoke all on schema lider_ops from public, anon, authenticated, service_role;

create table if not exists lider_ops.rotation (
  singleton boolean primary key default true check (singleton),
  last_start timestamptz not null default clock_timestamp(),
  last_run text,
  pending uuid,
  dispatched_at timestamptz,
  checked_at timestamptz,
  result text
);
alter table lider_ops.rotation enable row level security;
revoke all on lider_ops.rotation from public, anon, authenticated, service_role;
-- Conservative first window protects against a pre-migration run.
insert into lider_ops.rotation(singleton) values (true) on conflict do nothing;

create or replace function public.claim_lider_rotation(p_run text, p_ticket text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  s lider_ops.rotation%rowtype;
begin
  select * into strict s from lider_ops.rotation where singleton for update;
  if p_run is null or p_run !~ '^[0-9]{1,20}$' or p_run = s.last_run or p_ticket is null
     or clock_timestamp() < s.last_start + interval '2 hours' then
    return false;
  end if;
  if p_ticket <> '' and (s.pending::text is distinct from p_ticket
      or s.dispatched_at is null or s.dispatched_at <= clock_timestamp() - interval '2 hours') then
    return false;
  end if;
  update lider_ops.rotation set last_start = clock_timestamp(), last_run = p_run,
    pending = null, result = case when p_ticket = '' then 'primary' else 'backup' end
    where singleton;
  return true;
end;
$$;
revoke all on function public.claim_lider_rotation(text,text) from public, anon, authenticated;
grant execute on function public.claim_lider_rotation(text,text) to service_role;

-- Direct HTTP avoids putting a GitHub credential into an asynchronous request queue.
create or replace function lider_ops.dispatch(ticket uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  token text;
  code integer;
begin
  select decrypted_secret into token from vault.decrypted_secrets
    where name = 'lider_rotation_github_token';
  if token is null or btrim(token) = '' then return 0; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','8000');
  select status into strict code from extensions.http((
    'POST',
    'https://api.github.com/repos/PedroMoreno1983/comunidad-connect/actions/workflows/lider-catalog-rotation.yml/dispatches',
    array[extensions.http_header('User-Agent','Convive-Lider-Cron'),
          extensions.http_header('Authorization','Bearer ' || btrim(token)),
          extensions.http_header('Accept','application/vnd.github+json')],
    'application/json',
    jsonb_build_object('ref','master','inputs',jsonb_build_object('ticket',ticket::text))::text
  )::extensions.http_request);
  return code;
exception when others then
  return -1; -- Never log headers, response bodies or transport exception details.
end;
$$;

create or replace function lider_ops.tick()
returns text language plpgsql set search_path = '' as $$
declare
  s lider_ops.rotation%rowtype;
  t uuid;
  code integer;
  outcome text;
begin
  select * into strict s from lider_ops.rotation where singleton for update;
  if clock_timestamp() < s.last_start + interval '135 minutes' then
    outcome := 'not_due';
  elsif s.pending is not null and s.dispatched_at > clock_timestamp() - interval '2 hours' then
    outcome := 'pending';
  else
    t := gen_random_uuid();
    code := lider_ops.dispatch(t);
    outcome := case when code = 0 then 'missing_token' when code = -1 then 'transport_error'
      else 'github_' || code::text end;
    -- An ambiguous timeout might already have queued a job. Keep its ticket.
    if code = -1 or code between 200 and 299 then
      update lider_ops.rotation set pending = t, dispatched_at = clock_timestamp() where singleton;
    end if;
  end if;
  update lider_ops.rotation set checked_at = clock_timestamp(), result = outcome where singleton;
  return outcome;
end;
$$;
revoke all on all functions in schema lider_ops from public, anon, authenticated, service_role;
-- Hosted extensions are not available in the offline PGlite migration suite.
do $setup$
begin
  if exists (select 1 from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron;
    create extension if not exists http with schema extensions;
    perform cron.schedule('lider-rotation-watchdog','11,26,41,56 * * * *','select lider_ops.tick()');
  end if;
end;
$setup$;

-- Opt-in per community. Server-only daily reports and immutable decisions.
create table public.coco_control_sites (
 community_id uuid primary key references public.communities(id) on delete cascade
);
create table public.coco_control_reports (
 community_id uuid references public.coco_control_sites on delete cascade,
 day date not null, checked_at timestamptz not null, report jsonb not null,
 primary key(community_id, day)
);
create table public.coco_control_events (
 community_id uuid references public.coco_control_sites on delete cascade,
 item text not null, revision integer not null check (revision > 0),
 actor uuid not null, created_at timestamptz not null default now(),
 state text not null check(state in ('active','closed','dismissed')),
 source jsonb not null, note text not null, deadline date,
 primary key(community_id,item,revision)
);
alter table public.coco_control_sites enable row level security;
alter table public.coco_control_reports enable row level security;
alter table public.coco_control_events enable row level security;
revoke all on public.coco_control_sites,public.coco_control_reports,public.coco_control_events from anon,authenticated,public,service_role;
grant select on public.coco_control_sites to service_role;
grant select,insert,update on public.coco_control_reports to service_role;
grant select,insert on public.coco_control_events to service_role;

-- Private inputs for monitoring. No triggers on accounting or communications.
create table public.coco_control_contracts(
 id uuid primary key default gen_random_uuid(),community_id uuid not null references public.coco_control_sites on delete cascade,
 provider text not null,concept text not null,reference text not null,starts date not null,ends date not null check(ends>=starts),
 monthly_limit bigint not null check(monthly_limit>0), unique(community_id,reference)
);
create table public.coco_control_offers(
 id uuid primary key default gen_random_uuid(),community_id uuid not null references public.coco_control_sites on delete cascade,
 item text not null,provider text not null,reference text not null,price bigint not null check(price>0),
 installation bigint not null check(installation>=0),warranty integer not null check(warranty>=0),expires date not null,
 created_at timestamptz not null default now(),unique(community_id,item,reference)
);
create table public.coco_control_samples(
 community_id uuid references public.coco_control_sites on delete cascade, reference text, txn_date date not null,
 amount bigint not null, status text not null, matched_payment_id uuid, primary key(community_id,reference)
);
create table public.coco_control_runs(
 community_id uuid references public.coco_control_sites on delete cascade,day date not null, started timestamptz not null default now(),
 finished timestamptz,origin text not null, checks jsonb,primary key(community_id,day)
);
create table public.coco_control_ticks(id uuid primary key default gen_random_uuid(),created_at timestamptz not null default now());
alter table public.coco_control_events add column evidence jsonb;
alter table public.coco_control_contracts enable row level security;
alter table public.coco_control_offers enable row level security;
alter table public.coco_control_samples enable row level security;
alter table public.coco_control_runs enable row level security;
alter table public.coco_control_ticks enable row level security;
revoke all on public.coco_control_contracts, public.coco_control_offers, public.coco_control_samples, public.coco_control_runs, public.coco_control_ticks from public,anon,authenticated,service_role;
grant select,insert on public.coco_control_contracts, public.coco_control_offers to service_role;
grant select on public.coco_control_samples to service_role;
grant select,insert,update on public.coco_control_runs to service_role;
grant select,delete on public.coco_control_ticks to service_role;

-- Access to portfolio summaries only. Membership is provisioned by the platform.
create table public.coco_control_access(
 actor uuid references public.profiles(id) on delete cascade,
 community_id uuid references public.coco_control_sites on delete cascade,
 valid_until timestamptz not null, revoked_at timestamptz,
 primary key(actor,community_id)
);
create table public.coco_control_attempts(
 id uuid primary key default gen_random_uuid(),
 community_id uuid not null references public.coco_control_sites on delete cascade,
 day date not null,origin text not null,started timestamptz not null default now(),finished timestamptz,
 outcome text not null default 'running' check(outcome in ('running','failed','blocked','completed','timeout','retrying')),
 step smallint not null default 1
);
create index coco_attempts_site_day on public.coco_control_attempts(community_id,day,started desc);
create table public.coco_control_documents(
 community_id uuid not null references public.coco_control_sites on delete cascade,
 digest text not null,kind text not null,reference text not null,content text not null,
 actor uuid not null,created_at timestamptz not null default now(),
 primary key(community_id,digest),unique(community_id,kind,reference)
);
alter table public.coco_control_documents enable row level security;
alter table public.coco_control_access enable row level security;
alter table public.coco_control_attempts enable row level security;
revoke all on public.coco_control_access,public.coco_control_attempts,public.coco_control_documents from anon,authenticated,public,service_role;
grant select on public.coco_control_access to service_role;
grant select,insert on public.coco_control_documents to service_role;
grant select,insert,update on public.coco_control_attempts to service_role;
create unique index coco_invoice_used_once on public.coco_control_events(community_id,(evidence->'verified'->>'invoice')) where evidence->'verified'->>'invoice' is not null;

-- Recibo de las acciones de CoCo para cuentas sin comunidad (20261229170000_coco_last_agent_gaps.sql).
CREATE TABLE IF NOT EXISTS public.coco_personal_action_receipts (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);
ALTER TABLE public.coco_personal_action_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coco_personal_action_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.coco_personal_action_receipts TO service_role;

-- Cómo terminó cada consulta a CoCo (29-12-2026).
--
-- Una fila por respuesta: en qué quedó (lista cerrada), el tema y si a la
-- persona le sirvió. Nunca el texto. Sin políticas para usuarios: solo el
-- servidor lee, y la vista global agrega y esconde grupos de menos de 3
-- personas (src/lib/coco/turnOutcomes.ts). La administración no la ve.

CREATE TABLE IF NOT EXISTS public.coco_turn_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('web', 'whatsapp')),
    conversation TEXT NOT NULL,
    topic TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'escalated', 'answered', 'waiting', 'declined', 'failed')),
    helpful BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS coco_turn_outcomes_created_idx ON public.coco_turn_outcomes (created_at DESC);

ALTER TABLE public.coco_turn_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coco_turn_outcomes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coco_turn_outcomes TO service_role;

COMMENT ON TABLE public.coco_turn_outcomes IS
    'En qué quedó cada consulta a CoCo y si sirvió. Sin texto. conversation es un hash del hilo, solo para agrupar.';
