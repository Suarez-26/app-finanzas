-- Esquema de Bolsillo Financiero en Supabase (idempotente: seguro de volver a ejecutar).
-- Ejecútalo en SQL Editor del proyecto.
-- Incluye:
--   1. Tabla principal `finanzas_state` con RLS estricto y trigger que sube `version` automáticamente
--      y protege el formato JSON cuando un conector externo (Claude, ChatGPT, Antigravity, SQL) edita `payload`.
--   2. Vistas legibles (`bolsillo_resumen`, `bolsillo_cuentas`, `bolsillo_movimientos`, `bolsillo_transferencias`,
--      `bolsillo_planes`, `bolsillo_recurrentes`) para que cualquier IA consulte sin leer todo el JSON crudo.
--   3. Funciones contables atómicas (`bolsillo_registrar_movimiento`, `bolsillo_transferir`,
--      `bolsillo_eliminar_movimiento`, `bolsillo_ajustar_saldo`) que actualizan movimientos y saldos a la vez.

-- ============================================================================
-- 1. TABLA PRINCIPAL Y RLS
-- ============================================================================

create table if not exists public.finanzas_state (
  id text primary key,
  schema smallint not null default 1,
  payload jsonb not null,
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

alter table public.finanzas_state enable row level security;
revoke all on table public.finanzas_state from public, anon, authenticated;
grant all on table public.finanzas_state to postgres, service_role;

comment on table public.finanzas_state is
  'Estado principal de Bolsillo Financiero (fila id = ''v1''). '
  'Para movimientos, transferencias o ajustes de saldo usa las funciones public.bolsillo_registrar_movimiento, '
  'public.bolsillo_transferir, public.bolsillo_eliminar_movimiento y public.bolsillo_ajustar_saldo para mantener cuadrados los saldos. '
  'Para otras secciones (plans, budgets, recurring, lists, settings) puedes actualizar payload jsonb directamente en id = ''v1''; '
  'el trigger incrementa version automáticamente y la app recarga en caliente.';

-- ============================================================================
-- 2. UTILIDADES INTERNAS Y TRIGGER DE INTEGRIDAD + VERSIÓN AUTOMÁTICA
-- ============================================================================

create or replace function public.bolsillo_norm(p_texto text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    translate(lower(trim(coalesce(p_texto, ''))), 'áéíóúàèìòùäëïöüñ', 'aeiouaeiouaeioun'),
    '\s+', ' ', 'g'
  );
$$;

create or replace function public.bolsillo_convertir_moneda(
  p_monto numeric,
  p_desde text,
  p_hacia text,
  p_rates jsonb
)
returns numeric
language plpgsql
immutable
as $$
declare
  v_desde text := upper(trim(coalesce(p_desde, 'COP')));
  v_hacia text := upper(trim(coalesce(p_hacia, 'COP')));
  v_tasas jsonb;
  v_r_desde numeric;
  v_r_hacia numeric;
begin
  if v_desde = v_hacia then
    return round(p_monto, 2);
  end if;
  v_tasas := '{"USD":1,"COP":4000,"EUR":0.92,"MXN":18,"PEN":3.7,"BRL":5.5,"GBP":0.78,"ARS":1000,"CLP":950}'::jsonb
             || coalesce(p_rates->'rates', '{}'::jsonb);
  if not (v_tasas ? v_desde) then
    raise exception 'Moneda no soportada: %', v_desde;
  end if;
  if not (v_tasas ? v_hacia) then
    raise exception 'Moneda no soportada: %', v_hacia;
  end if;
  v_r_desde := (v_tasas->>v_desde)::numeric;
  v_r_hacia := (v_tasas->>v_hacia)::numeric;
  return round((p_monto / v_r_desde) * v_r_hacia, 2);
end;
$$;

create or replace function public.finanzas_state_before_write()
returns trigger
language plpgsql
as $$
begin
  if New.payload is null or jsonb_typeof(New.payload) <> 'object' then
    raise exception 'payload debe ser un objeto JSON válido de Bolsillo';
  end if;
  if jsonb_typeof(New.payload->'settings') <> 'object'
     or jsonb_typeof(New.payload->'budgets') <> 'object'
     or jsonb_typeof(New.payload->'accounts') <> 'array'
     or jsonb_typeof(New.payload->'transactions') <> 'array'
     or jsonb_typeof(New.payload->'recurring') <> 'array'
     or jsonb_typeof(New.payload->'lists') <> 'array' then
    raise exception 'payload debe conservar settings, budgets, accounts, transactions, recurring y lists';
  end if;

  if jsonb_typeof(New.payload->'transfers') <> 'array' then
    New.payload := jsonb_set(New.payload, '{transfers}', '[]'::jsonb, true);
  end if;
  if jsonb_typeof(New.payload->'plans') <> 'array' then
    New.payload := jsonb_set(New.payload, '{plans}', '[]'::jsonb, true);
  end if;
  if jsonb_typeof(New.payload->'notificationReviews') <> 'array' then
    New.payload := jsonb_set(New.payload, '{notificationReviews}', '[]'::jsonb, true);
  end if;

  if TG_OP = 'UPDATE' and Old.payload is distinct from New.payload then
    if New.version = Old.version then
      New.version := Old.version + 1;
    end if;
    New.updated_at := now();
  end if;
  return New;
end;
$$;

drop trigger if exists finanzas_state_guard on public.finanzas_state;
create trigger finanzas_state_guard
  before insert or update on public.finanzas_state
  for each row
  execute function public.finanzas_state_before_write();

-- ============================================================================
-- 3. VISTAS DE LECTURA PARA CONECTORES IA (CLAUDE, CHATGPT, ANTIGRAVITY)
-- ============================================================================

create or replace view public.bolsillo_resumen with (security_invoker = true) as
select
  f.id,
  f.version,
  f.updated_at,
  f.payload->'settings'->>'baseCurrency' as moneda_principal,
  f.payload->'settings'->>'defaultAccountId' as cuenta_predeterminada_id,
  jsonb_array_length(f.payload->'accounts') as total_cuentas,
  jsonb_array_length(f.payload->'transactions') as total_movimientos,
  jsonb_array_length(coalesce(f.payload->'transfers', '[]'::jsonb)) as total_transferencias,
  jsonb_array_length(coalesce(f.payload->'plans', '[]'::jsonb)) as total_planes,
  jsonb_array_length(f.payload->'recurring') as total_recurrentes,
  jsonb_array_length(f.payload->'lists') as total_listas
from public.finanzas_state f
where f.id = 'v1';

create or replace view public.bolsillo_cuentas with (security_invoker = true) as
select
  a->>'id' as id,
  a->>'name' as nombre,
  a->>'type' as tipo,
  a->>'currency' as moneda,
  (a->>'balance')::numeric as saldo,
  (a->'credit'->>'limit')::numeric as cupo_credito,
  (a->'credit'->>'cutDay')::int as dia_corte,
  (a->'credit'->>'payDay')::int as dia_pago,
  a->>'last4' as ultimos_4,
  (a->>'id') = (f.payload->'settings'->>'defaultAccountId') as es_predeterminada
from public.finanzas_state f,
lateral jsonb_array_elements(f.payload->'accounts') as a
where f.id = 'v1';

create or replace view public.bolsillo_movimientos with (security_invoker = true) as
select
  t->>'id' as id,
  t->>'date' as fecha,
  t->>'type' as tipo,
  t->>'description' as descripcion,
  t->>'category' as categoria,
  (t->>'amount')::numeric as monto,
  t->>'currency' as moneda,
  (t->>'amountBase')::numeric as monto_base,
  (t->>'amountAccount')::numeric as monto_cuenta,
  nullif(t->>'accountId', '') as cuenta_id,
  (
    select c->>'name'
    from jsonb_array_elements(f.payload->'accounts') as c
    where c->>'id' = t->>'accountId'
    limit 1
  ) as cuenta,
  coalesce((t->>'installments')::int, 1) as cuotas,
  t->'tags' as etiquetas,
  coalesce(t->>'note', '') as nota,
  t->>'source' as origen,
  t->>'createdAt' as creado_en
from public.finanzas_state f,
lateral jsonb_array_elements(f.payload->'transactions') as t
where f.id = 'v1'
order by t->>'date' desc, t->>'createdAt' desc;

create or replace view public.bolsillo_transferencias with (security_invoker = true) as
select
  tr->>'id' as id,
  tr->>'date' as fecha,
  nullif(tr->>'fromAccountId', '') as origen_id,
  (
    select c->>'name'
    from jsonb_array_elements(f.payload->'accounts') as c
    where c->>'id' = tr->>'fromAccountId'
    limit 1
  ) as origen,
  tr->>'toAccountId' as destino_id,
  (
    select c->>'name'
    from jsonb_array_elements(f.payload->'accounts') as c
    where c->>'id' = tr->>'toAccountId'
    limit 1
  ) as destino,
  (tr->>'amount')::numeric as monto_origen,
  tr->>'fromCurrency' as moneda_origen,
  (tr->>'toAmount')::numeric as monto_destino,
  tr->>'toCurrency' as moneda_destino,
  coalesce(tr->>'kind', 'transfer') as clase,
  tr->>'description' as descripcion
from public.finanzas_state f,
lateral jsonb_array_elements(coalesce(f.payload->'transfers', '[]'::jsonb)) as tr
where f.id = 'v1'
order by tr->>'date' desc, tr->>'createdAt' desc;

create or replace view public.bolsillo_planes with (security_invoker = true) as
select
  p->>'id' as id,
  p->>'kind' as clase,
  coalesce(p->>'name', p->>'category') as nombre_o_categoria,
  (p->>'amount')::numeric as monto_objetivo,
  p->>'currency' as moneda,
  p->>'period' as periodo,
  p->>'start' as inicio,
  p->>'end' as fin,
  coalesce((
    select sum((c->>'amount')::numeric)
    from jsonb_array_elements(coalesce(p->'contributions', '[]'::jsonb)) as c
  ), 0) as total_abonado
from public.finanzas_state f,
lateral jsonb_array_elements(coalesce(f.payload->'plans', '[]'::jsonb)) as p
where f.id = 'v1';

create or replace view public.bolsillo_recurrentes with (security_invoker = true) as
select
  r->>'id' as id,
  r->>'description' as descripcion,
  coalesce(r->>'type', 'expense') as tipo,
  (r->>'amount')::numeric as monto,
  r->>'currency' as moneda,
  r->>'category' as categoria,
  r->>'frequency' as frecuencia,
  r->>'nextDate' as proxima_fecha,
  nullif(r->>'accountId', '') as cuenta_id,
  coalesce((r->>'active')::boolean, true) as activo
from public.finanzas_state f,
lateral jsonb_array_elements(f.payload->'recurring') as r
where f.id = 'v1';

comment on view public.bolsillo_resumen is 'Resumen general de Bolsillo Financiero y versión actual del estado.';
comment on view public.bolsillo_cuentas is 'Cuentas y tarjetas registradas en Bolsillo (en tarjetas de crédito, saldo negativo representa deuda).';
comment on view public.bolsillo_movimientos is 'Historial de gastos e ingresos ordenado por fecha descendente.';
comment on view public.bolsillo_transferencias is 'Historial de transferencias entre cuentas y abonos a tarjetas de crédito.';
comment on view public.bolsillo_planes is 'Planes activos: límites de gasto (limit) y metas de ahorro (goal).';
comment on view public.bolsillo_recurrentes is 'Pagos e ingresos recurrentes configurados.';

-- ============================================================================
-- 4. FUNCIONES CONTABLES ATÓMICAS PARA CONECTORES IA
-- ============================================================================

create or replace function public.bolsillo_registrar_movimiento(
  p_descripcion text,
  p_monto numeric,
  p_tipo text default 'expense',
  p_categoria text default null,
  p_cuenta text default null,
  p_fecha date default current_date,
  p_moneda text default null,
  p_cuotas integer default 1,
  p_nota text default '',
  p_etiquetas text[] default '{}'
)
returns jsonb
language plpgsql
as $$
declare
  v_payload jsonb;
  v_version bigint;
  v_base_cur text;
  v_def_acc text;
  v_tipo text;
  v_moneda text;
  v_categoria text;
  v_desc text;
  v_acc jsonb := null;
  v_acc_idx int := -1;
  v_sin_cuenta boolean := false;
  v_amount numeric;
  v_amount_base numeric;
  v_amount_acc numeric := null;
  v_new_balance numeric := null;
  v_tx_id text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  v_tx jsonb;
  v_nombres text;
begin
  select payload into v_payload from public.finanzas_state where id = 'v1' for update;
  if v_payload is null then
    raise exception 'No existe el estado inicial id = v1 en finanzas_state';
  end if;

  v_amount := round(p_monto, 2);
  if v_amount is null or v_amount <= 0 or v_amount > 90071992547409 then
    raise exception 'El monto debe ser mayor que 0';
  end if;

  v_tipo := case
    when lower(trim(coalesce(p_tipo, 'expense'))) in ('income', 'ingreso', 'entrada') then 'income'
    when lower(trim(coalesce(p_tipo, 'expense'))) in ('expense', 'gasto', 'salida', 'compra') then 'expense'
    else null
  end;
  if v_tipo is null then
    raise exception 'p_tipo inválido (%): usa expense/gasto o income/ingreso', p_tipo;
  end if;

  v_base_cur := coalesce(v_payload->'settings'->>'baseCurrency', 'COP');
  v_def_acc := v_payload->'settings'->>'defaultAccountId';
  v_moneda := upper(trim(coalesce(nullif(p_moneda, ''), v_base_cur)));
  v_desc := left(trim(coalesce(p_descripcion, '')), 120);
  v_categoria := nullif(trim(coalesce(p_categoria, '')), '');
  if v_categoria is null then
    v_categoria := case when v_tipo = 'income' then 'Otros ingresos' else 'Otros' end;
  end if;
  if v_desc = '' then
    v_desc := v_categoria;
  end if;

  if p_cuenta is not null and public.bolsillo_norm(p_cuenta) in ('', 'sin cuenta', 'ninguna', 'null') then
    v_sin_cuenta := true;
  end if;

  if not v_sin_cuenta then
    if p_cuenta is not null then
      select elem, ord - 1 into v_acc, v_acc_idx
      from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
      where elem->>'id' = trim(p_cuenta)
         or public.bolsillo_norm(elem->>'name') = public.bolsillo_norm(p_cuenta)
      limit 1;

      if v_acc is null then
        select string_agg(elem->>'name', ', ') into v_nombres
        from jsonb_array_elements(v_payload->'accounts') as elem;
        raise exception 'No existe la cuenta "%". Cuentas disponibles: %', p_cuenta, coalesce(v_nombres, '(ninguna)');
      end if;
    elsif v_def_acc is not null then
      select elem, ord - 1 into v_acc, v_acc_idx
      from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
      where elem->>'id' = v_def_acc and elem->>'type' <> 'credito'
      limit 1;
    end if;
  end if;

  if v_acc is not null and v_acc->>'type' = 'credito' and v_tipo = 'income' then
    raise exception 'Para pagar una tarjeta de crédito usa public.bolsillo_transferir en lugar de un ingreso';
  end if;
  if coalesce(p_cuotas, 1) < 1 or coalesce(p_cuotas, 1) > 120
     or (coalesce(p_cuotas, 1) > 1 and (v_acc is null or v_acc->>'type' <> 'credito')) then
    raise exception 'Las cuotas (1 a 120) solo se permiten en compras con tarjeta de crédito';
  end if;

  v_amount_base := public.bolsillo_convertir_moneda(v_amount, v_moneda, v_base_cur, v_payload->'rates');
  if v_acc is not null then
    v_amount_acc := public.bolsillo_convertir_moneda(v_amount, v_moneda, v_acc->>'currency', v_payload->'rates');
    v_new_balance := round(
      ((v_acc->>'balance')::numeric + (case when v_tipo = 'income' then 1 else -1 end) * v_amount_acc),
      2
    );
    v_payload := jsonb_set(v_payload, array['accounts', v_acc_idx::text, 'balance'], to_jsonb(v_new_balance));
  end if;

  v_tx := jsonb_build_object(
    'id', v_tx_id,
    'type', v_tipo,
    'amount', v_amount,
    'currency', v_moneda,
    'amountBase', v_amount_base,
    'accountId', case when v_acc is not null then to_jsonb(v_acc->>'id') else 'null'::jsonb end,
    'installments', coalesce(p_cuotas, 1),
    'amountAccount', case when v_amount_acc is not null then to_jsonb(v_amount_acc) else 'null'::jsonb end,
    'description', v_desc,
    'note', left(trim(coalesce(p_nota, '')), 500),
    'category', v_categoria,
    'date', to_char(coalesce(p_fecha, current_date), 'YYYY-MM-DD'),
    'tags', coalesce(to_jsonb(p_etiquetas), '[]'::jsonb),
    'source', 'conector',
    'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  v_payload := jsonb_set(v_payload, '{transactions}', (v_payload->'transactions') || jsonb_build_array(v_tx));

  update public.finanzas_state
  set payload = v_payload
  where id = 'v1'
  returning version into v_version;

  return jsonb_build_object(
    'ok', true,
    'version', v_version,
    'movimiento', v_tx,
    'cuenta', case when v_acc is not null then v_acc->>'name' else null end,
    'nuevo_saldo_cuenta', v_new_balance
  );
end;
$$;

create or replace function public.bolsillo_transferir(
  p_monto numeric,
  p_origen text,
  p_destino text,
  p_descripcion text default null,
  p_fecha date default current_date,
  p_moneda text default null,
  p_crear_bolsillo boolean default false
)
returns jsonb
language plpgsql
as $$
declare
  v_payload jsonb;
  v_version bigint;
  v_from jsonb;
  v_from_idx int;
  v_to jsonb;
  v_to_idx int;
  v_src_cur text;
  v_amount numeric := round(p_monto, 2);
  v_from_amt numeric;
  v_to_amt numeric;
  v_new_from_bal numeric;
  v_new_to_bal numeric;
  v_tr_id text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  v_pocket_id text;
  v_tr jsonb;
begin
  select payload into v_payload from public.finanzas_state where id = 'v1' for update;
  if v_payload is null then
    raise exception 'No existe el estado inicial id = v1 en finanzas_state';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount > 90071992547409 then
    raise exception 'El monto a transferir debe ser mayor que 0';
  end if;

  select elem, ord - 1 into v_from, v_from_idx
  from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
  where elem->>'id' = trim(coalesce(p_origen, ''))
     or public.bolsillo_norm(elem->>'name') = public.bolsillo_norm(p_origen)
  limit 1;
  if v_from is null then
    raise exception 'Cuenta de origen "%" no encontrada', p_origen;
  end if;
  if v_from->>'type' = 'credito' then
    raise exception 'El origen no puede ser una tarjeta de crédito';
  end if;

  select elem, ord - 1 into v_to, v_to_idx
  from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
  where elem->>'id' = trim(coalesce(p_destino, ''))
     or public.bolsillo_norm(elem->>'name') = public.bolsillo_norm(p_destino)
  limit 1;

  if v_to is null then
    if p_crear_bolsillo and length(trim(coalesce(p_destino, ''))) > 0 then
      v_pocket_id := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
      v_to := jsonb_build_object(
        'id', v_pocket_id,
        'name', left(trim(p_destino), 40),
        'type', 'bolsillo',
        'currency', v_from->>'currency',
        'balance', 0,
        'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      );
      v_to_idx := jsonb_array_length(v_payload->'accounts');
      v_payload := jsonb_set(v_payload, '{accounts}', (v_payload->'accounts') || jsonb_build_array(v_to));
    else
      raise exception 'Cuenta de destino "%" no encontrada (pasa p_crear_bolsillo := true si deseas crearla como bolsillo)', p_destino;
    end if;
  end if;

  if (v_from->>'id') = (v_to->>'id') then
    raise exception 'Elige dos cuentas diferentes';
  end if;

  v_src_cur := upper(trim(coalesce(nullif(p_moneda, ''), v_from->>'currency')));
  v_from_amt := public.bolsillo_convertir_moneda(v_amount, v_src_cur, v_from->>'currency', v_payload->'rates');
  v_to_amt := public.bolsillo_convertir_moneda(v_amount, v_src_cur, v_to->>'currency', v_payload->'rates');
  if v_from_amt <= 0 or v_to_amt <= 0 then
    raise exception 'El monto es demasiado pequeño al convertirlo de moneda';
  end if;

  v_new_from_bal := round(((v_from->>'balance')::numeric - v_from_amt), 2);
  v_new_to_bal := round(((v_to->>'balance')::numeric + v_to_amt), 2);

  v_payload := jsonb_set(v_payload, array['accounts', v_from_idx::text, 'balance'], to_jsonb(v_new_from_bal));
  v_payload := jsonb_set(v_payload, array['accounts', v_to_idx::text, 'balance'], to_jsonb(v_new_to_bal));

  v_tr := jsonb_build_object(
    'id', v_tr_id,
    'fromAccountId', v_from->>'id',
    'toAccountId', v_to->>'id',
    'amount', v_from_amt,
    'fromCurrency', v_from->>'currency',
    'toAmount', v_to_amt,
    'toCurrency', v_to->>'currency',
    'description', left(trim(coalesce(nullif(p_descripcion, ''),
      case when v_to->>'type' = 'credito' then 'Abono a ' || (v_to->>'name')
           else 'Transferencia de ' || (v_from->>'name') || ' a ' || (v_to->>'name') end
    )), 120),
    'date', to_char(coalesce(p_fecha, current_date), 'YYYY-MM-DD'),
    'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  if v_to->>'type' = 'credito' then
    v_tr := v_tr || '{"kind":"creditPayment"}'::jsonb;
  end if;

  v_payload := jsonb_set(v_payload, '{transfers}', coalesce(v_payload->'transfers', '[]'::jsonb) || jsonb_build_array(v_tr));

  update public.finanzas_state
  set payload = v_payload
  where id = 'v1'
  returning version into v_version;

  return jsonb_build_object(
    'ok', true,
    'version', v_version,
    'transferencia', v_tr,
    'nuevo_saldo_origen', v_new_from_bal,
    'nuevo_saldo_destino', v_new_to_bal
  );
end;
$$;

create or replace function public.bolsillo_eliminar_movimiento(p_id text)
returns jsonb
language plpgsql
as $$
declare
  v_payload jsonb;
  v_version bigint;
  v_tx jsonb;
  v_acc jsonb;
  v_acc_idx int;
  v_delta numeric;
  v_new_txs jsonb;
begin
  select payload into v_payload from public.finanzas_state where id = 'v1' for update;
  if v_payload is null then
    raise exception 'No existe el estado inicial id = v1 en finanzas_state';
  end if;

  select elem into v_tx
  from jsonb_array_elements(v_payload->'transactions') as elem
  where elem->>'id' = trim(coalesce(p_id, ''))
  limit 1;

  if v_tx is null then
    raise exception 'Movimiento con id "%" no encontrado', p_id;
  end if;
  if v_tx ? 'statementCharge' and v_tx->>'statementCharge' is not null then
    raise exception 'No se puede eliminar directamente un cargo de extracto de tarjeta';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_payload->'transactions') as r
    where r->>'refundOf' = (v_tx->>'id')
  ) then
    raise exception 'Elimina primero las devoluciones vinculadas a esta compra';
  end if;

  if v_tx->>'accountId' is not null and v_tx->>'amountAccount' is not null then
    select elem, ord - 1 into v_acc, v_acc_idx
    from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
    where elem->>'id' = (v_tx->>'accountId')
    limit 1;

    if v_acc is not null then
      v_delta := (case when v_tx->>'type' = 'income' then -1 else 1 end) * (v_tx->>'amountAccount')::numeric;
      v_payload := jsonb_set(
        v_payload,
        array['accounts', v_acc_idx::text, 'balance'],
        to_jsonb(round(((v_acc->>'balance')::numeric + v_delta), 2))
      );
    end if;
  end if;

  select coalesce(jsonb_agg(elem), '[]'::jsonb) into v_new_txs
  from jsonb_array_elements(v_payload->'transactions') as elem
  where elem->>'id' <> (v_tx->>'id');

  v_payload := jsonb_set(v_payload, '{transactions}', v_new_txs);

  update public.finanzas_state
  set payload = v_payload
  where id = 'v1'
  returning version into v_version;

  return jsonb_build_object('ok', true, 'version', v_version, 'eliminado', v_tx);
end;
$$;

create or replace function public.bolsillo_ajustar_saldo(
  p_cuenta text,
  p_nuevo_saldo numeric
)
returns jsonb
language plpgsql
as $$
declare
  v_payload jsonb;
  v_version bigint;
  v_acc jsonb;
  v_acc_idx int;
  v_saldo numeric := round(p_nuevo_saldo, 2);
begin
  select payload into v_payload from public.finanzas_state where id = 'v1' for update;
  if v_payload is null then
    raise exception 'No existe el estado inicial id = v1 en finanzas_state';
  end if;
  if v_saldo is null or abs(v_saldo) > 90071992547409 then
    raise exception 'Saldo inválido';
  end if;

  select elem, ord - 1 into v_acc, v_acc_idx
  from jsonb_array_elements(v_payload->'accounts') with ordinality as arr(elem, ord)
  where elem->>'id' = trim(coalesce(p_cuenta, ''))
     or public.bolsillo_norm(elem->>'name') = public.bolsillo_norm(p_cuenta)
  limit 1;

  if v_acc is null then
    raise exception 'Cuenta "%" no encontrada', p_cuenta;
  end if;

  v_payload := jsonb_set(v_payload, array['accounts', v_acc_idx::text, 'balance'], to_jsonb(v_saldo));

  update public.finanzas_state
  set payload = v_payload
  where id = 'v1'
  returning version into v_version;

  return jsonb_build_object(
    'ok', true,
    'version', v_version,
    'cuenta', v_acc->>'name',
    'saldo_anterior', (v_acc->>'balance')::numeric,
    'nuevo_saldo', v_saldo
  );
end;
$$;

comment on function public.bolsillo_registrar_movimiento(text, numeric, text, text, text, date, text, integer, text, text[]) is
  'Registra un gasto (expense/gasto) o ingreso (income/ingreso) en Bolsillo y actualiza automáticamente el saldo de la cuenta.';
comment on function public.bolsillo_transferir(numeric, text, text, text, date, text, boolean) is
  'Transfiere saldo entre dos cuentas o registra un abono a tarjeta de crédito actualizando ambos saldos.';
comment on function public.bolsillo_eliminar_movimiento(text) is
  'Elimina un movimiento por su ID y revierte su efecto en el saldo de la cuenta.';
comment on function public.bolsillo_ajustar_saldo(text, numeric) is
  'Ajusta directamente el saldo de una cuenta (en tarjetas de crédito, usa valor negativo para deuda).';

-- ============================================================================
-- 5. PERMISOS ESTRICTOS (BLOQUEADO A CLAVES PÚBLICAS, ABIERTO A CONECTORES/SERVER)
-- ============================================================================

revoke all on table
  public.bolsillo_resumen,
  public.bolsillo_cuentas,
  public.bolsillo_movimientos,
  public.bolsillo_transferencias,
  public.bolsillo_planes,
  public.bolsillo_recurrentes
from public, anon, authenticated;

grant select on table
  public.bolsillo_resumen,
  public.bolsillo_cuentas,
  public.bolsillo_movimientos,
  public.bolsillo_transferencias,
  public.bolsillo_planes,
  public.bolsillo_recurrentes
to postgres, service_role;

revoke all on function
  public.bolsillo_norm(text),
  public.bolsillo_convertir_moneda(numeric, text, text, jsonb),
  public.finanzas_state_before_write(),
  public.bolsillo_registrar_movimiento(text, numeric, text, text, text, date, text, integer, text, text[]),
  public.bolsillo_transferir(numeric, text, text, text, date, text, boolean),
  public.bolsillo_eliminar_movimiento(text),
  public.bolsillo_ajustar_saldo(text, numeric)
from public, anon, authenticated;

grant execute on function
  public.bolsillo_norm(text),
  public.bolsillo_convertir_moneda(numeric, text, text, jsonb),
  public.finanzas_state_before_write(),
  public.bolsillo_registrar_movimiento(text, numeric, text, text, text, date, text, integer, text, text[]),
  public.bolsillo_transferir(numeric, text, text, text, date, text, boolean),
  public.bolsillo_eliminar_movimiento(text),
  public.bolsillo_ajustar_saldo(text, numeric)
to postgres, service_role;
