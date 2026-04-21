import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNotification } from "@/contexts/NotificationContext";
import { API_CONFIG } from '@/config';

interface ApiEndpoint {
  id: number;
  name: string;
  url: string;
  description: string;
  is_active: boolean;
  last_updated: string;
}

interface ApiRoute {
  id: number;
  api_endpoint_id: number;
  method: string;
  path: string;
  description: string;
  parameters: string;
  is_active: number;
  requires_auth: number;
  created_at: string;
  last_updated: string;
}

interface ApiHealth {
  endpoint: string;
  status: 'healthy' | 'unhealthy' | 'checking';
  response_time?: number;
  error?: string;
}

export default function ApiConfigPage() {
  const { t } = useTranslation();
  const { success, error: showError } = useNotification();
  const [endpoints, setEndpoints] = useState<ApiEndpoint[]>([]);
  const [routes, setRoutes] = useState<Record<number, ApiRoute[]>>({});
  const [healthStatus, setHealthStatus] = useState<Record<string, ApiHealth>>({});
  const [loading, setLoading] = useState(true);
  const [selectedEndpoint, setSelectedEndpoint] = useState<number | null>(null);
  const [editingRoute, setEditingRoute] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({ method: '', path: '', description: '', parameters: '{}' });
  const [showAddRoute, setShowAddRoute] = useState(false);
  const [testingRoute, setTestingRoute] = useState<number | null>(null);
  const [testResults, setTestResults] = useState<Record<number, any>>({});

  useEffect(() => {
    loadEndpoints();
  }, []);

  const loadEndpoints = async () => {
    try {
      setLoading(true);
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/endpoints`);
      const data = await response.json();
      setEndpoints(data.endpoints || []);
      
      // Load routes for all endpoints
      for (const ep of data.endpoints || []) {
        await loadRoutes(ep.id);
        checkHealth(ep);
      }
    } catch (err) {
      showError(t('sub.apiCfg.loadFail'));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const loadRoutes = async (endpointId: number) => {
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes/by-endpoint/${endpointId}`);
      const data = await response.json();
      setRoutes(prev => ({ ...prev, [endpointId]: data.routes || [] }));
    } catch (err) {
      console.error('Failed to load routes:', err);
    }
  };

  const checkHealth = async (endpoint: ApiEndpoint) => {
    setHealthStatus(prev => ({
      ...prev,
      [endpoint.name]: { endpoint: endpoint.url, status: 'checking' }
    }));

    const startTime = Date.now();
    try {
      const response = await fetch(`${endpoint.url}/api/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000)
      });
      
      const responseTime = Date.now() - startTime;
      
      if (response.ok) {
        setHealthStatus(prev => ({
          ...prev,
          [endpoint.name]: {
            endpoint: endpoint.url,
            status: 'healthy',
            response_time: responseTime
          }
        }));
      } else {
        setHealthStatus(prev => ({
          ...prev,
          [endpoint.name]: {
            endpoint: endpoint.url,
            status: 'unhealthy',
            error: `HTTP ${response.status}`
          }
        }));
      }
    } catch (err: any) {
      setHealthStatus(prev => ({
        ...prev,
        [endpoint.name]: {
          endpoint: endpoint.url,
          status: 'unhealthy',
          error: err.message || 'Connection failed'
        }
      }));
    }
  };

  const handleToggleRoute = async (routeId: number, currentStatus: number) => {
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes/${routeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: currentStatus === 1 ? 0 : 1 })
      });

      if (response.ok) {
        success(currentStatus === 1 ? t('sub.apiCfg.routeDisabled') : t('sub.apiCfg.routeEnabled'));
        if (selectedEndpoint) {
          await loadRoutes(selectedEndpoint);
        }
      }
    } catch (err) {
      showError(t('sub.apiCfg.toggleFail'));
    }
  };

  const handleTestRoute = async (route: ApiRoute) => {
    setTestingRoute(route.id);
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes/${route.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      
      const result = await response.json();
      setTestResults(prev => ({ ...prev, [route.id]: result }));
      
      if (result.success) {
        success(t('sub.apiCfg.routeTestOk', { ms: result.response_time?.toFixed(0) ?? '0' }));
      } else {
        showError(t('sub.apiCfg.routeTestFail', { err: result.error || t('sub.apiCfg.unknown') }));
      }
    } catch (err) {
      showError(t('sub.apiCfg.testFail'));
    } finally {
      setTestingRoute(null);
    }
  };

  const handleEditRoute = (route: ApiRoute) => {
    setEditingRoute(route.id);
    setEditForm({
      method: route.method,
      path: route.path,
      description: route.description,
      parameters: route.parameters
    });
  };

  const handleSaveRoute = async (routeId: number) => {
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes/${routeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm)
      });

      if (response.ok) {
        success(t('sub.apiCfg.routeUpdated'));
        setEditingRoute(null);
        if (selectedEndpoint) {
          await loadRoutes(selectedEndpoint);
        }
      }
    } catch (err) {
      showError(t('sub.apiCfg.updateFail'));
    }
  };

  const handleAddRoute = async () => {
    if (!selectedEndpoint) return;
    
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...editForm,
          api_endpoint_id: selectedEndpoint
        })
      });

      if (response.ok) {
        success(t('sub.apiCfg.routeAdded'));
        setShowAddRoute(false);
        setEditForm({ method: 'GET', path: '', description: '', parameters: '{}' });
        await loadRoutes(selectedEndpoint);
      }
    } catch (err) {
      showError(t('sub.apiCfg.addFail'));
    }
  };

  const handleDeleteRoute = async (routeId: number) => {
    if (!confirm(t('sub.apiCfg.deleteConfirm'))) return;
    
    try {
      const response = await fetch(`${API_CONFIG.ADMIN_DB_API_URL}/api/admin/routes/${routeId}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        success(t('sub.apiCfg.routeDeleted'));
        if (selectedEndpoint) {
          await loadRoutes(selectedEndpoint);
        }
      }
    } catch (err) {
      showError(t('sub.apiCfg.deleteFail'));
    }
  };

  const getMethodColor = (method: string) => {
    const colors: Record<string, string> = {
      'GET': 'bg-blue-100 text-blue-700',
      'POST': 'bg-green-100 text-green-700',
      'PUT': 'bg-yellow-100 text-yellow-700',
      'DELETE': 'bg-red-100 text-red-700',
      'PATCH': 'bg-purple-100 text-purple-700'
    };
    return colors[method] || 'bg-gray-100 text-gray-700';
  };

  const getStatusBadge = (health: ApiHealth | undefined) => {
    if (!health) return <span className="px-2 py-1 text-xs rounded bg-gray-200 text-gray-600">{t('sub.apiCfg.unknown')}</span>;

    switch (health.status) {
      case 'healthy':
        return (
          <span className="px-2 py-1 text-xs rounded bg-green-100 text-green-700">
            {t('sub.apiCfg.healthyBadge', { label: t('sub.apiCfg.healthy'), ms: health.response_time ?? 0 })}
          </span>
        );
      case 'unhealthy':
        return (
          <span className="px-2 py-1 text-xs rounded bg-red-100 text-red-700">
            {t('sub.apiCfg.unhealthyBadge', { label: t('sub.apiCfg.unhealthy') })}{health.error && ` (${health.error})`}
          </span>
        );
      case 'checking':
        return <span className="px-2 py-1 text-xs rounded bg-yellow-100 text-yellow-700">{t('sub.apiCfg.checking')}</span>;
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{t('sub.apiCfg.title')}</h1>
              <p className="text-sm text-gray-600 mt-1">
                {t('sub.apiCfg.subtitle')}
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={loadEndpoints} variant="outline">
                ↻ {t('sub.nav.refresh')}
              </Button>
              <Button onClick={() => window.history.back()} variant="outline">
                {t('sub.nav.back')}
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        {loading ? (
          <div className="text-center py-12 text-gray-500">{t('sub.apiCfg.loading')}</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left: API Endpoints List */}
            <div className="lg:col-span-1">
              <Card>
                <CardHeader>
                  <CardTitle>{t('sub.apiCfg.apiServices')}</CardTitle>
                  <CardDescription>{t('sub.apiCfg.selectApi')}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {endpoints.map(endpoint => (
                      <div
                        key={endpoint.id}
                        className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                          selectedEndpoint === endpoint.id 
                            ? 'border-blue-500 bg-blue-50' 
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                        onClick={() => setSelectedEndpoint(endpoint.id)}
                      >
                        <div className="flex items-start justify-between mb-2">
                          <div className="font-semibold text-sm">{endpoint.name}</div>
                          {getStatusBadge(healthStatus[endpoint.name])}
                        </div>
                        <div className="text-xs text-gray-600 mb-2">{endpoint.description}</div>
                        <div className="text-xs font-mono text-gray-500 break-all">{endpoint.url}</div>
                        <div className="mt-2 text-xs text-gray-500">
                          {t('sub.apiCfg.routesCount', { n: routes[endpoint.id]?.length || 0 })}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right: Routes Management */}
            <div className="lg:col-span-2">
              {selectedEndpoint ? (
                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle>{t('sub.apiCfg.routesTitle')}</CardTitle>
                        <CardDescription>
                          {t('sub.apiCfg.routesFor', { name: endpoints.find(e => e.id === selectedEndpoint)?.name ?? '' })}
                        </CardDescription>
                      </div>
                      <Button 
                        onClick={() => {
                          setShowAddRoute(true);
                          setEditForm({ method: 'GET', path: '', description: '', parameters: '{}' });
                        }}
                        size="sm"
                      >
                        {t('sub.apiCfg.addRoute')}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {/* Add Route Form */}
                    {showAddRoute && (
                      <div className="mb-6 p-4 border border-green-200 rounded-lg bg-green-50">
                        <h4 className="font-semibold mb-3">{t('sub.apiCfg.addNewRoute')}</h4>
                        <div className="grid grid-cols-2 gap-3 mb-3">
                          <div>
                            <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.method')}</label>
                            <select
                              value={editForm.method}
                              onChange={(e) => setEditForm({ ...editForm, method: e.target.value })}
                              className="w-full px-3 py-2 border rounded-md text-sm"
                            >
                              <option value="GET">GET</option>
                              <option value="POST">POST</option>
                              <option value="PUT">PUT</option>
                              <option value="DELETE">DELETE</option>
                              <option value="PATCH">PATCH</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.path')}</label>
                            <input
                              type="text"
                              value={editForm.path}
                              onChange={(e) => setEditForm({ ...editForm, path: e.target.value })}
                              className="w-full px-3 py-2 border rounded-md font-mono text-sm"
                              placeholder={t('sub.apiCfg.pathPh')}
                            />
                          </div>
                        </div>
                        <div className="mb-3">
                          <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.description')}</label>
                          <input
                            type="text"
                            value={editForm.description}
                            onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                            className="w-full px-3 py-2 border rounded-md text-sm"
                            placeholder={t('sub.apiCfg.descPh')}
                          />
                        </div>
                        <div className="mb-3">
                          <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.paramsJson')}</label>
                          <textarea
                            value={editForm.parameters}
                            onChange={(e) => setEditForm({ ...editForm, parameters: e.target.value })}
                            className="w-full px-3 py-2 border rounded-md font-mono text-xs"
                            rows={3}
                            placeholder={t('sub.apiCfg.paramsPh')}
                          />
                        </div>
                        <div className="flex gap-2">
                          <Button onClick={handleAddRoute} size="sm" className="bg-green-600 hover:bg-green-700">
                            {t('sub.nav.saveIcon')}
                          </Button>
                          <Button onClick={() => setShowAddRoute(false)} size="sm" variant="outline">
                            {t('sub.nav.cancel')}
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Routes List */}
                    <div className="space-y-3">
                      {routes[selectedEndpoint]?.map(route => (
                        <div key={route.id} className="border rounded-lg p-4">
                          {editingRoute === route.id ? (
                            // Edit Mode
                            <div className="space-y-3">
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.method')}</label>
                                  <select
                                    value={editForm.method}
                                    onChange={(e) => setEditForm({ ...editForm, method: e.target.value })}
                                    className="w-full px-3 py-2 border rounded-md text-sm"
                                  >
                                    <option value="GET">GET</option>
                                    <option value="POST">POST</option>
                                    <option value="PUT">PUT</option>
                                    <option value="DELETE">DELETE</option>
                                    <option value="PATCH">PATCH</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.path')}</label>
                                  <input
                                    type="text"
                                    value={editForm.path}
                                    onChange={(e) => setEditForm({ ...editForm, path: e.target.value })}
                                    className="w-full px-3 py-2 border rounded-md font-mono text-sm"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block text-sm font-medium mb-1">{t('sub.apiCfg.description')}</label>
                                <input
                                  type="text"
                                  value={editForm.description}
                                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                                  className="w-full px-3 py-2 border rounded-md text-sm"
                                />
                              </div>
                              <div className="flex gap-2">
                                <Button onClick={() => handleSaveRoute(route.id)} size="sm" className="bg-green-600">
                                  {t('sub.nav.saveIcon')}
                                </Button>
                                <Button onClick={() => setEditingRoute(null)} size="sm" variant="outline">
                                  {t('sub.nav.cancel')}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            // View Mode
                            <>
                              <div className="flex items-start justify-between mb-3">
                                <div className="flex items-center gap-2">
                                  <span className={`px-2 py-1 text-xs font-semibold rounded ${getMethodColor(route.method)}`}>
                                    {route.method}
                                  </span>
                                  <span className="font-mono text-sm">{route.path}</span>
                                  {route.is_active === 0 && (
                                    <span className="px-2 py-1 text-xs rounded bg-gray-200 text-gray-600">
                                      {t('sub.apiCfg.disabled')}
                                    </span>
                                  )}
                                  {route.requires_auth === 1 && (
                                    <span className="px-2 py-1 text-xs rounded bg-orange-100 text-orange-700">
                                      {t('sub.apiCfg.authBadge')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              
                              <div className="text-sm text-gray-600 mb-3">{route.description}</div>
                              
                              {route.parameters !== '{}' && (
                                <div className="mb-3">
                                  <div className="text-xs font-medium text-gray-700 mb-1">{t('sub.apiCfg.parameters')}</div>
                                  <pre className="text-xs bg-gray-100 p-2 rounded font-mono overflow-x-auto">
                                    {route.parameters}
                                  </pre>
                                </div>
                              )}

                              {testResults[route.id] && (
                                <div className={`mb-3 p-2 rounded text-xs ${
                                  testResults[route.id].success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'
                                }`}>
                                  <div className="font-semibold mb-1">
                                    {t('sub.apiCfg.testResult')} {testResults[route.id].success ? t('sub.apiCfg.success') : t('sub.apiCfg.failed')}
                                    {testResults[route.id].response_time && ` (${testResults[route.id].response_time.toFixed(0)}ms)`}
                                  </div>
                                  {testResults[route.id].error && (
                                    <div className="text-red-700">{testResults[route.id].error}</div>
                                  )}
                                </div>
                              )}

                              <div className="flex gap-2">
                                <Button onClick={() => handleEditRoute(route)} size="sm" variant="outline">
                                  {t('sub.apiCfg.editBtn')}
                                </Button>
                                <Button 
                                  onClick={() => handleTestRoute(route)} 
                                  size="sm" 
                                  variant="outline"
                                  disabled={testingRoute === route.id}
                                >
                                  {testingRoute === route.id ? t('sub.apiCfg.testing') : t('sub.apiCfg.testBtn')}
                                </Button>
                                <Button 
                                  onClick={() => handleToggleRoute(route.id, route.is_active)} 
                                  size="sm" 
                                  variant="outline"
                                >
                                  {route.is_active === 1 ? t('sub.apiCfg.disableBtn') : t('sub.apiCfg.enableBtn')}
                                </Button>
                                <Button 
                                  onClick={() => handleDeleteRoute(route.id)} 
                                  size="sm" 
                                  variant="outline"
                                  className="text-red-600 hover:text-red-700"
                                >
                                  {t('sub.apiCfg.deleteBtn')}
                                </Button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                      
                      {routes[selectedEndpoint]?.length === 0 && (
                        <div className="text-center py-8 text-gray-500">
                          {t('sub.apiCfg.routesZero')}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardContent className="py-12">
                    <div className="text-center text-gray-500">
                      <div className="text-4xl mb-4">👈</div>
                      <div>{t('sub.apiCfg.selectPrompt')}</div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

