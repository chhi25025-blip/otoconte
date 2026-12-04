import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Firestore,
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { Project } from '../types';

export interface CloudUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export const ENV_LOCAL_TEMPLATE = `VITE_FIREBASE_API_KEY=your-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_APP_ID=1:000000000000:web:xxxxxxxxxxxx`;

export const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}`;

interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let cachedServices: FirebaseServices | null = null;
let redirectChecked = false;

function readEnvMap(
  env?: Record<string, string | undefined>
): Record<string, string | undefined> {
  if (env) return env;
  return import.meta.env as unknown as Record<string, string | undefined>;
}

/**
 * Reads Firebase Web SDK config from Vite env vars.
 * Returns null if any required key is missing or blank.
 */
export function readFirebaseConfigFromEnv(
  env?: Record<string, string | undefined>
): FirebaseWebConfig | null {
  const source = readEnvMap(env);
  const apiKey = (source.VITE_FIREBASE_API_KEY || '').trim();
  const authDomain = (source.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
  const projectId = (source.VITE_FIREBASE_PROJECT_ID || '').trim();
  const appId = (source.VITE_FIREBASE_APP_ID || '').trim();

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  const storageBucket = (source.VITE_FIREBASE_STORAGE_BUCKET || '').trim();
  const messagingSenderId = (
    source.VITE_FIREBASE_MESSAGING_SENDER_ID || ''
  ).trim();

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
  };
}

export function isFirebaseConfigured(
  env?: Record<string, string | undefined>
): boolean {
  return readFirebaseConfigFromEnv(env) !== null;
}

/**
 * Recursively removes keys with `undefined` values because Cloud Firestore
 * rejects `undefined` anywhere inside document payloads.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue;
    output[key] = stripUndefinedDeep(val);
  }
  return output as T;
}

export function getProjectTimestampMs(
  project: Pick<Project, 'createdAt' | 'updatedAt'>
): number {
  const raw = project.updatedAt || project.createdAt;
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Merges local and remote projects using updatedAt (falling back to createdAt).
 * When remote already has projects, untouched local default samples (`sample-*`
 * without `updatedAt`) are not pushed or resurrected onto remote.
 */
export function mergeProjects(
  localProjects: Project[],
  remoteProjects: Project[]
): { merged: Project[]; toPush: Project[] } {
  const localMap = new Map<string, Project>();
  for (const p of localProjects) {
    localMap.set(p.id, p);
  }
  const remoteMap = new Map<string, Project>();
  for (const p of remoteProjects) {
    remoteMap.set(p.id, p);
  }

  const hasRemote = remoteProjects.length > 0;
  const merged: Project[] = [];
  const toPush: Project[] = [];
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (!local && remote) {
      merged.push(remote);
      continue;
    }

    if (local && !remote) {
      const isUntouchedSample = id.startsWith('sample-') && !local.updatedAt;
      if (hasRemote && isUntouchedSample) {
        continue;
      }
      merged.push(local);
      toPush.push(local);
      continue;
    }

    if (local && remote) {
      const localTs = getProjectTimestampMs(local);
      const remoteTs = getProjectTimestampMs(remote);
      if (localTs > remoteTs) {
        merged.push(local);
        toPush.push(local);
      } else {
        merged.push(remote);
      }
    }
  }

  merged.sort((a, b) => getProjectTimestampMs(b) - getProjectTimestampMs(a));
  return { merged, toPush };
}

function toCloudUser(user: User | null): CloudUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

function getFirebaseServices(): FirebaseServices | null {
  if (cachedServices) return cachedServices;
  const config = readFirebaseConfigFromEnv();
  if (!config) return null;

  const effectiveConfig: FirebaseWebConfig =
    typeof window !== 'undefined' &&
    window.location.hostname === 'otoconte.vercel.app'
      ? { ...config, authDomain: 'otoconte.vercel.app' }
      : config;

  const app = getApps().length > 0 ? getApp() : initializeApp(effectiveConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  cachedServices = { app, auth, db };
  return cachedServices;
}

export function subscribeCloudAuth(
  onUser: (user: CloudUser | null) => void
): () => void {
  const services = getFirebaseServices();
  if (!services) {
    onUser(null);
    return () => {};
  }

  if (!redirectChecked) {
    redirectChecked = true;
    void getRedirectResult(services.auth).catch(() => null);
  }

  return onAuthStateChanged(services.auth, (user) => {
    onUser(toCloudUser(user));
  });
}

function getErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : '';
  }
  return '';
}

export async function signInWithGoogle(): Promise<CloudUser | null> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error(
      'Firebase が未設定です。.env.local（またはデプロイ先環境変数）を設定してください。'
    );
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(services.auth, provider);
    return toCloudUser(credential.user);
  } catch (err) {
    const code = getErrorCode(err);
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(services.auth, provider);
      return null;
    }
    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request'
    ) {
      return null;
    }
    throw err;
  }
}

export async function signOutCloud(): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;
  await signOut(services.auth);
}

export async function fetchCloudProjects(uid: string): Promise<Project[]> {
  const services = getFirebaseServices();
  if (!services) return [];
  const snap = await getDocs(collection(services.db, 'users', uid, 'projects'));
  const projects: Project[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data() as Partial<Project>;
    if (data && typeof data.id === 'string' && Array.isArray(data.shots)) {
      projects.push(data as Project);
    }
  });
  return projects;
}

export async function upsertCloudProject(
  uid: string,
  project: Project
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;
  const payload = stripUndefinedDeep<Project>({
    ...project,
    updatedAt: project.updatedAt || project.createdAt,
  });
  await setDoc(doc(services.db, 'users', uid, 'projects', project.id), payload);
}

export async function deleteCloudProject(
  uid: string,
  projectId: string
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const sbSnap = await getDocs(
    collection(services.db, 'users', uid, 'projects', projectId, 'storyboards')
  );
  const refs = sbSnap.docs.map((d) => d.ref);
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(services.db);
    for (const ref of refs.slice(i, i + 400)) {
      batch.delete(ref);
    }
    await batch.commit();
  }

  await deleteDoc(doc(services.db, 'users', uid, 'projects', projectId));
}

export async function fetchCloudStoryboards(
  uid: string,
  projectId: string
): Promise<Record<string, [string, string, string]> | null> {
  const services = getFirebaseServices();
  if (!services) return null;

  const snap = await getDocs(
    collection(services.db, 'users', uid, 'projects', projectId, 'storyboards')
  );
  const result: Record<string, [string, string, string]> = {};
  snap.forEach((docSnap) => {
    const data = docSnap.data() as {
      shotId?: unknown;
      frames?: unknown;
    };
    const shotId =
      typeof data.shotId === 'string' ? data.shotId : docSnap.id;
    if (
      Array.isArray(data.frames) &&
      data.frames.length === 3 &&
      data.frames.every((f) => typeof f === 'string')
    ) {
      result[shotId] = [data.frames[0], data.frames[1], data.frames[2]];
    }
  });

  return Object.keys(result).length > 0 ? result : null;
}

export async function uploadCloudStoryboards(
  uid: string,
  projectId: string,
  frames: Record<string, [string, string, string]>
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const sbCollection = collection(
    services.db,
    'users',
    uid,
    'projects',
    projectId,
    'storyboards'
  );
  const existingSnap = await getDocs(sbCollection);
  const nextKeys = new Set(Object.keys(frames));
  const nowIso = new Date().toISOString();

  type BatchOp =
    | { kind: 'delete'; shotId: string }
    | { kind: 'set'; shotId: string; tuple: [string, string, string] };

  const ops: BatchOp[] = [];
  existingSnap.forEach((docSnap) => {
    if (!nextKeys.has(docSnap.id)) {
      ops.push({ kind: 'delete', shotId: docSnap.id });
    }
  });
  for (const [shotId, tuple] of Object.entries(frames)) {
    ops.push({ kind: 'set', shotId, tuple });
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(services.db);
    for (const op of ops.slice(i, i + 400)) {
      const ref = doc(sbCollection, op.shotId);
      if (op.kind === 'delete') {
        batch.delete(ref);
      } else {
        batch.set(ref, {
          shotId: op.shotId,
          frames: op.tuple,
          updatedAt: nowIso,
        });
      }
    }
    await batch.commit();
  }
}
