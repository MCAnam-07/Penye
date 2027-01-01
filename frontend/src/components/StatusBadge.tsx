import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { ConnectionState, SyncState } from '@/types/models';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const StatusBadge: React.FC<{
  tone: BadgeTone;
  children: React.ReactNode;
}> = ({ tone, children }) => <span className={`badge badge-${tone}`}>{children}</span>;

export const SyncRecordBadge: React.FC<{ state?: SyncState }> = ({ state }) => {
  if (!state || state === 'SYNCED') {
    return (
      <StatusBadge tone="success">
        <CheckCircle2 size={12} /> Tersinkron
      </StatusBadge>
    );
  }
  if (state === 'CONFLICT') {
    return (
      <StatusBadge tone="danger">
        <AlertTriangle size={12} /> KONFLIK
      </StatusBadge>
    );
  }
  if (state === 'FAILED') {
    return (
      <StatusBadge tone="danger">
        <XCircle size={12} /> GAGAL SYNC
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone="warning">
      <Clock size={12} /> PENDING_SYNC
    </StatusBadge>
  );
};

export function getConnectionPillMeta(state: ConnectionState): {
  label: string;
  className: string;
  icon: React.ReactNode;
} {
  switch (state) {
    case 'FULLY_SYNCED':
      return {
        label: 'FULLY SYNCED',
        className: 'synced',
        icon: <CheckCircle2 size={14} />,
      };
    case 'ONLINE':
      return {
        label: 'ONLINE',
        className: 'synced',
        icon: <CheckCircle2 size={14} />,
      };
    case 'SYNCING':
      return {
        label: 'SYNCING',
        className: 'syncing',
        icon: <RefreshCw size={14} className="spin" />,
      };
    case 'PENDING_SYNC':
      return {
        label: 'PENDING SYNC',
        className: 'pending',
        icon: <Clock size={14} />,
      };
    case 'CONFLICT_DETECTED':
      return {
        label: 'CONFLICT DETECTED',
        className: 'danger',
        icon: <AlertTriangle size={14} />,
      };
    case 'SYNC_FAILED':
      return {
        label: 'SYNC FAILED',
        className: 'danger',
        icon: <XCircle size={14} />,
      };
    case 'OFFLINE':
    default:
      return {
        label: 'OFFLINE',
        className: 'offline',
        icon: <CloudOff size={14} />,
      };
  }
}

export function getBorrowingStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'Dikembalikan':
      return 'success';
    case 'Sebagian Dikembalikan':
      return 'info';
    case 'Terlambat':
      return 'danger';
    case 'Dipinjam':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function getConditionTone(condition: string): BadgeTone {
  if (condition === 'Baik' || condition === 'Cukup Baik') return 'success';
  if (condition === 'Perlu Perawatan' || condition === 'Rusak Ringan') return 'warning';
  if (condition === 'Rusak Berat' || condition === 'Tidak Layak Pakai') return 'danger';
  return 'neutral';
}

export function getMaintenanceStatusTone(status: string): BadgeTone {
  if (status === 'Selesai') return 'success';
  if (status === 'Dalam Proses') return 'info';
  if (status === 'Dijadwalkan') return 'warning';
  return 'neutral';
}
