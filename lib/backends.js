// Backends en la nube: cada uno entrega { store, ownerSession } a partir de las variables de entorno.
// Los usan el servidor y scripts/migrar-a-supabase.mjs.
import fs from 'node:fs';
import { realtimeStore, supabaseStore } from './storage.js';
import { createOwnerSession } from './session.js';
import { createSupabaseSession } from './supabase-session.js';

/** Firebase Realtime Database + Firebase Auth. Se conserva para migrar los datos y para volver atrás si hace falta. */
export async function createFirebaseBackend(env, { secure, httpError, renderOrigin }) {
  const { FIREBASE_PROJECT_ID, FIREBASE_DATABASE_URL, FIREBASE_OWNER_UID: ownerUid, FIREBASE_WEB_API_KEY: webKey } = env;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_DATABASE_URL || !ownerUid || !webKey) throw new Error('Completa las cuatro variables FIREBASE_* indicadas en .env.example');
  const database = new URL(FIREBASE_DATABASE_URL);
  if (database.protocol !== 'https:' || !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(database.hostname) || database.username || database.password || database.port || database.pathname !== '/' || database.search || database.hash) throw new Error('FIREBASE_DATABASE_URL debe ser la URL raíz oficial de Realtime Database');
  const { initializeApp, applicationDefault, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const serviceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const credentialPath = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credentialPath?.trimStart().startsWith('{')) {
    throw new Error('GOOGLE_APPLICATION_CREDENTIALS debe contener la ruta al archivo de credenciales');
  }
  let credentialJson = serviceAccount;
  if (credentialPath) {
    try {
      credentialJson = fs.readFileSync(credentialPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('No se encontró el archivo de GOOGLE_APPLICATION_CREDENTIALS. Revisa el nombre en Secret Files y la ruta.');
      throw new Error('No se pudo leer el archivo de GOOGLE_APPLICATION_CREDENTIALS.');
    }
  }
  let credential;
  if (credentialPath || serviceAccount) {
    const source = credentialPath ? 'El archivo de GOOGLE_APPLICATION_CREDENTIALS' : 'FIREBASE_SERVICE_ACCOUNT_JSON';
    try {
      const account = JSON.parse(credentialJson.replace(/^﻿/, ''));
      const usesAdc = credentialPath && ['authorized_user', 'external_account', 'external_account_authorized_user', 'impersonated_service_account'].includes(account.type);
      credential = usesAdc ? applicationDefault() : cert(account);
    } catch {
      throw new Error(`${source} debe contener un JSON de credenciales válido y completo.`);
    }
  } else if (renderOrigin) {
    throw new Error('Configura el archivo secreto de Firebase y GOOGLE_APPLICATION_CREDENTIALS en Render.');
  } else {
    credential = applicationDefault();
  }
  const auth = getAuth(initializeApp({ projectId: FIREBASE_PROJECT_ID, credential }));
  const ownerSession = createOwnerSession({ auth, ownerUid, webKey, secure, httpError });
  const store = realtimeStore(new URL('/finanzas/v1.json', database), async () => {
    try {
      return (await credential.getAccessToken()).access_token;
    } catch (error) {
      const reason = error.response?.data?.error;
      if (reason === 'invalid_grant' || reason === 'invalid_client') {
        throw new Error('Google rechazó la credencial de Firebase. Verifica que la clave sea nueva y esté activa y que la cuenta de servicio esté habilitada.');
      }
      throw new Error('No se pudo autenticar la cuenta de servicio de Firebase. Revisa la credencial configurada.');
    }
  });
  return { store, ownerSession };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Valida la configuración de Supabase y devuelve la URL del proyecto. */
export function supabaseConfig(env) {
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY, SUPABASE_OWNER_ID } = env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !SUPABASE_ANON_KEY || !SUPABASE_OWNER_ID) {
    throw new Error('Completa SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY y SUPABASE_OWNER_ID (ver .env.example)');
  }
  const url = new URL(SUPABASE_URL);
  // HTTP solo para Supabase local (supabase start en 127.0.0.1)
  const localDev = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !localDev) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SUPABASE_URL debe ser la URL del proyecto, por ejemplo https://abcd1234.supabase.co');
  }
  if (!UUID.test(SUPABASE_OWNER_ID)) throw new Error('SUPABASE_OWNER_ID debe ser el UUID de tu usuario en Authentication → Users');
  if (SUPABASE_SERVICE_KEY === SUPABASE_ANON_KEY) throw new Error('SUPABASE_SERVICE_KEY debe ser la clave secreta, no la pública');
  return { url, serviceKey: SUPABASE_SERVICE_KEY, anonKey: SUPABASE_ANON_KEY, ownerId: SUPABASE_OWNER_ID.toLowerCase() };
}

/** Supabase Postgres (una fila con el historial) + Supabase Auth. */
export function createSupabaseBackend(env, { secure, httpError, request = fetch }) {
  const { url, serviceKey, anonKey, ownerId } = supabaseConfig(env);
  const syncMs = env.SUPABASE_SYNC_MS !== undefined && env.SUPABASE_SYNC_MS !== '' ? Number(env.SUPABASE_SYNC_MS) : undefined;
  const storeOpts = Number.isFinite(syncMs) && syncMs >= 0 ? { syncCheckMs: syncMs } : {};
  const store = supabaseStore({ url, key: serviceKey, table: env.SUPABASE_TABLE || 'finanzas_state' }, request, storeOpts);
  const ownerSession = createSupabaseSession({ url, anonKey, ownerId, secure, httpError, jwtSecret: env.SUPABASE_JWT_SECRET || '', request });
  return { store, ownerSession };
}
