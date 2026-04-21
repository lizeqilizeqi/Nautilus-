import React, { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import api, { ApiError } from '../lib/api';

interface Strategy {
  id: string;
  name: string;
  type: string;
  status: string;
}

interface EquityPoint {
  time: string;
  equity: number;
}

interface BacktestResult {
  strategy_id: string;
  strategy_name?: string;
  start_date: string;
  end_date: string;
  starting_balance: number;
  ending_balance: number;
  total_pnl: number;
  total_trades: number;
  winning_trades?: number;
  losing_trades?: number;
  win_rate: number;
  max_drawdown?: number;
  sharpe_ratio?: number;
  total_orders?: number;
  completed_at: string;
  equity_curve?: EquityPoint[];
  positions?: any[];
  fast_period?: number;
  slow_period?: number;
}

interface SweepResult {
  fast_period: number;
  slow_period: number;
  total_pnl: number;
  win_rate: number;
  total_trades: number;
  ending_balance: number;
  max_drawdown: number;
  sharpe_ratio: number | null;
}

interface SweepResponse {
  success: boolean;
  combinations_tested: number;
  combinations_requested: number;
  starting_balance: number;
  num_bars: number;
  results: SweepResult[];
  best: SweepResult | null;
  progress?: BacktestProgressPayload;
}

interface BacktestProgressPayload {
  lines: string[];
  percent?: number;
  phase?: string;
  engine_busy?: boolean;
  engineBusy?: boolean;
  /** True while any demo/real/sweep backtest holds the server-side mutex (even if this browser tab did not start it). */
  backtest_locked?: boolean;
}

/** POST responses now embed the same snapshot as GET /backtest/progress (avoids race / stale GET). */
interface BacktestPostResponse {
  success?: boolean;
  result: BacktestResult;
  progress?: BacktestProgressPayload;
}

function readProgressPercent(raw: Record<string, unknown>): number {
  const v = raw.percent;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}

function readEngineBusyFlag(raw: Record<string, unknown>): boolean {
  if (typeof raw.engine_busy === 'boolean') return raw.engine_busy;
  if (typeof raw.engineBusy === 'boolean') return raw.engineBusy;
  return false;
}

/** GET sometimes returns 0 / idle on a different worker or before snapshot is visible — do not treat as authoritative. */
function progressSnapshotLooksUninitialized(raw: Record<string, unknown>): boolean {
  const pct = readProgressPercent(raw);
  const ph = typeof raw.phase === 'string' ? raw.phase : '';
  return pct <= 0 && (ph === '' || ph === 'idle');
}

type Mode = 'demo' | 'real' | 'sweep';

/** Real / sweep backtests can exceed the default 30s fetch timeout. */
const BACKTEST_CLIENT_TIMEOUT_MS = 600_000;

const METRIC = (label: ReactNode, value: string, sub?: string, color?: string) => (
  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
    <div className="text-xs text-gray-500 mb-1">{label}</div>
    <div className={`text-2xl font-bold ${color ?? 'text-gray-900'}`}>{value}</div>
    {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
  </div>
);

function formatEquityLabel(value: number) {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(0)}K`;
  return `$${value}`;
}

function formatTime(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export default function BacktestingPage() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('demo');

  // Demo mode params
  const [fastPeriod, setFastPeriod] = useState(10);
  const [slowPeriod, setSlowPeriod] = useState(20);
  const [numBars, setNumBars] = useState(500);
  const [demoBalance, setDemoBalance] = useState(100000);

  // Real mode params
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [selectedStrategy, setSelectedStrategy] = useState('');
  const [startDate, setStartDate] = useState('2024-01-01');
  const [endDate, setEndDate] = useState('2024-12-31');
  const [realBalance, setRealBalance] = useState(100000);

  // Sweep mode params
  const [sweepFastMin, setSweepFastMin] = useState(5);
  const [sweepFastMax, setSweepFastMax] = useState(25);
  const [sweepFastStep, setSweepFastStep] = useState(5);
  const [sweepSlowMin, setSweepSlowMin] = useState(15);
  const [sweepSlowMax, setSweepSlowMax] = useState(60);
  const [sweepSlowStep, setSweepSlowStep] = useState(10);
  const [sweepBalance, setSweepBalance] = useState(100000);
  const [sweepBars, setSweepBars] = useState(500);
  const [sweepResult, setSweepResult] = useState<SweepResponse | null>(null);

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPositions, setShowPositions] = useState(false);
  /** Backend activity lines (GET /api/nautilus/backtest/progress) while worker runs */
  const [activityLog, setActivityLog] = useState<string[]>([]);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressPhase, setProgressPhase] = useState('idle');
  const [engineBusy, setEngineBusy] = useState(false);
  /** Server has a backtest in progress (same tab after 401 reload, or another session) — keep polling logs without blocking POST. */
  const [remoteBacktest, setRemoteBacktest] = useState(false);
  const activityEndRef = useRef<HTMLDivElement>(null);
  /** Real-data tab: catalog has no Parquet instruments until user loads data */
  const [catalogMeta, setCatalogMeta] = useState<{
    path: string;
    instrumentsCount: number;
    initialized: boolean;
  } | null>(null);

  useEffect(() => {
    api.get<{ strategies: Strategy[] }>('/api/strategies')
      .then(data => {
        const strats: Strategy[] = data.strategies ?? [];
        setStrategies(strats);
        if (strats.length > 0) setSelectedStrategy(strats[0].id);
      })
      .catch(err => {
        setError(err instanceof Error ? err.message : t('backtest.errLoadStrategies'));
      });
  }, [t]);

  useEffect(() => {
    if (mode !== 'real') return;
    let cancelled = false;
    void api
      .get<{
        catalog_path?: string;
        instruments_count?: number;
        is_initialized?: boolean;
      }>('/api/nautilus/system-info')
      .then(data => {
        if (cancelled) return;
        setCatalogMeta({
          path: data.catalog_path ?? '',
          instrumentsCount: Number(data.instruments_count ?? 0),
          initialized: Boolean(data.is_initialized),
        });
      })
      .catch(() => {
        if (!cancelled) setCatalogMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const applyProgressFromServer = useCallback((data: BacktestProgressPayload) => {
    const rec = data as unknown as Record<string, unknown>;
    setActivityLog(data.lines ?? []);
    setProgressPercent(readProgressPercent(rec));
    setProgressPhase(typeof data.phase === 'string' ? data.phase : 'idle');
    setEngineBusy(readEngineBusyFlag(rec));
    const locked = Boolean(data.backtest_locked);
    const pct = readProgressPercent(rec);
    const busy = readEngineBusyFlag(rec);
    setRemoteBacktest(Boolean(locked && (pct < 100 || busy)));
  }, []);

  useEffect(() => {
    if (!running && !remoteBacktest) return;
    const fetchProgress = () => {
      void api
        .get<BacktestProgressPayload>('/api/nautilus/backtest/progress', { timeoutMs: 15_000 })
        .then(applyProgressFromServer)
        .catch(() => {
          /* ignore transient poll errors */
        });
    };
    void fetchProgress();
    const id = window.setInterval(fetchProgress, 750);
    return () => clearInterval(id);
  }, [running, remoteBacktest, applyProgressFromServer]);

  /** After login / refresh: resume progress UI if a long backtest is still holding the server lock. */
  useEffect(() => {
    let cancelled = false;
    void api
      .get<BacktestProgressPayload>('/api/nautilus/backtest/progress', { timeoutMs: 15_000 })
      .then((data) => {
        if (cancelled) return;
        if (data.backtest_locked) {
          applyProgressFromServer(data);
        } else {
          setRemoteBacktest(false);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [applyProgressFromServer]);

  useEffect(() => {
    activityEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activityLog, running]);

  const runBacktest = async () => {
    let mergedProgressFromPost = false;
    const applyProgressPayload = (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      if (Array.isArray(p.lines)) setActivityLog(p.lines as string[]);
      setProgressPercent(readProgressPercent(p));
      setProgressPhase(typeof p.phase === 'string' ? p.phase : 'idle');
      setEngineBusy(readEngineBusyFlag(p));
    };

    setRunning(true);
    setError(null);
    setResult(null);
    setSweepResult(null);
    setActivityLog([]);
    setProgressPercent(0);
    setProgressPhase('idle');
    setEngineBusy(false);

    try {
      if (mode === 'demo') {
        if (fastPeriod >= slowPeriod) {
          setError(t('backtest.errFastSlow'));
          setRunning(false);
          return;
        }
        const data = await api.post<BacktestPostResponse>(
          '/api/nautilus/demo-backtest',
          {
            fast_period: fastPeriod,
            slow_period: slowPeriod,
            starting_balance: demoBalance,
            num_bars: numBars,
          },
          { timeoutMs: BACKTEST_CLIENT_TIMEOUT_MS },
        );
        if (data.progress) {
          applyProgressPayload(data.progress);
          mergedProgressFromPost = true;
        }
        setResult(data.result);
      } else if (mode === 'sweep') {
        const data = await api.post<SweepResponse>(
          '/api/nautilus/parameter-sweep',
          {
            fast_period_min: sweepFastMin,
            fast_period_max: sweepFastMax,
            fast_period_step: sweepFastStep,
            slow_period_min: sweepSlowMin,
            slow_period_max: sweepSlowMax,
            slow_period_step: sweepSlowStep,
            starting_balance: sweepBalance,
            num_bars: sweepBars,
          },
          { timeoutMs: BACKTEST_CLIENT_TIMEOUT_MS },
        );
        if (data.progress) {
          applyProgressPayload(data.progress);
          mergedProgressFromPost = true;
        }
        setSweepResult(data);
      } else {
        if (!selectedStrategy) {
          setError(t('backtest.errNoStrategy'));
          setRunning(false);
          return;
        }
        const data = await api.post<BacktestPostResponse>(
          '/api/nautilus/backtest',
          {
            strategy_id: selectedStrategy,
            start_date: startDate,
            end_date: endDate,
            starting_balance: realBalance,
          },
          { timeoutMs: BACKTEST_CLIENT_TIMEOUT_MS },
        );
        if (data.progress) {
          applyProgressPayload(data.progress);
          mergedProgressFromPost = true;
        }
        setResult(data.result);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 408) {
          setError(t('backtest.errTimeout'));
        } else if (err.status === 502 && err.message === 'Network fetch failed') {
          setError(t('backtest.errNetworkFetch'));
        } else if (err.status === 409) {
          setError(t('backtest.errAlreadyRunning'));
          try {
            const p = await api.get<BacktestProgressPayload>('/api/nautilus/backtest/progress', {
              timeoutMs: 15_000,
            });
            applyProgressFromServer(p);
          } catch {
            /* ignore */
          }
        } else {
          setError(err.detail || err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : t('backtest.errGeneric'));
      }
    } finally {
      // End spinner immediately; do not block UI on follow-up GETs (they can be slow when the API is busy).
      setRunning(false);
      try {
        const last = await api.get<BacktestProgressPayload>('/api/nautilus/backtest/progress', {
          timeoutMs: 15_000,
        });
        const lastRec = last as unknown as Record<string, unknown>;
        if (!mergedProgressFromPost || !progressSnapshotLooksUninitialized(lastRec)) {
          applyProgressPayload(last);
        }
      } catch {
        /* ignore */
      }
      if (mode === 'real') {
        try {
          const sys = await api.get<{
            catalog_path?: string;
            instruments_count?: number;
            is_initialized?: boolean;
          }>('/api/nautilus/system-info');
          setCatalogMeta({
            path: sys.catalog_path ?? '',
            instrumentsCount: Number(sys.instruments_count ?? 0),
            initialized: Boolean(sys.is_initialized),
          });
        } catch {
          /* ignore */
        }
      }
    }
  };

  const pnlColor = (v: number) => (v >= 0 ? 'text-green-600' : 'text-red-600');
  const pnlBg = (v: number) => (v >= 0 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200');

  const equityCurve = result?.equity_curve ?? [];
  const startingBalance = result?.starting_balance ?? 0;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-cyan-50 p-6">
      <div className="max-w-6xl mx-auto">

        {/* Header */}
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">{t('backtest.title')}</h1>
            <p className="text-gray-500 text-sm mt-0.5">{t('backtest.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              window.location.href = '/trader';
            }}
            className="px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-medium text-sm"
          >
            {t('backtest.back')}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">

          {/* ── Config Panel ──────────────────────────────────────── */}
          <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-gray-100 p-6 self-start">

            {/* Mode tabs */}
            <div className="flex rounded-xl overflow-hidden border border-gray-200 mb-5">
              {([
                { key: 'demo' as const, label: t('backtest.tabDemo') },
                { key: 'real' as const, label: t('backtest.tabReal') },
                { key: 'sweep' as const, label: t('backtest.tabSweep') },
              ] as { key: Mode; label: string }[]).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => { setMode(key); setError(null); }}
                  className={`flex-1 py-2 text-sm font-semibold transition-colors ${
                    mode === key
                      ? 'bg-cyan-600 text-white'
                      : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'demo' && (
              <div className="space-y-4">
                <p className="text-xs text-gray-400 bg-cyan-50 rounded-lg px-3 py-2">
                  {t('backtest.demoHelp')}
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.fastSma')}</label>
                    <input
                      type="number" min={2} max={50}
                      value={fastPeriod}
                      onChange={e => setFastPeriod(Number(e.target.value))}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.slowSma')}</label>
                    <input
                      type="number" min={3} max={200}
                      value={slowPeriod}
                      onChange={e => setSlowPeriod(Number(e.target.value))}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.barsLabel')}</label>
                  <select
                    value={numBars}
                    onChange={e => setNumBars(Number(e.target.value))}
                    className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                  >
                    <option value={200}>{t('backtest.bars200')}</option>
                    <option value={500}>{t('backtest.bars500')}</option>
                    <option value={1000}>{t('backtest.bars1000')}</option>
                    <option value={2000}>{t('backtest.bars2000')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.startingBalance')}</label>
                  <input
                    type="number" min={1000} step={1000}
                    value={demoBalance}
                    onChange={e => setDemoBalance(Number(e.target.value))}
                    className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                  />
                </div>
              </div>
            )}

            {mode === 'real' && (
              <div className="space-y-4">
                {catalogMeta && catalogMeta.instrumentsCount === 0 && (
                  <div className="text-xs text-amber-950 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 space-y-1.5">
                    <div className="font-bold text-amber-900">{t('backtest.catalogEmptyTitle')}</div>
                    <p className="text-amber-900/90 leading-relaxed">{t('backtest.catalogEmptyBody')}</p>
                    <div className="font-mono text-[10px] leading-snug break-all text-amber-950 bg-amber-100/60 rounded-lg px-2 py-1.5 border border-amber-200/80">
                      {catalogMeta.path || '—'}
                    </div>
                    <p className="text-amber-900/90">{t('backtest.catalogEmptyHintDemo')}</p>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.strategy')}</label>
                  {strategies.length === 0 ? (
                    <div className="text-sm text-gray-500 bg-gray-50 rounded-lg px-3 py-2">
                      {t('backtest.noStrategies')}{' '}
                      <a href="/trader/strategies" className="text-cyan-600 hover:underline">{t('backtest.createLink')}</a>
                    </div>
                  ) : (
                    <select
                      value={selectedStrategy}
                      onChange={e => setSelectedStrategy(e.target.value)}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                    >
                      {strategies.map(s => (
                        <option key={s.id} value={s.id}>{s.name} ({s.type})</option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.startDate')}</label>
                    <input type="date" value={startDate}
                      onChange={e => setStartDate(e.target.value)}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.endDate')}</label>
                    <input type="date" value={endDate}
                      onChange={e => setEndDate(e.target.value)}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.startingBalance')}</label>
                  <input type="number" min={1000} step={1000}
                    value={realBalance}
                    onChange={e => setRealBalance(Number(e.target.value))}
                    className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg focus:border-cyan-400 focus:outline-none text-sm"
                  />
                </div>
              </div>
            )}

            {mode === 'sweep' && (
              <div className="space-y-4">
                <p className="text-xs text-gray-400 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                  {t('backtest.sweepHelp')}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.fastMin')}</label>
                    <input type="number" min={2} max={100} value={sweepFastMin}
                      onChange={e => setSweepFastMin(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.fastMax')}</label>
                    <input type="number" min={2} max={100} value={sweepFastMax}
                      onChange={e => setSweepFastMax(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.fastStep')}</label>
                    <input type="number" min={1} max={50} value={sweepFastStep}
                      onChange={e => setSweepFastStep(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.slowMin')}</label>
                    <input type="number" min={3} max={500} value={sweepSlowMin}
                      onChange={e => setSweepSlowMin(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.slowMax')}</label>
                    <input type="number" min={3} max={500} value={sweepSlowMax}
                      onChange={e => setSweepSlowMax(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.slowStep')}</label>
                    <input type="number" min={1} max={100} value={sweepSlowStep}
                      onChange={e => setSweepSlowStep(Number(e.target.value))}
                      className="w-full px-2 py-1.5 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.startingBalance')}</label>
                    <input type="number" min={1000} step={1000} value={sweepBalance}
                      onChange={e => setSweepBalance(Number(e.target.value))}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">{t('backtest.numBars')}</label>
                    <select value={sweepBars} onChange={e => setSweepBars(Number(e.target.value))}
                      className="w-full px-3 py-2 border-2 border-gray-200 rounded-lg text-sm focus:border-cyan-400 focus:outline-none">
                      <option value={200}>{t('backtest.bars200s')}</option>
                      <option value={500}>{t('backtest.bars500s')}</option>
                      <option value={1000}>{t('backtest.bars1000s')}</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {remoteBacktest && !running && (
              <div className="mt-4 bg-sky-50 border border-sky-200 text-sky-900 rounded-lg px-3 py-2 text-sm">
                {t('backtest.remoteJobHint')}
              </div>
            )}

            {error && (
              <div className="mt-4 bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-sm">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={() => void runBacktest()}
              disabled={running || remoteBacktest}
              className="mt-5 w-full py-3 bg-cyan-600 text-white rounded-xl hover:bg-cyan-700 font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {running ? (
                <>
                  <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  {t('backtest.running')}
                </>
              ) : mode === 'sweep' ? t('backtest.runSweep') : t('backtest.runBacktest')}
            </button>
          </div>

          {/* ── Results Panel ─────────────────────────────────────── */}
          <div className="lg:col-span-3 space-y-4">

            {(running || activityLog.length > 0) && (
              <div className="bg-slate-900 text-slate-100 rounded-2xl border border-slate-700 shadow-md overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-700 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold tracking-tight">{t('backtest.activityTitle')}</h3>
                  {running && (
                    <span className="text-xs font-semibold text-emerald-400 shrink-0 flex items-center gap-1">
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      {t('backtest.activityLive')}
                    </span>
                  )}
                </div>
                <div className="h-52 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-snug">
                  {activityLog.length === 0 && running && (
                    <p className="text-slate-500 italic">{t('backtest.activityWaiting')}</p>
                  )}
                  {activityLog.map((line, i) => (
                    <div key={`${i}-${line.slice(0, 24)}`} className="whitespace-pre-wrap break-words border-b border-slate-800/60 py-1 last:border-0">
                      {line}
                    </div>
                  ))}
                  <div ref={activityEndRef} />
                </div>

                <div className="px-4 py-3 border-t border-slate-700/90 bg-gradient-to-b from-slate-900/40 to-slate-950/90">
                  <div className="flex justify-between items-start gap-3 mb-2">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-0.5">
                        {t('backtest.progressTitle')}
                      </div>
                      <div
                        className={`text-xs leading-snug font-medium ${
                          progressPhase === 'error' ? 'text-rose-300' : 'text-slate-200'
                        }`}
                      >
                        {t(`backtest.progressPhase.${progressPhase}`, { defaultValue: progressPhase })}
                      </div>
                      {engineBusy && (
                        <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                          {t('backtest.progressEngineBusy')}
                        </p>
                      )}
                    </div>
                    <div
                      className={`text-sm font-bold tabular-nums shrink-0 ${
                        progressPhase === 'error'
                          ? 'text-rose-400'
                          : engineBusy
                            ? 'text-cyan-300'
                            : 'text-cyan-400'
                      }`}
                    >
                      {progressPercent}%
                    </div>
                  </div>
                  <div className="relative h-2.5 rounded-full bg-slate-800 overflow-hidden ring-1 ring-slate-700/60 shadow-inner">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r transition-[width] duration-700 ease-out ${
                        progressPhase === 'error'
                          ? 'from-rose-900 via-rose-600 to-rose-400'
                          : `from-teal-800 via-cyan-600 to-cyan-400 ${
                              engineBusy
                                ? 'shadow-[0_0_14px_rgba(34,211,238,0.45)] animate-pulse'
                                : 'shadow-[0_0_10px_rgba(34,211,238,0.25)]'
                            }`
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                    />
                    {engineBusy && (
                      <div
                        className="pointer-events-none absolute inset-0 rounded-full opacity-40"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(90deg, transparent, transparent 8px, rgba(255,255,255,0.14) 8px, rgba(255,255,255,0.14) 16px)',
                          backgroundSize: '24px 100%',
                          animation: 'bt-progress-stripe 0.65s linear infinite',
                        }}
                      />
                    )}
                  </div>
                </div>

                <p className="text-[10px] text-slate-500 px-3 py-2 border-t border-slate-700 bg-slate-950/50">
                  {t('backtest.activityHint')}
                </p>
              </div>
            )}

            {running && (
              <div className="bg-cyan-50 border border-cyan-200 rounded-2xl p-10 text-center flex flex-col items-center justify-center">
                <svg className="animate-spin h-10 w-10 text-cyan-600 mb-3" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                <div className="text-cyan-800 font-semibold text-lg">
                  {mode === 'sweep' ? t('backtest.runningSweepTitle') : t('backtest.runningBacktestTitle')}
                </div>
                <div className="text-cyan-600 text-sm mt-1">
                  {mode === 'sweep' ? t('backtest.runningSweepSub') : t('backtest.runningBacktestSub')}
                </div>
              </div>
            )}

            {!running && !result && !sweepResult && (
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-12 text-center flex flex-col items-center justify-center">
                <div className="text-5xl mb-3">🔬</div>
                <div className="text-xl font-bold text-gray-900 mb-1">{t('backtest.emptyTitle')}</div>
                <div className="text-gray-500 text-sm">{t('backtest.emptyBody')}</div>
              </div>
            )}

            {/* Parameter Sweep Results */}
            {sweepResult && !running && mode === 'sweep' && (
              <div className="space-y-4">
                {/* Summary */}
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-gray-700">{t('backtest.sweepResults')}</h3>
                    <span className="text-xs bg-cyan-100 text-cyan-700 px-2 py-1 rounded-full font-semibold">
                      {t('backtest.tested', { n: sweepResult.combinations_tested })}
                    </span>
                  </div>
                  {sweepResult.best && (
                    <div className={`rounded-xl p-4 mb-3 ${sweepResult.best.total_pnl >= 0 ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
                      <div className="text-xs text-gray-500 mb-1">{t('backtest.bestConfig')}</div>
                      <div className={`text-2xl font-bold ${sweepResult.best.total_pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {sweepResult.best.total_pnl >= 0 ? '+' : ''}${sweepResult.best.total_pnl.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                      <div className="text-sm text-gray-600 mt-1">
                        {t('backtest.bestLine', {
                          fast: sweepResult.best.fast_period,
                          slow: sweepResult.best.slow_period,
                          wr: sweepResult.best.win_rate.toFixed(1),
                          tr: sweepResult.best.total_trades,
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Rankings table */}
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b border-gray-100">
                    <h3 className="text-sm font-bold text-gray-700">{t('backtest.allCombos')}</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-50">
                        <tr>
                          {[
                            t('backtest.thRank'),
                            t('backtest.thFast'),
                            t('backtest.thSlow'),
                            t('backtest.thPnl'),
                            t('backtest.thWr'),
                            t('backtest.thTrades'),
                            t('backtest.thDd'),
                            t('backtest.thSharpe'),
                          ].map((h, idx) => (
                            <th key={idx} className="px-3 py-2 text-left text-gray-500 font-semibold uppercase tracking-wide">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {sweepResult.results.map((r, i) => (
                          <tr key={i} className={`hover:bg-gray-50 ${i === 0 ? 'bg-amber-50' : ''}`}>
                            <td className="px-3 py-2 font-bold text-gray-500">
                              {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}
                            </td>
                            <td className="px-3 py-2 font-mono text-gray-700">{r.fast_period}</td>
                            <td className="px-3 py-2 font-mono text-gray-700">{r.slow_period}</td>
                            <td className={`px-3 py-2 font-bold ${r.total_pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                              {r.total_pnl >= 0 ? '+' : ''}${r.total_pnl.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className={`px-3 py-2 font-semibold ${r.win_rate >= 50 ? 'text-green-600' : 'text-gray-600'}`}>
                              {r.win_rate.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2 text-gray-700">{r.total_trades}</td>
                            <td className="px-3 py-2 text-orange-600">{r.max_drawdown.toFixed(2)}%</td>
                            <td className="px-3 py-2 text-gray-700">
                              {r.sharpe_ratio != null ? r.sharpe_ratio.toFixed(2) : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {result && !running && (
              <>
                {/* P&L banner */}
                <div className={`rounded-2xl border p-5 ${pnlBg(result.total_pnl)}`}>
                  <div className="flex items-end justify-between">
                    <div>
                      <div className="text-xs text-gray-500 mb-0.5">{t('backtest.totalPnl')}</div>
                      <div className={`text-4xl font-bold ${pnlColor(result.total_pnl)}`}>
                        {result.total_pnl >= 0 ? '+' : ''}${result.total_pnl.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-sm text-gray-500 mt-1">
                        {t('backtest.returnPct', {
                          pct: ((result.total_pnl / result.starting_balance) * 100).toFixed(2),
                        })}
                        &nbsp;·&nbsp;
                        {t('backtest.balanceArrow', {
                          from: result.starting_balance.toLocaleString(),
                          to: result.ending_balance.toLocaleString(),
                        })}
                      </div>
                    </div>
                    <div className="text-right text-xs text-gray-400">
                      {result.strategy_name && <div className="font-medium text-gray-700 mb-0.5">{result.strategy_name}</div>}
                      <div>{result.start_date} → {result.end_date}</div>
                      <div>{t('backtest.completed', { when: new Date(result.completed_at).toLocaleString() })}</div>
                    </div>
                  </div>
                </div>

                {/* Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {METRIC(t('backtest.mTotalTrades'), String(result.total_trades))}
                  {METRIC(t('backtest.mWinRate'), `${result.win_rate.toFixed(1)}%`, undefined, result.win_rate >= 50 ? 'text-green-600' : 'text-red-600')}
                  {METRIC(t('backtest.mMaxDd'), result.max_drawdown != null ? `${result.max_drawdown.toFixed(2)}%` : '-', undefined, 'text-orange-600')}
                  {METRIC(t('backtest.mSharpe'), result.sharpe_ratio != null ? result.sharpe_ratio.toFixed(2) : '-', undefined, result.sharpe_ratio && result.sharpe_ratio >= 1 ? 'text-green-600' : 'text-gray-700')}
                </div>
                {result.winning_trades != null && (
                  <div className="grid grid-cols-3 gap-3">
                    {METRIC(t('backtest.mWinning'), String(result.winning_trades), undefined, 'text-green-600')}
                    {METRIC(t('backtest.mLosing'), String(result.losing_trades ?? 0), undefined, 'text-red-600')}
                    {METRIC(t('backtest.mOrders'), String(result.total_orders ?? 0))}
                  </div>
                )}

                {/* Equity curve */}
                {equityCurve.length > 1 && (
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                    <h3 className="text-sm font-bold text-gray-700 mb-3">{t('backtest.equityCurve')}</h3>
                    <ResponsiveContainer width="100%" height={220}>
                      <LineChart data={equityCurve} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis
                          dataKey="time"
                          tickFormatter={formatTime}
                          tick={{ fontSize: 10, fill: '#9ca3af' }}
                          interval="preserveStartEnd"
                        />
                        <YAxis
                          tickFormatter={formatEquityLabel}
                          tick={{ fontSize: 10, fill: '#9ca3af' }}
                          width={60}
                        />
                        <Tooltip
                          formatter={(value: number) => [
                            `$${value.toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
                            t('backtest.equitySeries'),
                          ]}
                          labelFormatter={(label: string) => t('backtest.equityTime', { t: label })}
                          contentStyle={{ fontSize: 12, borderRadius: 8 }}
                        />
                        <ReferenceLine y={startingBalance} stroke="#d1d5db" strokeDasharray="4 2" />
                        <Line
                          type="monotone"
                          dataKey="equity"
                          stroke={result.total_pnl >= 0 ? '#16a34a' : '#dc2626'}
                          strokeWidth={2}
                          dot={false}
                          activeDot={{ r: 4 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                    <div className="flex justify-between text-xs text-gray-400 mt-1">
                      <span>{t('backtest.equityStart', { v: startingBalance.toLocaleString() })}</span>
                      <span>{t('backtest.equityEnd', { v: result.ending_balance.toLocaleString() })}</span>
                    </div>
                  </div>
                )}

                {/* Positions table (collapsible) */}
                {result.positions && result.positions.length > 0 && (
                  <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowPositions(v => !v)}
                      className="w-full flex justify-between items-center px-5 py-4 text-sm font-bold text-gray-700 hover:bg-gray-50"
                    >
                      <span>{t('backtest.positions', { n: result.positions.length })}</span>
                      <span>{showPositions ? '▲' : '▼'}</span>
                    </button>
                    {showPositions && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50">
                            <tr>
                              {[
                                t('backtest.thInst'),
                                t('backtest.thSide'),
                                t('backtest.thQty'),
                                t('backtest.thAvgO'),
                                t('backtest.thAvgC'),
                                t('backtest.thRPnl'),
                                t('backtest.thStatus'),
                              ].map((h, idx) => (
                                <th key={idx} className="px-4 py-2 text-left text-gray-500 font-semibold uppercase tracking-wide">{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-50">
                            {result.positions.slice(0, 50).map((pos, i) => {
                              const side = String(pos.side ?? '');
                              const isBuy = side.includes('LONG') || side.includes('BUY');
                              return (
                                <tr key={i} className="hover:bg-gray-50">
                                  <td className="px-4 py-2 font-mono text-gray-700">{pos.instrument_id}</td>
                                  <td className="px-4 py-2">
                                    <span className={`font-bold ${isBuy ? 'text-green-600' : 'text-red-600'}`}>
                                      {isBuy ? t('backtest.sideLong') : t('backtest.sideShort')}
                                    </span>
                                  </td>
                                  <td className="px-4 py-2 text-gray-700">{Number(pos.quantity).toLocaleString()}</td>
                                  <td className="px-4 py-2 text-gray-700">{pos.avg_px_open?.toFixed(5) ?? '-'}</td>
                                  <td className="px-4 py-2 text-gray-700">{pos.avg_px_close?.toFixed(5) ?? '-'}</td>
                                  <td className={`px-4 py-2 font-semibold ${pos.realized_pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                    {pos.realized_pnl >= 0 ? '+' : ''}{pos.realized_pnl?.toFixed(2) ?? '0.00'}
                                  </td>
                                  <td className="px-4 py-2">
                                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${pos.is_closed ? 'bg-gray-100 text-gray-600' : 'bg-green-100 text-green-700'}`}>
                                      {pos.is_closed ? t('backtest.posClosed') : t('backtest.posOpen')}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {result.positions.length > 50 && (
                          <div className="text-center text-xs text-gray-400 py-2">
                            {t('backtest.showing50', { n: result.positions.length })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
