import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import api from "@/lib/api";

interface Component {
  id: string;
  name: string;
  type: string;
  status: string;
}

const STATUS_STYLE: Record<string, string> = {
  running: "bg-green-100 text-green-700",
  active:  "bg-green-100 text-green-700",
  stopped: "bg-red-100 text-red-700",
  error:   "bg-red-100 text-red-700",
  paused:  "bg-yellow-100 text-yellow-700",
};

type ActionName = "Start" | "Stop" | "Restart";

export default function ComponentsPage() {
  const { t } = useTranslation();
  const { success, info, error: notifyError } = useNotification();
  const [components, setComponents] = useState<Component[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);

  const fetchComponents = useCallback(async () => {
    try {
      const data = await api.get<{ components: Component[] }>('/api/components');
      setComponents(data.components ?? []);
    } catch {
      notifyError(t("sub.components.loadFail"));
    } finally {
      setLoading(false);
    }
  }, [notifyError, t]);

  useEffect(() => {
    fetchComponents();
    const interval = setInterval(fetchComponents, 5000);
    return () => clearInterval(interval);
  }, [fetchComponents]);

  const impLabel: Record<ActionName, string> = {
    Start: t("sub.components.impStart"),
    Stop: t("sub.components.impStop"),
    Restart: t("sub.components.impRestart"),
  };
  const verbLabel: Record<ActionName, string> = {
    Start: t("sub.components.verbStart"),
    Stop: t("sub.components.verbStop"),
    Restart: t("sub.components.verbRestart"),
  };
  const resultLabel: Record<ActionName, string> = {
    Start: t("sub.components.resultStart"),
    Stop: t("sub.components.resultStop"),
    Restart: t("sub.components.resultRestart"),
  };

  const callAction = async (action: ActionName, componentId?: string) => {
    const key = componentId ?? "all";
    setActing(key + action);
    const apiLabel = componentId ?? "All components";
    const displayLabel = componentId ?? t("sub.components.allComponents");
    info(t("sub.components.actionInfo", { action: impLabel[action], target: displayLabel }));
    try {
      const endpoint = action === "Restart"
        ? "/api/component/restart"
        : action === "Stop"
        ? "/api/component/stop"
        : "/api/component/start";

      await api.post(endpoint, { component: apiLabel });
      success(t("sub.components.actionOk", { target: displayLabel, result: resultLabel[action] }));
      await fetchComponents();
    } catch {
      notifyError(
        t("sub.components.actionFail", {
          verb: verbLabel[action],
          target: displayLabel,
        })
      );
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">{t("sub.components.title")}</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {loading ? t("sub.nav.loading") : t("sub.components.subtitle", { count: components.length })}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={fetchComponents}>⟳ {t("sub.nav.refresh")}</Button>
            <Button variant="outline" onClick={() => window.location.href = "/admin"}>
              {t("sub.nav.backAdmin")}
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        {/* Bulk Actions */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>{t("sub.components.bulkTitle")}</CardTitle>
            <CardDescription>{t("sub.components.bulkDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-3">
              <Button onClick={() => callAction("Start")} disabled={acting !== null}>
                {t("sub.components.startAll")}
              </Button>
              <Button variant="outline" onClick={() => callAction("Stop")} disabled={acting !== null}>
                {t("sub.components.stopAll")}
              </Button>
              <Button variant="outline" onClick={() => callAction("Restart")} disabled={acting !== null}>
                {t("sub.components.restartAll")}
              </Button>
            </div>
          </CardContent>
        </Card>

        {loading ? (
          <div className="text-center py-16 text-gray-500 animate-pulse">{t("sub.components.loadingList")}</div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {components.map(comp => {
              const statusStyle = STATUS_STYLE[comp.status] ?? "bg-gray-100 text-gray-600";
              const isActing = acting === comp.id + "Restart" || acting === comp.id + "Stop";
              return (
                <Card key={comp.id}>
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between text-base">
                      {comp.name}
                      <span className={`text-xs px-2 py-1 rounded-full font-medium ${statusStyle}`}>
                        {comp.status}
                      </span>
                    </CardTitle>
                    <CardDescription>{comp.type}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isActing}
                        onClick={() => callAction("Stop", comp.id)}
                      >
                        {t("sub.components.stop")}
                      </Button>
                      <Button
                        size="sm"
                        disabled={isActing}
                        onClick={() => callAction("Restart", comp.id)}
                      >
                        {isActing ? "…" : t("sub.components.restart")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => info(t("sub.components.openingConfig", { name: comp.name }))}
                      >
                        {t("sub.components.config")}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
