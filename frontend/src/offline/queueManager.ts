import type { EntityType, OperationType, SyncQueueItem } from '@/types/models';
import { generateUuid, getOrCreateDeviceId } from '@/utils/formatters';
import { getActiveDb, isQuotaExceededError } from '@/services/indexedDbService';

function getDependencyOrder(op: SyncQueueItem): number {
  if (op.operation_type === 'CREATE' && op.entity_type === 'KOSTUM') return 1;
  if (op.operation_type === 'STOCK_ADJUSTMENT') return 2;
  if (op.operation_type === 'UPDATE' && op.entity_type === 'KOSTUM') return 3;
  if (op.operation_type === 'BORROW') return 4;
  if (op.operation_type === 'RETURN') return 5;
  if (op.operation_type === 'MAINTENANCE') return 6;
  if (op.operation_type === 'ARCHIVE') return 7;
  return 10;
}

export function sortQueueByDependency(items: SyncQueueItem[]): SyncQueueItem[] {
  return [...items].sort((a, b) => {
    const pDiff = getDependencyOrder(a) - getDependencyOrder(b);
    if (pDiff !== 0) return pDiff;
    return a.created_at.localeCompare(b.created_at);
  });
}

export async function enqueueSyncOperation(params: {
  entity_type: EntityType;
  entity_id: string;
  operation_type: OperationType;
  payload: Record<string, unknown>;
  base_version: number;
  operation_id?: string;
}): Promise<SyncQueueItem> {
  const db = getActiveDb();
  const item: SyncQueueItem = {
    operation_id: params.operation_id || generateUuid(),
    entity_type: params.entity_type,
    entity_id: params.entity_id,
    operation_type: params.operation_type,
    payload: params.payload,
    base_version: params.base_version,
    created_at: new Date().toISOString(),
    device_id: getOrCreateDeviceId(),
    sync_status: 'PENDING',
    retry_count: 0,
    error_message: '',
  };

  try {
    await db.syncQueue.put(item);
    return item;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new Error(
        'Penyimpanan lokal perangkat penuh. Bersihkan cache riwayat lama di Pengaturan sebelum mencatat transaksi offline baru.'
      );
    }
    throw err;
  }
}

export async function getPendingQueueItems(): Promise<SyncQueueItem[]> {
  const db = getActiveDb();
  const all = await db.syncQueue.toArray();
  return sortQueueByDependency(
    all.filter((item) => item.sync_status === 'PENDING' || item.sync_status === 'FAILED')
  );
}

export async function getAllQueueItems(): Promise<SyncQueueItem[]> {
  const db = getActiveDb();
  const all = await db.syncQueue.toArray();
  return sortQueueByDependency(all);
}

export async function getQueueCounts(): Promise<{
  pending: number;
  failed: number;
  conflict: number;
  total: number;
}> {
  const db = getActiveDb();
  const all = await db.syncQueue.toArray();
  let pending = 0;
  let failed = 0;
  let conflict = 0;
  for (const item of all) {
    if (item.sync_status === 'PENDING' || item.sync_status === 'SYNCING') pending++;
    else if (item.sync_status === 'FAILED') failed++;
    else if (item.sync_status === 'CONFLICT') conflict++;
  }
  return { pending, failed, conflict, total: all.length };
}

export async function removeQueueItem(operationId: string): Promise<void> {
  const db = getActiveDb();
  await db.syncQueue.delete(operationId);
}
