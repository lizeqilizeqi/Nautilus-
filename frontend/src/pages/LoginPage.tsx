import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getNautilusApiDisplayLabel,
  LOGIN_FETCH_TIMEOUT_MS,
  resolveNautilusApiPath,
} from '../config';

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
    return true;
  }
  return false;
}

interface LoginPageProps {
  onLogin: (token: string, role: string) => void;
}

export default function LoginPage({ onLogin }: LoginPageProps) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    // Validate 2FA code length before sending
    if (requires2fa && totpCode.length !== 6) {
      setError(t('login.errTotpLen'));
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), LOGIN_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(resolveNautilusApiPath('/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          username: username.trim(),
          password,
          totp_code: totpCode,
        }),
      });

      const text = await res.text();
      let data: Record<string, unknown> = {};
      if (text) {
        try {
          data = JSON.parse(text) as Record<string, unknown>;
        } catch {
          setError(t('login.errUnexpected'));
          return;
        }
      }

      if (!res.ok) {
        const detail = typeof data.detail === 'string' ? data.detail : '';
        setError(detail || t('login.errLogin'));
        return;
      }

      if (data.requires_2fa) {
        setRequires2fa(true);
        setError('');
        return;
      }

      if (typeof data.access_token === 'string' && data.access_token) {
        onLogin(data.access_token, typeof data.role === 'string' ? data.role : 'trader');
      } else {
        setError(t('login.errUnexpected'));
      }
    } catch (err: unknown) {
      if (isAbortError(err)) {
        setError(t('login.errTimeout'));
      } else {
        setError(t('login.errNetwork'));
      }
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-600 to-indigo-800 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="text-5xl mb-3">🐚</div>
          <h1 className="text-3xl font-bold text-gray-900">{t('login.title')}</h1>
          <p className="text-gray-500 mt-1">{t('login.subtitle')}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {!requires2fa ? (
            <>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  {t('login.username')}
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl focus:border-blue-500 focus:outline-none text-gray-900"
                  placeholder={t('login.usernamePh')}
                  autoComplete="username"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  {t('login.password')}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl focus:border-blue-500 focus:outline-none text-gray-900"
                  placeholder={t('login.passwordPh')}
                  autoComplete="current-password"
                  required
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                {t('login.totpLabel')}
              </label>
              <input
                type="text"
                value={totpCode}
                onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full px-4 py-3 border-2 border-gray-200 rounded-xl focus:border-blue-500 focus:outline-none text-gray-900 text-center text-2xl tracking-widest font-mono"
                placeholder="000000"
                maxLength={6}
                autoComplete="one-time-code"
                autoFocus
                required
              />
              <p className="text-xs text-gray-400 mt-2 text-center">
                {t('login.totpHint')}
              </p>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 font-bold transition-all disabled:opacity-50"
          >
            {loading ? t('login.signingIn') : requires2fa ? t('login.verifyCode') : t('login.signIn')}
          </button>

          {requires2fa && (
            <button
              type="button"
              onClick={() => { setRequires2fa(false); setTotpCode(''); setError(''); }}
              className="w-full py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              {t('login.backToLogin')}
            </button>
          )}
        </form>

        <div className="mt-6 pt-6 border-t border-gray-100 text-center">
          <p className="text-xs text-gray-400">
            {t('login.server')}{' '}
            <span className="font-mono break-all">{getNautilusApiDisplayLabel()}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
