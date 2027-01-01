import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'warning' | 'danger' | 'info';
  title: string;
  description?: string;
}

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.tone}`}>
          <div style={{ marginTop: 2 }}>
            {t.tone === 'success' && <CheckCircle2 size={17} color="#34d399" />}
            {t.tone === 'warning' && <AlertTriangle size={17} color="#fbbf24" />}
            {t.tone === 'danger' && <XCircle size={17} color="#fb7185" />}
            {t.tone === 'info' && <Info size={17} color="#38bdf8" />}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700 }}>{t.title}</div>
            {t.description && (
              <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 2 }}>{t.description}</div>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            style={{
              border: 0,
              background: 'transparent',
              color: '#94a3b8',
              cursor: 'pointer',
              padding: 2,
            }}
            aria-label="Tutup notifikasi"
          >
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
};
