import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '@/contexts/NotificationContext';
import api, { ApiError } from '@/lib/api';
import { API_CONFIG } from '@/config';

interface Adapter {
  id: string;
  name: string;
  type: string;
  category: string;
  status: string;
  description: string;
  docs_url: string;
  supports_live: boolean;
  supports_backtest: boolean;
}

interface AdapterState {
  connected: boolean;
  apiKey: string;
  apiSecret: string;
  endpoint: string;
  testnet: boolean;
}

const CATEGORY_COLORS: Record<string, string> = {
  Crypto: 'bg-yellow-100 text-yellow-700',
  'Stocks & Futures': 'bg-blue-100 text-blue-700',
  Data: 'bg-purple-100 text-purple-700',
  DeFi: 'bg-indigo-100 text-indigo-700',
  Betting: 'bg-pink-100 text-pink-700',
};

const CATEGORY_ICONS: Record<string, string> = {
  Crypto: '₿',
  'Stocks & Futures': '📈',
  Data: '🗄️',
  DeFi: '🔗',
  Betting: '🎰',
};

/** Shown when /api/adapters fails so the user can still open ⚙ and paste keys. */
function buildFallbackAdapters(description: string): Adapter[] {
  return [
    {
      id: 'binance',
      name: 'Binance',
      type: 'Crypto Exchange',
      category: 'Crypto',
      status: 'disconnected',
      description,
      docs_url: 'https://nautilustrader.io/docs/latest/integrations/binance',
      supports_live: true,
      supports_backtest: true,
    },
  ];
}

const CATEGORY_I18N: Record<string, 'Crypto' | 'stocksFutures' | 'Data' | 'DeFi' | 'Betting'> = {
  Crypto: 'Crypto',
  'Stocks & Futures': 'stocksFutures',
  Data: 'Data',
  DeFi: 'DeFi',
  Betting: 'Betting',
};

function initStatesForAdapters(list: Adapter[], fromApi: boolean) {
  const initial: Record<string, AdapterState> = {};
  list.forEach((a) => {
    const row = a as Adapter & { status?: string; has_credentials?: boolean };
    initial[a.id] = {
      connected: fromApi && row.status === 'connected',
      apiKey: fromApi && row.has_credentials ? '••••••••' : '',
      apiSecret: '',
      endpoint: '',
      testnet: false,
    };
  });
  return initial;
}

