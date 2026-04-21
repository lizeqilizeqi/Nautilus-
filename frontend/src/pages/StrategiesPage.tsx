import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import api, { ApiError } from '../lib/api';
import { useNotification } from '@/contexts/NotificationContext';

interface Strategy {
  id: string;
  name: string;
  type: string;
  status: string;
  description: string;
  config: Record<string, unknown>;
  performance: {
    total_pnl: number;
    total_trades: number;
    win_rate: number;
  };
}

function strategyTypeLabel(type: string, t: (key: string, opts?: { defaultValue: string }) => string): string {
  return t(`strategies.type_${type}`, { defaultValue: type });
}

function strategyStatusLabel(status: string, t: (key: string) => string): string {
  if (status === 'running') return t('strategies.status_running');
  if (status === 'stopped') return t('strategies.status_stopped');
  return status;
}

export default function StrategiesPage() {
  const { t } = useTranslation();
  const { success, error: toastError } = useNotification();
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [initLoading, setInitLoading] = useState(false);
  const [newStrategy, setNewStrategy] = useState({
    name: '',
    type: 'sma_crossover',
    description: '',
    config: {},
  });

  useEffect(() => {
    void fetchStrategies();
  }, []);

  const fetchStrategies = async () => {
    try {
      const data = await api.get<{ strategies: Strategy[] }>('/api/strategies');
      setStrategies(data.strategies || []);
      setFetchError(null);
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : t('strategies.errLoad'));
    } finally {
      setLoading(false);
    }
  };

  const handleInitEngine = async () => {
    setInitLoading(true);
    try {
      await api.post('/api/nautilus/initialize', {}, { timeoutMs: 120_000 });
      success(t('strategies.initEngineOk'));
    } catch (e) {
      const msg =
        e instanceof ApiError ? (e.detail || e.message) : e instanceof Error ? e.message : t('strategies.initEngineFail');
      toastError(msg);
    } finally {
      setInitLoading(false);
    }
  };

  const handleAddStrategy = async () => {
    setModalError(null);
    try {
      await api.post('/api/strategies', newStrategy);
      setShowAddModal(false);
      setNewStrategy({ name: '', type: 'sma_crossover', description: '', config: {} });
      await fetchStrategies();
    } catch (error) {
      setModalError(error instanceof Error ? error.message : t('strategies.errAdd'));
    }
  };

  const handleStartStrategy = async (strategyId: string) => {
    try {
      await api.post(`/api/strategies/${strategyId}/start`, {});
      await fetchStrategies();
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : t('strategies.errStart'));
    }
  };

  const handleStopStrategy = async (strategyId: string) => {
    try {
      await api.post(`/api/strategies/${strategyId}/stop`, {});
      await fetchStrategies();
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : t('strategies.errStop'));
    }
  };

  const handleDeleteStrategy = async (strategyId: string) => {
    if (!window.confirm(t('strategies.deleteConfirm'))) return;
    try {
      await api.delete(`/api/strategies/${strategyId}`);
      await fetchStrategies();
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : t('strategies.errDelete'));
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-8">
        <div className="text-center text-gray-600">{t('strategies.loading')}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-8">
      <div className="max-w-7xl mx-auto">
        {fetchError && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">
            {fetchError}
          </div>
        )}

        <div className="mb-6 rounded-xl border border-blue-100 bg-blue-50/80 px-4 py-3 text-sm text-slate-800 space-y-2">
          <p>{t('strategies.howToIntro')}</p>
          <p className="text-slate-600">{t('strategies.engineTip')}</p>
          <button
            type="button"
            onClick={() => void handleInitEngine()}
            disabled={initLoading}
            className="mt-1 px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-blue-200 text-blue-800 hover:bg-blue-50 disabled:opacity-50"
          >
            {initLoading ? t('strategies.initEngineIng') : t('strategies.initEngine')}
          </button>
        </div>

        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center mb-8">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 mb-2">{t('strategies.title')}</h1>
            <p className="text-gray-600">{t('strategies.subtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                window.location.href = '/trader';
              }}
              className="px-6 py-3 bg-white border-2 border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-all font-semibold"
            >
              {t('strategies.backDashboard')}
            </button>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold"
            >
              {t('strategies.addStrategy')}
            </button>
          </div>
        </div>

        {strategies.length === 0 ? (
          <div className="bg-white rounded-xl shadow-lg p-12 text-center">
            <div className="text-6xl mb-4">📊</div>
            <h3 className="text-2xl font-bold text-gray-900 mb-2">{t('strategies.emptyTitle')}</h3>
            <p className="text-gray-600 mb-6">{t('strategies.emptyBody')}</p>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold"
            >
              {t('strategies.addStrategy')}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {strategies.map((strategy) => (
              <div key={strategy.id} className="bg-white rounded-xl shadow-lg p-6 hover:shadow-xl transition-shadow">
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <h3 className="text-xl font-bold text-gray-900">{strategy.name}</h3>
                    <p className="text-sm text-gray-500">{strategyTypeLabel(strategy.type, t)}</p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-sm font-semibold ${
                      strategy.status === 'running' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'
                    }`}
                  >
                    {strategyStatusLabel(strategy.status, t)}
                  </span>
                </div>

                <p className="text-gray-600 text-sm mb-4">
                  {strategy.description || t('strategies.noDescription')}
                </p>

                <div className="bg-gray-50 rounded-lg p-4 mb-4">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-xs text-gray-500">{t('strategies.pnl')}</div>
                      <div
                        className={`font-bold ${(strategy.performance?.total_pnl ?? 0) >= 0 ? 'text-green-600' : 'text-red-600'}`}
                      >
                        ${(strategy.performance?.total_pnl ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-gray-500">{t('strategies.trades')}</div>
                      <div className="font-bold text-gray-900">{strategy.performance?.total_trades ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-xs text-gray-500">{t('strategies.winRate')}</div>
                      <div className="font-bold text-blue-600">
                        {((strategy.performance?.win_rate ?? 0) * 100).toFixed(1)}%
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  {strategy.status === 'stopped' ? (
                    <button
                      type="button"
                      onClick={() => void handleStartStrategy(strategy.id)}
                      className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all font-semibold text-sm"
                    >
                      {t('strategies.start')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStopStrategy(strategy.id)}
                      className="flex-1 px-4 py-2 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 transition-all font-semibold text-sm"
                    >
                      {t('strategies.stop')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDeleteStrategy(strategy.id)}
                    className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-all font-semibold text-sm"
                    title={t('strategies.delete')}
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {showAddModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-xl shadow-2xl p-8 max-w-md w-full max-h-[90vh] overflow-y-auto">
              <h2 className="text-2xl font-bold text-gray-900 mb-6">{t('strategies.modalTitle')}</h2>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">{t('strategies.strategyName')}</label>
                  <input
                    type="text"
                    value={newStrategy.name}
                    onChange={(e) => setNewStrategy({ ...newStrategy, name: e.target.value })}
                    className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    placeholder={t('strategies.strategyNamePh')}
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">{t('strategies.strategyType')}</label>
                  <select
                    value={newStrategy.type}
                    onChange={(e) => setNewStrategy({ ...newStrategy, type: e.target.value })}
                    className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                  >
                    <option value="sma_crossover">{t('strategies.type_sma_crossover')}</option>
                    <option value="rsi">{t('strategies.type_rsi')}</option>
                    <option value="macd">{t('strategies.type_macd')}</option>
                    <option value="bollinger_spot">{t('strategies.type_bollinger_spot')}</option>
                    <option value="ema_atr_futures">{t('strategies.type_ema_atr_futures')}</option>
                    <option value="stoch_scalp">{t('strategies.type_stoch_scalp')}</option>
                    <option value="donchian_breakout">{t('strategies.type_donchian_breakout')}</option>
                    <option value="cci_mr">{t('strategies.type_cci_mr')}</option>
                    <option value="keltner_breakout">{t('strategies.type_keltner_breakout')}</option>
                    <option value="dmi_ema_trend">{t('strategies.type_dmi_ema_trend')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">{t('strategies.description')}</label>
                  <textarea
                    value={newStrategy.description}
                    onChange={(e) => setNewStrategy({ ...newStrategy, description: e.target.value })}
                    className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    rows={3}
                    placeholder={t('strategies.descriptionPh')}
                  />
                </div>
              </div>

              {modalError && (
                <div className="mt-4 bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-sm">
                  {modalError}
                </div>
              )}
              <div className="flex gap-4 mt-6">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setModalError(null);
                  }}
                  className="flex-1 px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-all font-semibold"
                >
                  {t('strategies.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddStrategy()}
                  className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold disabled:opacity-50"
                  disabled={!newStrategy.name.trim()}
                >
                  {t('strategies.addBtn')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
