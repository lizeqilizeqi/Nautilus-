import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import api from "@/lib/api";

function TwoFactorCard() {
  const { t } = useTranslation();
  const { success, error: notifyError } = useNotification();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setupData, setSetupData] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"idle" | "enabling" | "disabling">("idle");

  useEffect(() => {
    api.get<{ two_factor_enabled: boolean }>("/api/auth/2fa/status")
      .then(d => setEnabled(d.two_factor_enabled))
      .catch(() => setEnabled(false));
  }, []);

  const startSetup = async () => {
    setBusy(true);
    try {
      const d = await api.get<{ secret: string; otpauth_uri: string }>("/api/auth/2fa/setup");
      setSetupData(d);
      setMode("enabling");
      setCode("");
    } catch { notifyError(t("sub.settings.secretFail")); }
    finally { setBusy(false); }
  };

  const confirmEnable = async () => {
    if (code.length < 6) return;
    setBusy(true);
    try {
      await api.post("/api/auth/2fa/enable", { totp_code: code });
      setEnabled(true);
      setMode("idle");
      setSetupData(null);
      setCode("");
      success(t("sub.settings.twofaOn"));
    } catch { notifyError(t("sub.settings.twofaInvalid")); }
    finally { setBusy(false); }
  };

  const startDisable = () => { setMode("disabling"); setCode(""); };

  const confirmDisable = async () => {
    if (code.length < 6) return;
    setBusy(true);
    try {
      await api.post("/api/auth/2fa/disable", { totp_code: code });
      setEnabled(false);
      setMode("idle");
      setCode("");
      success(t("sub.settings.twofaOff"));
    } catch { notifyError(t("sub.settings.twofaInvalidShort")); }
    finally { setBusy(false); }
  };

  const cancel = () => { setMode("idle"); setSetupData(null); setCode(""); };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sub.settings.twofaTitle")}</CardTitle>
        <CardDescription>{t("sub.settings.twofaDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold ${
            enabled ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"
          }`}>
            <span className={`w-2 h-2 rounded-full ${enabled ? "bg-green-500" : "bg-gray-400"}`} />
            {enabled === null ? t("sub.settings.checking") : enabled ? t("sub.nav.enabled") : t("sub.nav.disabled")}
          </span>
        </div>

        {mode === "idle" && enabled !== null && (
          enabled
            ? <Button variant="outline" onClick={startDisable} className="text-red-600 border-red-200 hover:bg-red-50">
                {t("sub.settings.disable2fa")}
              </Button>
            : <Button onClick={startSetup} disabled={busy}>
                {busy ? t("sub.settings.generating") : t("sub.settings.setup2fa")}
              </Button>
        )}

        {mode === "enabling" && setupData && (
          <div className="space-y-4">
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
              <p className="text-sm font-semibold text-amber-800 mb-2">{t("sub.settings.step1Title")}</p>
              <p className="text-xs text-amber-700 mb-3">
                {t("sub.settings.step1Body")}
              </p>
              <div className="font-mono text-sm bg-white border rounded px-3 py-2 break-all select-all mb-3">
                {setupData.secret}
              </div>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(setupData.otpauth_uri)}`}
                alt={t("sub.settings.qrAlt")}
                className="rounded border"
                width={160}
                height={160}
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
              />
            </div>
            <div>
              <p className="text-sm font-semibold mb-2">{t("sub.settings.step2Title")}</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={e => setCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-32 px-3 py-2 border rounded-md font-mono text-lg tracking-widest text-center"
                  autoFocus
                />
                <Button onClick={confirmEnable} disabled={busy || code.length < 6}>
                  {busy ? t("sub.settings.verifying") : t("sub.settings.activate")}
                </Button>
                <Button variant="outline" onClick={cancel}>{t("sub.nav.cancel")}</Button>
              </div>
            </div>
          </div>
        )}

        {mode === "disabling" && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">{t("sub.settings.disablePrompt")}</p>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="w-32 px-3 py-2 border rounded-md font-mono text-lg tracking-widest text-center"
                autoFocus
              />
              <Button variant="outline" onClick={confirmDisable} disabled={busy || code.length < 6}
                className="text-red-600 border-red-200 hover:bg-red-50">
                {busy ? t("sub.settings.verifying") : t("sub.settings.disable2fa")}
              </Button>
              <Button variant="outline" onClick={cancel}>{t("sub.nav.cancel")}</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface Settings {
  system_name: string;
  environment: string;
  email_notifications: boolean;
  slack_notifications: boolean;
  sms_alerts: boolean;
  session_timeout: number;
  two_factor_auth: boolean;
  max_concurrent_requests: number;
  cache_ttl: number;
}

const DEFAULTS: Settings = {
  system_name: "Nautilus Trader",
  environment: "Production",
  email_notifications: true,
  slack_notifications: false,
  sms_alerts: false,
  session_timeout: 30,
  two_factor_auth: true,
  max_concurrent_requests: 100,
  cache_ttl: 3600,
};

export default function SettingsPage() {
  const { t } = useTranslation();
  const { success, error: notifyError, warning } = useNotification();
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<Settings>('/api/settings')
      .then(data => setSettings({ ...DEFAULTS, ...data }))
      .catch(() => {/* use defaults */})
      .finally(() => setLoading(false));
  }, []);

  const set = (key: keyof Settings, value: Settings[keyof Settings]) =>
    setSettings(prev => ({ ...prev, [key]: value }));

  const saveAll = async () => {
    setSaving(true);
    try {
      await api.post('/api/settings', settings);
      success(t("sub.settings.saveOk"));
    } catch {
      notifyError(t("sub.settings.saveFail"));
    } finally {
      setSaving(false);
    }
  };

  const resetAll = () => {
    setSettings(DEFAULTS);
    warning(t("sub.settings.resetWarn"));
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-500 animate-pulse">{t("sub.settings.loading")}</p>
      </div>
    );
  }

  const notifFields: [keyof Settings, string][] = [
    ["email_notifications", t("sub.settings.emailNotif")],
    ["slack_notifications", t("sub.settings.slackNotif")],
    ["sms_alerts", t("sub.settings.smsAlerts")],
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">{t("sub.settings.title")}</h1>
            <Button variant="outline" onClick={() => window.location.href = "/admin"}>
              {t("sub.nav.backAdmin")}
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("sub.settings.generalTitle")}</CardTitle>
              <CardDescription>{t("sub.settings.generalDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <label className="text-sm font-medium">{t("sub.settings.systemName")}</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border rounded-md"
                  value={settings.system_name}
                  onChange={e => set("system_name", e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">{t("sub.settings.environment")}</label>
                <select
                  className="w-full px-3 py-2 border rounded-md"
                  value={settings.environment}
                  onChange={e => set("environment", e.target.value)}
                >
                  <option value="Production">{t("sub.settings.envProd")}</option>
                  <option value="Staging">{t("sub.settings.envStaging")}</option>
                  <option value="Development">{t("sub.settings.envDev")}</option>
                </select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("sub.settings.notifTitle")}</CardTitle>
              <CardDescription>{t("sub.settings.notifDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {notifFields.map(([key, label]) => (
                <div key={key} className="flex items-center justify-between">
                  <label className="text-sm font-medium">{label}</label>
                  <input
                    type="checkbox"
                    className="w-4 h-4"
                    checked={settings[key] as boolean}
                    onChange={e => set(key, e.target.checked)}
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("sub.settings.securityTitle")}</CardTitle>
              <CardDescription>{t("sub.settings.securityDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <label className="text-sm font-medium">{t("sub.settings.sessionTimeout")}</label>
                <input
                  type="number"
                  className="w-full px-3 py-2 border rounded-md"
                  value={settings.session_timeout}
                  onChange={e => set("session_timeout", parseInt(e.target.value) || 30)}
                />
                <p className="text-xs text-gray-400">
                  {t("sub.settings.sessionHint")}
                </p>
              </div>
            </CardContent>
          </Card>

          <TwoFactorCard />

          <Card>
            <CardHeader>
              <CardTitle>{t("sub.settings.perfTitle")}</CardTitle>
              <CardDescription>{t("sub.settings.perfDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <label className="text-sm font-medium">{t("sub.settings.maxConcurrent")}</label>
                <input
                  type="number"
                  className="w-full px-3 py-2 border rounded-md"
                  value={settings.max_concurrent_requests}
                  onChange={e => set("max_concurrent_requests", parseInt(e.target.value) || 100)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">{t("sub.settings.cacheTtl")}</label>
                <input
                  type="number"
                  className="w-full px-3 py-2 border rounded-md"
                  value={settings.cache_ttl}
                  onChange={e => set("cache_ttl", parseInt(e.target.value) || 3600)}
                />
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="mt-6">
          <CardHeader>
            <CardTitle>{t("sub.settings.globalTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex gap-4">
              <Button onClick={saveAll} disabled={saving}>
                {saving ? t("sub.settings.saving") : t("sub.settings.saveAll")}
              </Button>
              <Button variant="outline" onClick={resetAll}>
                {t("sub.settings.resetDefaults")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
