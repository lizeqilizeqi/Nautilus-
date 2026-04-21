import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import nautilusService from "@/services/nautilusService";

export default function DatabasePage() {
  const { t } = useTranslation();
  const { success, info, warning, error } = useNotification();

  const handleBackup = async (db: string) => {
    try {
      info(t("sub.database.backupStart", { db }));
      const result = await nautilusService.backupDatabase(db.toLowerCase());
      success(result.message);
    } catch {
      error(t("sub.database.backupFail", { db }));
    }
  };

  const handleOptimize = async (db: string) => {
    try {
      info(t("sub.database.optimizeStart", { db }));
      const result = await nautilusService.optimizeDatabase(db.toLowerCase());
      success(result.message);
    } catch {
      error(t("sub.database.optimizeFail", { db }));
    }
  };

  const handleClean = async (db: string) => {
    try {
      warning(t("sub.database.cleanStart", { db }));
      const result = await nautilusService.cleanCache(db.toLowerCase());
      success(result.message);
    } catch {
      error(t("sub.database.cleanFail", { db }));
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">{t("sub.database.title")}</h1>
            <Button variant="outline" onClick={() => window.location.href = '/admin'}>
              {t("sub.nav.backAdmin")}
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="grid md:grid-cols-3 gap-6">
          {/* PostgreSQL */}
          <Card>
            <CardHeader>
              <CardTitle>{t("sub.database.pgTitle")}</CardTitle>
              <CardDescription>{t("sub.database.pgDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => handleBackup('PostgreSQL')}>
                {t("sub.database.backupDb")}
              </Button>
              <Button className="w-full" variant="outline" onClick={() => handleOptimize('PostgreSQL')}>
                {t("sub.database.optimizeTables")}
              </Button>
            </CardContent>
          </Card>

          {/* Parquet */}
          <Card>
            <CardHeader>
              <CardTitle>{t("sub.database.parquetTitle")}</CardTitle>
              <CardDescription>{t("sub.database.parquetDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => handleBackup('Parquet')}>
                {t("sub.database.exportCat")}
              </Button>
              <Button className="w-full" variant="outline" onClick={() => handleClean('Parquet')}>
                {t("sub.database.cleanOld")}
              </Button>
            </CardContent>
          </Card>

          {/* Redis */}
          <Card>
            <CardHeader>
              <CardTitle>{t("sub.database.redisTitle")}</CardTitle>
              <CardDescription>{t("sub.database.redisDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => handleClean('Redis')}>
                {t("sub.database.flushCache")}
              </Button>
              <Button className="w-full" variant="outline" onClick={() => info(t("sub.database.redisStatsDemo"))}>
                {t("sub.database.viewStats")}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Maintenance Actions */}
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>{t("sub.database.maintTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid md:grid-cols-4 gap-4">
              <Button onClick={() => handleBackup('All databases')}>
                {t("sub.database.fullBackup")}
              </Button>
              <Button variant="outline" onClick={() => handleOptimize('All databases')}>
                {t("sub.database.optimizeAll")}
              </Button>
              <Button variant="outline" onClick={() => info(t("sub.database.exportingAll"))}>
                {t("sub.database.exportData")}
              </Button>
              <Button variant="outline" onClick={() => info(t("sub.database.openingLogs"))}>
                {t("sub.database.viewLogs")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
