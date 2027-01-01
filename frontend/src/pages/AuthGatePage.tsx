import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  KeyRound,
  Lock,
  LogIn,
  Settings,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { UsePenyeAppResult } from '@/hooks/usePenyeApp';
import { formatDateTimeId } from '@/utils/formatters';
import { isGoogleConfigReady } from '@/services/googleAuthService';
import { PenyeLogo } from '@/components/PenyeLogo';

export const AuthGatePage: React.FC<{ app: UsePenyeAppResult }> = ({ app }) => {
  const isLocked = Boolean(app.account?.isLocked);
  const configReady = isGoogleConfigReady();

  const [tab, setTab] = useState<'login' | 'config'>(configReady ? 'login' : 'config');
  const [clientId, setClientId] = useState(app.googleConfig.clientId);
  const [scriptId, setScriptId] = useState(app.googleConfig.scriptId);
  const [devMode, setDevMode] = useState(app.googleConfig.devMode);
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!clientId.trim() || !scriptId.trim()) {
      setErrorMsg('Google OAuth Client ID dan Apps Script ID wajib diisi.');
      return;
    }
    app.updateGoogleConfig({
      clientId: clientId.trim(),
      scriptId: scriptId.trim(),
      devMode,
    });
    setTab('login');
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const ok = await app.unlockSession(pinInput);
    if (!ok) {
      setErrorMsg('PIN sesi lokal salah. Coba lagi atau lakukan login ulang dengan Google.');
    } else {
      setPinInput('');
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    try {
      await app.signInWithGoogle(app.account?.email);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal login dengan Google.');
    }
  };

  if (isLocked && app.account) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-card-header">
            <PenyeLogo size={42} />
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Sesi Lokal Penye Dikunci</h1>
              <div style={{ fontSize: 12.5, color: '#cbd5e1', marginTop: 2 }}>
                {app.account.name} ({app.account.email})
              </div>
            </div>
          </div>
          <div className="auth-card-body">
            <div className="alert-banner info">
              <div className="alert-banner-content">
                <Lock size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  Token cloud telah dibersihkan. Buka sesi lokal untuk melihat atau mencatat data
                  offline, atau login ulang dengan Google untuk sinkronisasi online.
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="alert-banner danger" role="alert">
                <div className="alert-banner-content">
                  <AlertTriangle size={16} />
                  <span>{errorMsg}</span>
                </div>
              </div>
            )}

            <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {app.account.pinHash ? (
                <div className="form-field">
                  <label className="form-label" htmlFor="unlock-pin">
                    PIN Kunci Lokal
                  </label>
                  <input
                    id="unlock-pin"
                    type="password"
                    className="input"
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="Masukkan PIN sesi lokal"
                    autoFocus
                  />
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  Belum ada PIN lokal yang diatur. Klik tombol di bawah untuk membuka kembali sesi
                  perangkat ini.
                </p>
              )}

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                  <KeyRound size={15} /> Buka Sesi Offline Lokal
                </button>
                <button
                  type="button"
                  className="btn btn-navy"
                  disabled={app.authBusy}
                  onClick={handleGoogleLogin}
                >
                  <LogIn size={15} /> {app.authBusy ? 'Menghubungkan...' : 'Login Ulang Google'}
                </button>
              </div>
            </form>

            <button type="button" className="btn btn-ghost btn-sm" onClick={app.signOut}>
              Ganti Akun Lain
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-card-header">
          <PenyeLogo size={42} />
          <div>
            <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, letterSpacing: '-0.02em' }}>
              Penye
            </h1>
            <div style={{ fontSize: 12.5, color: '#cbd5e1', marginTop: 2 }}>
              Sistem Pencatatan & Pelaporan Data Kostum Hybrid Offline-Online
            </div>
          </div>
        </div>

        <div className="tab-bar">
          <button
            type="button"
            className={`tab-btn ${tab === 'login' ? 'active' : ''}`}
            onClick={() => setTab('login')}
          >
            Masuk & Sinkronisasi
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'config' ? 'active' : ''}`}
            onClick={() => setTab('config')}
          >
            Konfigurasi Google {configReady ? '(Siap)' : '(Diperlukan)'}
          </button>
        </div>

        <div className="auth-card-body">
          {errorMsg && (
            <div className="alert-banner danger" role="alert">
              <div className="alert-banner-content">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{errorMsg}</span>
              </div>
            </div>
          )}

          {tab === 'login' ? (
            <>
              <div className="alert-banner info">
                <div className="alert-banner-content">
                  <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <strong>Arsitektur Local-First + Google Spreadsheet.</strong> Lakukan login
                    Google secara online pada akses pertama untuk menarik data pusat dan memasang
                    cache offline PWA. Token OAuth hanya disimpan di memori sesi.
                  </div>
                </div>
              </div>

              {!configReady && (
                <div className="alert-banner warning">
                  <div className="alert-banner-content">
                    <Settings size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>Konfigurasi Google belum diisi.</strong> Masukkan OAuth Client ID dan
                      Apps Script Deployment ID pada tab Konfigurasi Google terlebih dahulu.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTab('config')}
                  >
                    Atur Sekarang
                  </button>
                </div>
              )}

              <button
                type="button"
                className="btn btn-navy"
                style={{ width: '100%', height: 44, fontSize: 14 }}
                disabled={app.authBusy || !configReady}
                onClick={handleGoogleLogin}
              >
                <LogIn size={16} />
                <span>
                  {app.authBusy
                    ? 'Memverifikasi Akun & Menyinkronkan...'
                    : 'Masuk dengan Google (Online & Sinkronisasi Awal)'}
                </span>
              </button>

              {app.deviceAccounts.length > 0 ? (
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: 'var(--navy-900)',
                      marginBottom: 8,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <UserCheck size={15} /> Sesi Perangkat Terotorisasi Sebelumnya (Mode Offline)
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {app.deviceAccounts.map((acc) => (
                      <div
                        key={acc.accountKey}
                        style={{
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: 'var(--navy-900)' }}>
                            {acc.name}{' '}
                            <span className="badge badge-info" style={{ marginLeft: 4 }}>
                              {acc.role}
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {acc.email} · Auth terakhir: {formatDateTimeId(acc.lastOnlineAuthAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => app.resumeOfflineAccount(acc.accountKey)}
                        >
                          Buka Offline
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    borderTop: '1px solid var(--border-subtle)',
                    paddingTop: 14,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    fontSize: 12.5,
                    color: 'var(--text-muted)',
                  }}
                >
                  <CloudOff size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    Data lokal belum tersedia pada perangkat ini. Lakukan login Google online
                    pertama kali agar Penye dapat mengunduh database inventaris kostum ke IndexedDB.
                  </span>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleSaveConfig} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Hubungkan frontend PWA ini ke proyek <strong>Google Cloud</strong> dan{' '}
                <strong>Google Apps Script API Executable</strong> milik Anda. Spreadsheet ID tidak
                disimpan di frontend melainkan aman di <em>Script Properties</em> Apps Script.
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="cfg-client-id">
                  Google OAuth 2.0 Client ID (Web Application)
                </label>
                <input
                  id="cfg-client-id"
                  type="text"
                  className="input mono"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="Contoh: 1234567890-xxxx.apps.googleusercontent.com"
                />
                <span className="form-hint">
                  Harus berada pada Google Cloud Project yang sama dengan proyek Google Apps Script.
                </span>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="cfg-script-id">
                  Google Apps Script ID / API Executable Deployment ID
                </label>
                <input
                  id="cfg-script-id"
                  type="text"
                  className="input mono"
                  value={scriptId}
                  onChange={(e) => setScriptId(e.target.value)}
                  placeholder="Masukkan Script ID / Deployment ID dari Apps Script"
                />
                <span className="form-hint">
                  Deploy backend sebagai <strong>API Executable</strong> dan aktifkan{' '}
                  <strong>Apps Script API</strong> di Google Cloud Console.
                </span>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={devMode}
                  onChange={(e) => setDevMode(e.target.checked)}
                />
                <span>Aktifkan devMode (hanya untuk pengujian owner Apps Script)</span>
              </label>

              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                <CheckCircle2 size={15} /> Simpan Konfigurasi Koneksi
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
