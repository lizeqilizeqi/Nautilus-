import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import { useState } from "react";

type FeatureKey = "liveTrading" | "backtesting" | "paperTrading" | "riskManagement" | "advancedAnalytics" | "multiExchange";
type ServiceKey = "marketDataSvc" | "orderExecSvc" | "riskSvc" | "analyticsSvc";
type SvcAction = "Start" | "Stop" | "Restart";

export default function FeaturesPage() {
  const { t } = useTranslation();
  const { success, info } = useNotification();
  const [features] = useState<{ id: number; nameKey: FeatureKey; enabled: boolean }[]>([
    { id: 1, nameKey: "liveTrading", enabled: true },
    { id: 2, nameKey: "backtesting", enabled: true },
    { id: 3, nameKey: "paperTrading", enabled: false },
    { id: 4, nameKey: "riskManagement", enabled: true },
    { id: 5, nameKey: "advancedAnalytics", enabled: false },
    { id: 6, nameKey: "multiExchange", enabled: true },
  ]);

  const [services] = useState<{ id: number; nameKey: ServiceKey; status: "running" | "stopped" }[]>([
    { id: 1, nameKey: "marketDataSvc", status: "running" },
    { id: 2, nameKey: "orderExecSvc", status: "running" },
    { id: 3, nameKey: "riskSvc", status: "stopped" },
    { id: 4, nameKey: "analyticsSvc", status: "running" },
  ]);

  const featureLabel = (k: FeatureKey) => t(`sub.features.names.${k}`);
  const serviceLabel = (k: ServiceKey) => t(`sub.features.names.${k}`);

  const handleToggleFeature = (nameKey: FeatureKey | "all") => {
    const name =
      nameKey === "all" ? t("sub.features.allFeatures") : featureLabel(nameKey);
    info(t("sub.features.toggling", { name }));
    setTimeout(() => success(t("sub.features.toggleOk", { name })), 1000);
  };

  const handleServiceAction = (nameKey: ServiceKey, action: SvcAction) => {
    const name = serviceLabel(nameKey);
    const msgKey =
      action === "Start" ? "svcInfoStart" : action === "Stop" ? "svcInfoStop" : "svcInfoRestart";
    info(t(`sub.features.${msgKey}`, { name }));
    const okKey =
      action === "Start" ? "svcOkStart" : action === "Stop" ? "svcOkStop" : "svcOkRestart";
    setTimeout(() => success(t(`sub.features.${okKey}`, { name })), 1000);
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">{t("sub.features.title")}</h1>
            <Button variant="outline" onClick={() => window.location.href = '/admin'}>
              {t("sub.nav.backAdmin")}
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        {/* Features Section */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">{t("sub.features.flagsTitle")}</h2>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => handleToggleFeature("all")}>
                {t("sub.features.enableAll")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleToggleFeature("all")}>
                {t("sub.features.disableAll")}
              </Button>
            </div>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {features.map(feature => (
              <Card key={feature.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{featureLabel(feature.nameKey)}</CardTitle>
                    <span className={`text-xs px-2 py-1 rounded ${
                      feature.enabled
                        ? 'bg-green-100 text-green-700'
                        : 'bg-gray-100 text-gray-700'
                    }`}>
                      {feature.enabled ? t("sub.features.stateEnabled") : t("sub.features.stateDisabled")}
                    </span>
                  </div>
                </CardHeader>
                <CardContent>
                  <Button
                    size="sm"
                    className="w-full"
                    variant={feature.enabled ? 'outline' : 'default'}
                    onClick={() => handleToggleFeature(feature.nameKey)}
                  >
                    {feature.enabled ? t("sub.features.disable") : t("sub.features.enable")}
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* Services Section */}
        <div>
          <h2 className="text-xl font-bold mb-4">{t("sub.features.servicesTitle")}</h2>
          <div className="grid md:grid-cols-2 gap-6">
            {services.map(service => (
              <Card key={service.id}>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    {serviceLabel(service.nameKey)}
                    <span className={`text-xs px-2 py-1 rounded ${
                      service.status === 'running'
                        ? 'bg-green-100 text-green-700'
                        : 'bg-gray-100 text-gray-700'
                    }`}>
                      {service.status === "running"
                        ? t("sub.features.statusRunning")
                        : t("sub.features.statusStopped")}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-4 gap-2">
                    <Button size="sm" onClick={() => handleServiceAction(service.nameKey, "Start")}>
                      {t("sub.features.start")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleServiceAction(service.nameKey, "Stop")}>
                      {t("sub.features.stop")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleServiceAction(service.nameKey, "Restart")}>
                      {t("sub.features.restart")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => info(t("sub.features.openingConfig", { name: serviceLabel(service.nameKey) }))}>
                      {t("sub.features.config")}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
