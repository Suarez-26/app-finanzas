-- Esquema de Bolsillo en Supabase. Ejecútalo una vez en SQL Editor del proyecto.
-- El historial completo vive en una fila (id = 'v1') como jsonb; version evita que dos servidores se pisen.

create table if not exists public.finanzas_state (
  id text primary key,
  schema smallint not null default 1,
  payload jsonb not null,
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

-- Sin políticas: con RLS activo, las claves públicas (anon / publishable) no pueden leer ni escribir.
-- Solo el servidor de Bolsillo, con la clave secreta (service_role / sb_secret_…), accede a la tabla.
alter table public.finanzas_state enable row level security;
revoke all on table public.finanzas_state from anon, authenticated;
