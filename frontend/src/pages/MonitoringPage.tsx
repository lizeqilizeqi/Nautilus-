import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import { useWebSocket } from "@/hooks/useWebSocket";
import api from "@/lib/api";

interface SystemMetrics {
  cpu_percent: number;
  memory_used_gb: number;
  memory_total_gb: number;
  memory_percent: number;
  disk_used_gb: number;
  disk_total_gb: number;
  disk_percent: number;
  uptime_seconds: number;
  requests_total: number;
  active_connections?: number;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function MonitoringPage() {
  const { t } = useTranslation();
  const { success, error: notifyError } = useNotification();
  const { connected: wsConnected, lastMessage } = useWebSocket();
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsMetrics, setWsMetrics] = useState<{ cpu_percent?: number; memory_percent?: number } | null>(null);

  const fetchMetrics = useCallback(async () => {
    try {
      const data = await api.get<SystemMetrics>('/api/system/metrics');
      setMetrics(data);
    } catch {
      notifyError(t("sub.monitoring.loadFail"));
    } finally {
      setLoading(false);
    }
  }, [notifyError, t]);

  useEffect(() => {
    fetchMetrics();
    const interval = setInterval(fetchMetrics, 30_000);
    return () => clearInterval(interval);
  }, [fetchMetrics]);

  useEffect(() => {
    if (lastMessage?.type === "live_data" && lastMessage.metrics) {
      setWsMetrics(lastMessage.metrics);
    }
  }, [lastMessage]);

  const cpu = wsMetrics?.cpu_percent ?? metrics?.cpu_percent ?? 0;
  const mem = wsMetrics?.memory_percent ?? metrics?.memory_percent ?? 0;

  const cpuColor = (v: number) => v > 80 ? "text-red-600" : v > 60 ? "text-yellow-600" : "text-green-600";
  const memColor = (v: number) => v > 85 ? "text-red-600" : v > 70 ? "text-yellow-600" : "text-blue-600";

  const diskFreeGb =
    metrics ? (metrics.disk_total_gb - metrics.disk_used_gb).toFixed(0) : "0";

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">{t("sub.monitoring.title")}</h1>
              <p className="text-sm text-gray-500 mt-0.5">
                {loading ? t("sub.nav.loading") : (
                  <>
                    {t("sub.monitoring.subtitleLive")}
                    <span className={`ml-2 inline-block w-2 h-2 rounded-full ${wsConnected ? "bg-green-500" : "bg-red-400"}`} />
                    {wsConnected ? ` ${t("sub.monitoring.wsConnected")}` : ` ${t("sub.monitoring.wsDisconnected")}`}
                  </>
                )}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={fetchMetrics}>⟳ {t("sub.nav.refresh")}</Button>
              <Button variant="outline" onClick={() => window.location.href = "/admin"}>
                {t("sub.nav.backAdmin")}
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="grid md:grid-cols-4 gap-6 mb-6">
          <Card>
            <CardHeader className="pb-3">
              <CardDescription>
                {t("sub.monitoring.cpu")} {wsConnected && <span className="text-xs text-green-600">{t("sub.monitoring.liveTag")}</span>}
              </CardDescription>
              <CardTitle className={`text-3xl ${cpuColor(cpu)}`}>
                {loading ? "—" : `${cpu.toFixed(1)}%`}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="w-full bg-gray-200 rounded-full h-2">
                <div
                  className={`h-2 rounded-full transition-all ${cpu > 80 ? "bg-red-500" : cpu > 60 ? "bg-yellow-500" : "bg-green-500"}`}
                  style={{ width: `${Math.min(cpu, 100)}%` }}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>
                {t("sub.monitoring.memory")} {wsConnected && <span className="text-xs text-green-600">{t("sub.monitoring.liveTag")}</span>}
              </CardDescription>
              <CardTitle className={`text-3xl ${memColor(mem)}`}>
                {loading ? "—" : `${metrics?.memory_used_gb?.toFixed(1) ?? "—"}GB`}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <p className="text-xs text-gray-500 mb-1">
                {t("sub.monitoring.memOf", {
                  pct: mem.toFixed(1),
                  total: metrics?.memory_total_gb?.toFixed(1) ?? "—",
                })}
              </p>
              <div className="w-full bg-gray-200 rounded-full h-2">
                <div
                  className={`h-2 rounded-full transition-all ${mem > 85 ? "bg-red-500" : mem > 70 ? "bg-yellow-500" : "bg-blue-500"}`}
                  style={{ width: `${Math.min(mem, 100)}%` }}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t("sub.monitoring.disk")}</CardDescription>
              <CardTitle className="text-3xl text-gray-800">
                {loading ? "—" : `${metrics?.disk_used_gb?.toFixed(0) ?? "—"}GB`}
              </CardTitle>
            </CardHeader>
            {metrics && (
              <CardContent className="pt-0">
                <p className="text-xs text-gray-500 mb-1">
                  {t("sub.monitoring.diskOf", {
                    pct: metrics.disk_percent.toFixed(1),
                    total: metrics.disk_total_gb.toFixed(0),
                  })}
                </p>
                <div className="w-full bg-gray-200 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full transition-all ${metrics.disk_percent > 90 ? "bg-red-500" : "bg-gray-500"}`}
                    style={{ width: `${metrics.disk_percent}%` }}
                  />
                </div>
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t("sub.monitoring.uptime")}</CardDescription>
              <CardTitle className="text-3xl text-gray-800">
                {loading ? "—" : formatUptime(metrics?.uptime_seconds ?? 0)}
              </CardTitle>
            </CardHeader>
            {metrics && (
              <CardContent className="pt-0">
                <p className="text-xs text-gray-500">
                  {t("sub.monitoring.totalRequests", { n: (metrics.requests_total ?? 0).toLocaleString() })}
                </p>
              </CardContent>
            )}
          </Card>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("sub.monitoring.metricsCard")}</CardTitle>
              <CardDescription>{t("sub.monitoring.metricsDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={fetchMetrics}>
                {t("sub.monitoring.refreshMetrics")}
              </Button>
              <Button
                className="w-full"
                variant="outline"
                onClick={() => {
                  if (metrics) {
                    const blob = new Blob([JSON.stringify({ ...metrics, cpu_percent: cpu, memory_percent: mem }, null, 2)], { type: "application/json" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = `metrics-${new Date().toISOString()}.json`;
                    a.click();
                    success(t("sub.monitoring.exported"));
                  }
                }}
              >
                {t("sub.monitoring.exportMetrics")}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("sub.monitoring.alertsCard")}</CardTitle>
              <CardDescription>{t("sub.monitoring.alertsDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {cpu > 80 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
                  {t("sub.monitoring.highCpu", { v: cpu.toFixed(1) })}
                </div>
              )}
              {mem > 85 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
                  {t("sub.monitoring.highMem", { v: mem.toFixed(1) })}
                </div>
              )}
              {metrics && metrics.disk_percent > 90 && (
                <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-md text-sm text-yellow-700">
                  {t("sub.monitoring.lowDisk", { gb: diskFreeGb })}
                </div>
              )}
              {cpu <= 80 && mem <= 85 && (!metrics || metrics.disk_percent <= 90) && (
                <div className="p-3 bg-green-50 border border-green-200 rounded-md text-sm text-green-700">
                  {t("sub.monitoring.allNormal")}
                </div>
              )}
              <Button
                className="w-full"
                variant="outline"
                onClick={() => window.location.href = "/alerts"}
              >
                {t("sub.monitoring.viewPriceAlerts")}
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
