// Copia el historial de Bolsillo de Firebase (o de un archivo) a Supabase. No modifica el origen.
// Uso:
//   npm run migrar:supabase                       lee Firebase con las variables FIREBASE_* del .env
//   npm run migrar:supabase -- --desde datos.json  usa un respaldo descargado de la app o un data/db.json
//   --reemplazar                                   permite sobrescribir una fila que ya exista en Supabase
// Necesita en el .env: SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY y SUPABASE_OWNER_ID.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseStore } from '../lib/storage.js';
import { createFirebaseBackend, supabaseConfig } from '../lib/backends.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env es opcional */ }

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const fromFile = option('--desde');
const replace = args.includes('--reemplazar');

/** JSON con las claves ordenadas, para comparar lo escrito con lo leído (jsonb no conserva el orden de las claves). */
const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

function checkFormat(data) {
  if (!data || !Array.isArray(data.transactions) || !Array.isArray(data.recurring) || !Array.isArray(data.lists) || !data.settings || !data.budgets) {
    throw new Error('Los datos de origen no tienen el formato de Bolsillo');
  }
  return data;
}

async function readSource() {
  if (fromFile) {
    const raw = JSON.parse(fs.readFileSync(fromFile, 'utf8').replace(/^﻿/, ''));
    const data = raw.format === 'finanzas-backup-v1' ? raw.data : raw;
    if (raw.format === 'finanzas-backup-v1' && !data.settings?.token) {
      console.warn('Aviso: el respaldo de la app no incluye el token de automatizaciones; tras migrar, genera uno nuevo y actualízalo en el celular.');
    }
    return { label: fromFile, data: checkFormat(data) };
  }
  const httpError = (status, message) => Object.assign(new Error(message), { status });
  const { store } = await createFirebaseBackend(process.env, { secure: true, httpError });
  const data = await store.load();
  if (!data) throw new Error('Firebase no tiene datos en /finanzas/v1');
  return { label: 'Firebase', data: checkFormat(data) };
}

try {
  const { url, serviceKey } = supabaseConfig(process.env);
  const target = supabaseStore({ url, key: serviceKey, table: process.env.SUPABASE_TABLE || 'finanzas_state' });
  const source = await readSource();
  const existing = await target.load();
  if (existing && !replace) {
    throw new Error('Supabase ya tiene datos. No se sobrescribió nada. Si de verdad quieres reemplazarlos, repite con --reemplazar.');
  }
  await target.save(source.data);
  const check = await supabaseStore({ url, key: serviceKey, table: process.env.SUPABASE_TABLE || 'finanzas_state' }).load();
  if (canonical(check) !== canonical(source.data)) throw new Error('Lo leído de Supabase no coincide con el origen. Revisa la tabla antes de usarla.');
  const d = source.data;
  console.log(`Migración completa desde ${source.label}: ${d.transactions.length} movimientos, ${(d.accounts || []).length} cuentas, `
    + `${(d.transfers || []).length} transferencias, ${(d.plans || []).length} planes, ${d.recurring.length} recurrentes, ${d.lists.length} listas.`);
  console.log('Verificado: Supabase devuelve exactamente los mismos datos. El origen no se modificó.');
} catch (error) {
  console.error('No se migró:', error.message);
  process.exit(1);
}
