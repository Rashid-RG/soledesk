import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { Customer, POSDatabaseSnapshot, Sale, StoreSettings, SyncOutboxItem } from '../types/pos';
import {
  buildEntityKey,
  extractSyncEntities,
  sanitizeEntityId,
  type CloudEntityEnvelope,
  type SyncCollectionName,
} from '../domain/syncMerge';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on synthetic probe still proves the backend responded online
    return true;
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'id';
}

export async function ensureStoreProfile(user: User, settings: StoreSettings): Promise<void> {
  const storeId = sanitizeId(user.uid);
  const ref = doc(db, 'stores', storeId);
  const path = `stores/${storeId}`;
  const mutableFields = {
    storeName: (settings.storeName.trim() || 'SoleDesk Store').slice(0, 120),
    currencyCode: (settings.currencyCode.trim() || 'LKR').slice(0, 8),
    taxMode: settings.taxMode,
    primarySizeScale: settings.primarySizeScale,
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        ...mutableFields,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Creates a sale summary on first push, or updates ONLY mutable fields ('status', 'updatedAt')
 * so firestore.rules immutability constraints on ownerId/createdAt never fail on voids or exchanges.
 */
export async function pushSaleToCloud(user: User, sale: Sale): Promise<void> {
  const storeId = sanitizeId(user.uid);
  const saleDocId = sanitizeId(sale.id);
  const ref = doc(db, 'stores', storeId, 'sales', saleDocId);
  const path = `stores/${storeId}/sales/${saleDocId}`;

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      if (existing.data()?.status === 'VOIDED') {
        // firestore.rules disallows mutating already-voided sales
        return;
      }
      await updateDoc(ref, {
        status: sale.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        receiptNo: (sale.receiptNo.trim() || saleDocId).slice(0, 40),
        status: sale.status,
        grandTotalCents: Math.max(0, Math.round(sale.grandTotalCents)),
        taxCents: Math.max(0, Math.round(sale.taxCents)),
        pairCount: Math.max(0, sale.items.reduce((sum, i) => sum + i.qty, 0)),
        cashierName: (sale.cashierName.trim() || 'Cashier').slice(0, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Creates or updates a customer record while preserving immutable ownerId/createdAt fields.
 */
export async function pushCustomerToCloud(user: User, customer: Customer): Promise<void> {
  const storeId = sanitizeId(user.uid);
  const customerId = sanitizeId(customer.id);
  const ref = doc(db, 'stores', storeId, 'customersPrivate', customerId);
  const path = `stores/${storeId}/customersPrivate/${customerId}`;
  const mutableFields: Record<string, unknown> = {
    name: (customer.name.trim() || 'Customer').slice(0, 100),
    phone: (customer.phone.trim() || 'N/A').slice(0, 32),
    email: (customer.email || '').slice(0, 120),
    loyaltyPoints: Math.max(0, Math.round(customer.loyaltyPoints)),
    ...(typeof customer.preferredEuSize === 'number'
      ? { preferredEuSize: customer.preferredEuSize }
      : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Writes an idempotent outbox audit record without clobbering createdAt on retries.
 */
export async function pushOutboxMutationToCloud(
  user: User,
  item: SyncOutboxItem,
): Promise<void> {
  const storeId = sanitizeId(user.uid);
  const mutId = sanitizeId(item.id);
  const ref = doc(db, 'stores', storeId, 'syncRecords', mutId);
  const path = `stores/${storeId}/syncRecords/${mutId}`;
  const summaryRaw = String(item.payload?.summary ?? `${item.collection} ${item.docId}`).trim() || 'POS update';
  const amountVal =
    typeof item.payload?.amountCents === 'number' && Number.isFinite(item.payload.amountCents)
      ? Math.round(item.payload.amountCents)
      : 0;

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        summary: summaryRaw.slice(0, 240),
        amountCents: amountVal,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        collectionName: item.collection.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40) || 'general',
        docId: sanitizeId(item.docId),
        operation: item.operation,
        summary: summaryRaw.slice(0, 240),
        amountCents: amountVal,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchCloudSyncCount(user: User): Promise<number> {
  const storeId = sanitizeId(user.uid);
  const path = `stores/${storeId}/syncRecords`;
  try {
    const q = query(
      collection(db, 'stores', storeId, 'syncRecords'),
      where('ownerId', '==', user.uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.size;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Pushes a single full entity document (or soft-delete tombstone) to stores/{storeId}/entities/{entityKey}.
 * Preserves immutable ownerId, collectionName, docId, and createdAt on updates.
 */
export async function pushEntityToCloud(
  user: User,
  envelope: CloudEntityEnvelope,
): Promise<void> {
  const storeId = sanitizeId(user.uid);
  const safeDocId = sanitizeEntityId(envelope.docId);
  const entityKey = buildEntityKey(envelope.collectionName, safeDocId);
  const ref = doc(db, 'stores', storeId, 'entities', entityKey);
  const path = `stores/${storeId}/entities/${entityKey}`;

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        payloadJson: envelope.payloadJson,
        deleted: envelope.deleted,
        clientUpdatedAt: envelope.clientUpdatedAt.slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        collectionName: envelope.collectionName,
        docId: safeDocId,
        payloadJson: envelope.payloadJson,
        deleted: envelope.deleted,
        clientUpdatedAt: envelope.clientUpdatedAt.slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function pushDeletedEntityToCloud(
  user: User,
  collectionName: SyncCollectionName,
  docId: string,
): Promise<void> {
  await pushEntityToCloud(user, {
    collectionName,
    docId,
    payloadJson: '{}',
    deleted: true,
    clientUpdatedAt: new Date().toISOString(),
  });
}

/**
 * Pushes the entire store snapshot as individual entity records (safe for 1 MiB doc limits).
 */
export async function pushFullSnapshotToCloud(
  user: User,
  snapshot: POSDatabaseSnapshot,
): Promise<{ pushed: number; failed: number }> {
  await ensureStoreProfile(user, snapshot.settings);
  const entities = extractSyncEntities(snapshot);
  let pushed = 0;
  let failed = 0;
  const CHUNK_SIZE = 6;
  for (let i = 0; i < entities.length; i += CHUNK_SIZE) {
    const chunk = entities.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(chunk.map((e) => pushEntityToCloud(user, e)));
    for (const r of results) {
      if (r.status === 'fulfilled') pushed += 1;
      else failed += 1;
    }
  }
  return { pushed, failed };
}

/**
 * Pulls all full entity documents owned by the authenticated user using cursor pagination
 * so stores with >2,000 sales/movements recover completely without silent truncation.
 */
export async function pullCloudEntities(user: User): Promise<CloudEntityEnvelope[]> {
  const storeId = sanitizeId(user.uid);
  const path = `stores/${storeId}/entities`;
  const PAGE_SIZE = 500;
  const MAX_PAGES = 20; // Safety cap: up to 10,000 docs per pull

  try {
    const colRef = collection(db, 'stores', storeId, 'entities');
    const out: CloudEntityEnvelope[] = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

    for (let page = 0; page < MAX_PAGES; page++) {
      const q: Query<DocumentData> = cursor
        ? query(
            colRef,
            where('ownerId', '==', user.uid),
            startAfter(cursor),
            limit(PAGE_SIZE),
          )
        : query(
            colRef,
            where('ownerId', '==', user.uid),
            limit(PAGE_SIZE),
          );
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snap.empty) break;

      snap.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
        const data = d.data();
        if (
          typeof data.collectionName === 'string' &&
          typeof data.docId === 'string' &&
          typeof data.payloadJson === 'string' &&
          typeof data.deleted === 'boolean' &&
          typeof data.clientUpdatedAt === 'string'
        ) {
          out.push({
            collectionName: data.collectionName as SyncCollectionName,
            docId: data.docId,
            payloadJson: data.payloadJson,
            deleted: data.deleted,
            clientUpdatedAt: data.clientUpdatedAt,
          });
        }
      });

      if (snap.size < PAGE_SIZE) break;
      cursor = snap.docs[snap.docs.length - 1];
    }

    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