export default function AdaptersPage() {
  const { t } = useTranslation();
  const { success, info, error: notifyError } = useNotification();
  const [adapters, setAdapters] = useState<Adapter[]>([]);
  const [states, setStates] = useState<Record<string, AdapterState>>({});
  const [loading, setLoading] = useState(true);
  const [configOpen, setConfigOpen] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>('All');
  const [loadHint, setLoadHint] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ adapters: (Adapter & { status: string; has_credentials: boolean })[] }>('/api/adapters')
      .then((data) => {
        const list = data.adapters ?? [];
        setLoadHint(null);
        setAdapters(list);
        setStates(initStatesForAdapters(list, true));
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        const isNetwork =
          msg.includes('Failed to fetch') ||
          msg.includes('NetworkError') ||
          msg.includes('aborted') ||
          msg.includes('Load failed');
        notifyError(isNetwork ? t('adapters.errNetwork') : t('adapters.errLoad', { msg }));
        const base =
          API_CONFIG.NAUTILUS_API_URL?.trim() ||
          t('adapters.loadHintDevProxy');
        setLoadHint(t('adapters.loadHintBody', { base }));
        const fb = buildFallbackAdapters(t('adapters.fallbackBinanceDesc'));
        setAdapters(fb);
        setStates(initStatesForAdapters(fb, false));
      })
      .finally(() => setLoading(false));
  }, [notifyError, t]);

  const toggleConnect = async (adapter: Adapter) => {
    const current = states[adapter.id]?.connected ?? false;
    if (current) {
      // Disconnect
      info(t('adapters.disconnecting', { name: adapter.name }));
      try {
        await api.post(`/api/adapters/${adapter.id}/disconnect`, {});
        setStates(prev => ({ ...prev, [adapter.id]: { ...prev[adapter.id], connected: false } }));
        success(t('adapters.disconnectedOk', { name: adapter.name }));
      } catch {
        notifyError(t('adapters.disconnectFail', { name: adapter.name }));
      }
    } else {
      // If no credentials saved yet, open config panel instead
      const state = states[adapter.id];
      if (!state?.apiKey || state.apiKey === '••••••••') {
        setConfigOpen(adapter.id);
        info(t('adapters.needCreds', { name: adapter.name }));
      } else {
        // Credentials already in form — connect directly
        await saveConfig(adapter.id);
      }
    }
  };

  const testConnection = async (adapter: Adapter) => {
    setTesting(adapter.id);
    info(t('adapters.testingConn', { name: adapter.name }));
    try {
      const res = await api.get<{ status: string }>(`/api/adapters/${adapter.id}`);
      if (res.status === 'connected') {
        success(t('adapters.testOk', { name: adapter.name }));
      } else {
        notifyError(t('adapters.testNotConn', { name: adapter.name }));
      }
    } catch {
      notifyError(t('adapters.testFail', { name: adapter.name }));
    } finally {
      setTesting(null);
    }
  };

  const saveConfig = async (adapterId: string) => {
    const state = states[adapterId];
    const apiKey = state?.apiKey && state.apiKey !== '••••••••' ? state.apiKey : undefined;
    const apiSecret = state?.apiSecret || undefined;

    if (!apiKey && !apiSecret) {
      notifyError(t('adapters.needKey'));
      return;
    }

    info(t('adapters.connecting'));
    try {
      await api.post(`/api/adapters/${adapterId}/connect`, {
        api_key: apiKey,
        api_secret: apiSecret || null,
      });
      setStates(prev => ({
        ...prev,
        [adapterId]: { ...prev[adapterId], connected: true, apiKey: '••••••••', apiSecret: '' },
      }));
      setConfigOpen(null);
      success(t('adapters.connectOk'));
    } catch (err: unknown) {
      let msg = t('adapters.connectFail');
      if (err instanceof ApiError) {
        msg = err.detail ? `${err.message} — ${err.detail}` : err.message;
      } else if (err instanceof Error) {
        msg = err.message;
      }
      notifyError(msg);
    }
  };

  const categories = ['All', ...Array.from(new Set(adapters.map(a => a.category)))];
  const filtered = filterCategory === 'All' ? adapters : adapters.filter(a => a.category === filterCategory);
  const connectedCount = Object.values(states).filter(s => s.connected).length;

  const categoryLabel = (cat: string) => {
    if (cat === 'All') return t('adapters.catAll');
    const sub = CATEGORY_I18N[cat];
    if (sub) return t(`adapters.categories.${sub}`);
    return cat;
  };

  return (
    <div className="min-h-screen bg-gray-50">

      {/* Header */}
      <header className="bg-white border-b sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('adapters.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {loading
                ? t('adapters.loadingLine')
                : t('adapters.subtitle', { count: adapters.length, connected: connectedCount })}
            </p>
          </div>
          <button
            onClick={() => window.location.href = '/admin'}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
          >
            {t('common.dashboard')}
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="mb-6 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-800">
          <strong className="block text-slate-900 mb-1">{t('adapters.binanceHelpTitle')}</strong>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li>{t('adapters.binanceHelpP1')}</li>
            <li>{t('adapters.binanceHelpP2')}</li>
          </ul>
        </div>

        {loadHint && (
          <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 whitespace-pre-wrap">
            <strong className="block mb-1">{t('adapters.loadHintTitle')}</strong>
            {loadHint}
            <p className="mt-2 text-xs text-amber-900/80">
              {t('adapters.loadHintFooter')}
            </p>
          </div>
        )}

        {/* Stats row */}
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 mb-6">
          {[
            { label: t('adapters.statTotal'), value: adapters.length, color: 'text-gray-900' },
            { label: t('adapters.statConnected'), value: connectedCount, color: 'text-green-600' },
            { label: t('adapters.statLive'), value: adapters.filter(a => a.supports_live).length, color: 'text-blue-600' },
            { label: t('adapters.statBt'), value: adapters.filter(a => a.supports_backtest).length, color: 'text-purple-600' },
            { label: t('adapters.statCats'), value: categories.length - 1, color: 'text-gray-600' },
          ].map(s => (
            <div key={s.label} className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm text-center">
              <div className={`text-2xl font-bold ${s.color}`}>{s.value}</div>
              <div className="text-xs text-gray-500 mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Category filter */}
        <div className="flex flex-wrap gap-2 mb-6">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setFilterCategory(cat)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${
                filterCategory === cat
                  ? 'bg-gray-900 text-white'
                  : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-400'
              }`}
            >
              {cat !== 'All' && CATEGORY_ICONS[cat] ? `${CATEGORY_ICONS[cat]} ` : ''}{categoryLabel(cat)}
            </button>
          ))}
        </div>

        {loading && (
          <div className="text-center py-20 text-gray-500">{t('adapters.loadingCards')}</div>
        )}

        {/* Adapter cards */}
        {!loading && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map(adapter => {
              const state = states[adapter.id] ?? { connected: false };
              const isConnected = state.connected;
              const isTesting = testing === adapter.id;
              return (
                <div key={adapter.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow p-5 flex flex-col">

                  {/* Card header */}
                  <div className="flex items-start justify-between mb-3">
                    <div>
                      <h3 className="font-bold text-gray-900 text-base">{adapter.name}</h3>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${CATEGORY_COLORS[adapter.category] ?? 'bg-gray-100 text-gray-600'}`}>
                        {adapter.category}
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={`text-xs px-2.5 py-1 rounded-full font-semibold flex items-center gap-1 ${
                        isConnected ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-500' : 'bg-gray-400'}`} />
                        {isConnected ? t('adapters.connected') : t('adapters.offline')}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-gray-500 mb-3 flex-1">{adapter.description}</p>

                  {/* Capabilities */}
                  <div className="flex gap-2 mb-4">
                    <span className={`text-xs px-2 py-0.5 rounded font-medium ${adapter.supports_live ? 'bg-blue-50 text-blue-600' : 'bg-gray-50 text-gray-400 line-through'}`}>
                      {t('adapters.capLive')}
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded font-medium ${adapter.supports_backtest ? 'bg-purple-50 text-purple-600' : 'bg-gray-50 text-gray-400 line-through'}`}>
                      {t('adapters.capBt')}
                    </span>
                    <a
                      href={adapter.docs_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto text-xs text-cyan-600 hover:underline"
                    >
                      {t('adapters.docs')}
                    </a>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-2">
                    <button
                      onClick={() => void toggleConnect(adapter)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        isConnected
                          ? 'bg-red-50 text-red-600 hover:bg-red-100 border border-red-200'
                          : 'bg-green-50 text-green-700 hover:bg-green-100 border border-green-200'
                      }`}
                    >
                      {isConnected ? t('adapters.disconnect') : t('adapters.connect')}
                    </button>
                    <button
                      onClick={() => void testConnection(adapter)}
                      disabled={isTesting}
                      className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {isTesting ? t('adapters.testing') : t('adapters.test')}
                    </button>
                    <button
                      onClick={() => setConfigOpen(configOpen === adapter.id ? null : adapter.id)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"
                    >
                      ⚙
                    </button>
                  </div>

                  {/* Inline config panel */}
                  {configOpen === adapter.id && (
                    <div className="mt-4 pt-4 border-t border-gray-100 space-y-2">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">{t('adapters.apiKey')}</label>
                        <input
                          type="password"
                          placeholder="••••••••••••••••"
                          value={states[adapter.id]?.apiKey ?? ''}
                          onChange={e => setStates(prev => ({ ...prev, [adapter.id]: { ...prev[adapter.id], apiKey: e.target.value } }))}
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">{t('adapters.apiSecret')}</label>
                        <input
                          type="password"
                          placeholder="••••••••••••••••"
                          value={states[adapter.id]?.apiSecret ?? ''}
                          onChange={e => setStates(prev => ({ ...prev, [adapter.id]: { ...prev[adapter.id], apiSecret: e.target.value } }))}
                          className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id={`testnet-${adapter.id}`}
                          checked={states[adapter.id]?.testnet ?? false}
                          onChange={e => setStates(prev => ({ ...prev, [adapter.id]: { ...prev[adapter.id], testnet: e.target.checked } }))}
                          className="rounded"
                        />
                        <label htmlFor={`testnet-${adapter.id}`} className="text-xs text-gray-600">{t('adapters.testnet')}</label>
                      </div>
                      <button
                        onClick={() => void saveConfig(adapter.id)}
                        className="w-full py-1.5 bg-cyan-600 text-white rounded-lg text-xs font-semibold hover:bg-cyan-700"
                      >
                        {t('adapters.connectSave')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
