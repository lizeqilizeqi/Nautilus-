import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "@/lib/api";

interface User {
  id: string;
  username: string;
  role: string;
  is_active: number;
  created_at: string;
}

interface CreateUserForm {
  username: string;
  password: string;
  role: "trader" | "admin";
}

export default function UsersPage() {
  const { t } = useTranslation();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<CreateUserForm>({ username: "", password: "", role: "trader" });
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [changePwUserId, setChangePwUserId] = useState<string | null>(null);
  const [newPw, setNewPw] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get<{ users: User[] }>("/api/users");
      setUsers(data.users.filter((u) => u.is_active));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("sub.users.errLoad"));
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.username.trim() || form.username.length < 3) {
      setFormError(t("sub.users.errUserLen"));
      return;
    }
    if (form.password.length < 8) {
      setFormError(t("sub.users.errPwLen"));
      return;
    }
    setCreating(true);
    try {
      await api.post("/api/users", form);
      setSuccessMsg(t("sub.users.createdOk", { name: form.username }));
      setForm({ username: "", password: "", role: "trader" });
      setTimeout(() => setSuccessMsg(null), 3000);
      await fetchUsers();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : t("sub.users.errCreate"));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (userId: string, username: string) => {
    if (!window.confirm(t("sub.nav.confirmDeactivateUser", { name: username }))) return;
    try {
      await api.delete(`/api/users/${userId}`);
      setSuccessMsg(t("sub.users.deactivatedOk", { name: username }));
      setTimeout(() => setSuccessMsg(null), 3000);
      await fetchUsers();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("sub.users.errDeactivate"));
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (newPw.length < 8) {
      setPwError(t("sub.users.errPwLen"));
      return;
    }
    try {
      await api.post(`/api/users/${changePwUserId}/password`, { password: newPw });
      setSuccessMsg(t("sub.users.pwOk"));
      setTimeout(() => setSuccessMsg(null), 3000);
      setChangePwUserId(null);
      setNewPw("");
    } catch (err: unknown) {
      setPwError(err instanceof Error ? err.message : t("sub.users.errPw"));
    }
  };

  const roleColor = (role: string) =>
    role === "admin" ? "bg-purple-100 text-purple-700" : "bg-blue-100 text-blue-700";

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-indigo-50 p-8">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 mb-1">{t("sub.users.title")}</h1>
            <p className="text-gray-500">{t("sub.users.subtitle")}</p>
          </div>
          <button
            onClick={() => window.history.back()}
            className="px-5 py-2.5 bg-white border-2 border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-semibold"
          >
            {t("sub.nav.back")}
          </button>
        </div>

        {/* Feedback */}
        {successMsg && (
          <div className="mb-4 p-4 bg-green-50 border border-green-200 rounded-xl text-green-800 font-medium">
            ✓ {successMsg}
          </div>
        )}
        {error && (
          <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Create User Form */}
          <div className="lg:col-span-1">
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
              <h2 className="font-bold text-gray-900 mb-4">{t("sub.users.createTitle")}</h2>
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("sub.users.username")}</label>
                  <input
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder={t("sub.users.usernamePh")}
                    autoComplete="off"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("sub.users.password")}</label>
                  <input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder={t("sub.users.passwordPh")}
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("sub.users.role")}</label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value as "trader" | "admin" })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="trader">{t("sub.users.roleTrader")}</option>
                    <option value="admin">{t("sub.users.roleAdmin")}</option>
                  </select>
                </div>
                {formError && (
                  <p className="text-sm text-red-600">{formError}</p>
                )}
                <button
                  type="submit"
                  disabled={creating}
                  className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-sm disabled:opacity-50 transition-colors"
                >
                  {creating ? t("sub.users.creating") : t("sub.users.createBtn")}
                </button>
              </form>
            </div>
          </div>

          {/* User List */}
          <div className="lg:col-span-2">
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
                <h2 className="font-bold text-gray-900">
                  {t("sub.users.activeUsers")} <span className="text-gray-400 font-normal">({users.length})</span>
                </h2>
                <button
                  onClick={fetchUsers}
                  className="text-sm text-indigo-600 hover:underline"
                >
                  {t("sub.users.refresh")}
                </button>
              </div>

              {loading ? (
                <div className="p-8 text-center text-gray-400">{t("sub.users.loading")}</div>
              ) : users.length === 0 ? (
                <div className="p-8 text-center text-gray-400">{t("sub.users.none")}</div>
              ) : (
                <div className="divide-y divide-gray-50">
                  {users.map((user) => (
                    <div key={user.id} className="px-5 py-4 flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-900">{user.username}</span>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${roleColor(user.role)}`}>
                            {user.role}
                          </span>
                        </div>
                        <div className="text-xs text-gray-400 mt-0.5">
                          {t("sub.users.createdOn", { date: new Date(user.created_at).toLocaleDateString() })}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            setChangePwUserId(user.id);
                            setNewPw("");
                            setPwError(null);
                          }}
                          className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600 transition-colors"
                        >
                          {t("sub.users.changePw")}
                        </button>
                        {user.username !== "admin" && (
                          <button
                            onClick={() => handleDelete(user.id, user.username)}
                            className="px-3 py-1.5 text-xs border border-red-200 rounded-lg hover:bg-red-50 text-red-600 transition-colors"
                          >
                            {t("sub.users.deactivate")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Change Password Modal */}
        {changePwUserId && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl shadow-xl p-6 w-80">
              <h3 className="font-bold text-gray-900 mb-4">{t("sub.users.changePwTitle")}</h3>
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("sub.users.newPw")}</label>
                  <input
                    type="password"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder={t("sub.users.passwordPh")}
                    autoFocus
                    autoComplete="new-password"
                  />
                </div>
                {pwError && <p className="text-sm text-red-600">{pwError}</p>}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-sm transition-colors"
                  >
                    {t("sub.users.update")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setChangePwUserId(null)}
                    className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 font-semibold text-sm transition-colors"
                  >
                    {t("sub.nav.cancel")}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
