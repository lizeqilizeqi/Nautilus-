import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import nautilusService, { type EngineInfo } from "@/services/nautilusService";

export default function AdminDashboard() {
  const { t } = useTranslation();
  const { success, error, info } = useNotification();
  const [engineInfo, setEngineInfo] = useState<EngineInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadEngineInfo();
  }, []);

  const loadEngineInfo = async () => {
    try {
      setLoading(true);
      const data = await nautilusService.getEngineInfo();
      setEngineInfo(data);
      success(t('admin.toastOk'));
    } catch (err) {
      error(t('admin.toastFail'));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleTestNotification = () => {
    success(t('admin.toastTest'));
  };

  const handleRefresh = () => {
    info(t('admin.toastRefreshing'));
    loadEngineInfo();
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{t('admin.title')}</h1>
              <p className="text-sm text-gray-600 mt-1">
                {loading
                  ? t('admin.connecting')
                  : engineInfo
                    ? t('admin.connected', { id: engineInfo.trader_id })
                    : t('admin.disconnected')}
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleRefresh} disabled={loading}>
                {loading ? t('admin.loadRefresh') : t('admin.refresh')}
              </Button>
              <Button variant="outline" onClick={() => window.location.href = '/'}>
                {t('admin.backHome')}
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-2">{t('admin.dashTitle')}</h2>
          <p className="text-gray-600">{t('admin.welcome')}</p>
        </div>

        {/* Stats Grid */}
        <div className="grid md:grid-cols-4 gap-6 mb-8">
          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t('admin.statsOps')}</CardDescription>
              <CardTitle className="text-3xl">140+</CardTitle>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t('admin.statsPages')}</CardDescription>
              <CardTitle className="text-3xl">8</CardTitle>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t('admin.statsApi')}</CardDescription>
              <CardTitle className="text-3xl">15+</CardTitle>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardDescription>{t('admin.statsStatus')}</CardDescription>
              <CardTitle className="text-3xl text-green-600">{t('admin.statsLive')}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        {/* Feature Cards */}
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardDbTitle')}</CardTitle>
              <CardDescription>{t('admin.cardDbDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardDbBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/database'}>
                {t('admin.cardDbCta')}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardCompTitle')}</CardTitle>
              <CardDescription>{t('admin.cardCompDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardCompBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/components'}>
                {t('admin.cardCompCta')}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardFeatTitle')}</CardTitle>
              <CardDescription>{t('admin.cardFeatDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardFeatBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/features'}>
                {t('admin.cardFeatCta')}
              </Button>
            </CardContent>
          </Card>

<Card>
            <CardHeader>
              <CardTitle>{t('admin.cardAdTitle')}</CardTitle>
              <CardDescription>{t('admin.cardAdDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardAdBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/adapters'}>
                {t('admin.cardAdCta')}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardMonTitle')}</CardTitle>
              <CardDescription>{t('admin.cardMonDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardMonBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/monitoring'}>
                {t('admin.cardMonCta')}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardSetTitle')}</CardTitle>
              <CardDescription>{t('admin.cardSetDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardSetBody')}
              </p>
              <Button onClick={() => window.location.href = '/admin/settings'}>
                {t('admin.cardSetCta')}
              </Button>
            </CardContent>
          </Card>

          {/* API Configuration Card */}
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardApiTitle')}</CardTitle>
              <CardDescription>{t('admin.cardApiDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardApiBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/api-config'}>
                {t('admin.cardApiCta')}
              </Button>
            </CardContent>
          </Card>

          {/* Database Management Card */}
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardDbmTitle')}</CardTitle>
              <CardDescription>{t('admin.cardDbmDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardDbmBody')}
              </p>
              <Button onClick={() => window.location.href = '/admin/db-management'}>
                {t('admin.cardDbmCta')}
              </Button>
            </CardContent>
          </Card>

{/* Positions Card */}
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardPosTitle')}</CardTitle>
              <CardDescription>{t('admin.cardPosDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardPosBody')}
              </p>
              <Button className="w-full" onClick={() => window.location.href = '/admin/positions'}>
                {t('admin.cardPosCta')}
              </Button>
            </CardContent>
          </Card>

{/* User Management Card */}
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardUsersTitle')}</CardTitle>
              <CardDescription>{t('admin.cardUsersDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardUsersBody')}
              </p>
              <Button onClick={() => window.location.href = '/admin/users'}>
                {t('admin.cardUsersCta')}
              </Button>
            </CardContent>
          </Card>

{/* Documentation Card */}
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.cardDocsTitle')}</CardTitle>
              <CardDescription>{t('admin.cardDocsDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-600 mb-4">
                {t('admin.cardDocsBody')}
              </p>
              <Button onClick={() => window.location.href = '/docs'}>
                {t('admin.cardDocsCta')}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Test Notification */}
        <div className="mt-8">
          <Card>
            <CardHeader>
              <CardTitle>{t('admin.notifTitle')}</CardTitle>
              <CardDescription>{t('admin.notifDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={handleTestNotification}>
                {t('admin.notifCta')}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Info */}
        <div className="mt-8 text-center text-sm text-gray-500">
          <p>{t('admin.footerVersion')}</p>
          <p className="mt-2">
            <a href="https://github.com/Black101081/Nautilus-Web-Interface" className="text-blue-600 hover:underline">
              {t('admin.footerGithub')}
            </a>
          </p>
        </div>
      </main>
    </div>
  );
}

