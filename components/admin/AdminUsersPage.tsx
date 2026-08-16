"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Ban, Check, Loader2, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { BACKEND_API_URL } from "@/lib/constant";
import { ricFetch } from "@/lib/ric-fetch";
import { Button } from "@/components/ui/button";

type AdminUser = {
  id: string;
  name: string;
  email: string;
  isApproved: boolean | null;
  isBanned: boolean | null;
  createdAt: string;
};

type UserFilter = "pending" | "approved" | "all";

export default function AdminUsersPage() {
  const router = useRouter();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [filter, setFilter] = useState<UserFilter>("pending");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (sessionPending) return;
    if (!session) {
      router.replace("/login");
      return;
    }

    let cancelled = false;
    void fetch(`${BACKEND_API_URL}/api/auth/self-hosted-admin/me`, {
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Нужны права администратора");
        return (await response.json()) as { admin?: boolean };
      })
      .then((result) => {
        if (!cancelled) setIsAdmin(result.admin === true);
      })
      .catch(() => {
        if (!cancelled) setIsAdmin(false);
      });

    return () => {
      cancelled = true;
    };
  }, [router, session, sessionPending]);

  useEffect(() => {
    if (isAdmin !== true) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void ricFetch(`/api/auth/self-hosted-admin/list-users?filter=${filter}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Не удалось загрузить пользователей");
        return (await response.json()) as { users?: AdminUser[] };
      })
      .then((result) => {
        if (!cancelled) setUsers(result.users ?? []);
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : "Не удалось загрузить пользователей");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [filter, isAdmin, reloadKey]);

  const updateUser = async (user: AdminUser, changes: { isApproved?: boolean; isBanned?: boolean }) => {
    setBusyId(user.id);
    setError(null);
    try {
      const response = await ricFetch("/api/auth/self-hosted-admin/update-user", {
        method: "POST",
        body: JSON.stringify({ userId: user.id, ...changes }),
      });
      if (!response.ok) throw new Error("Не удалось обновить пользователя");
      setUsers((current) =>
        current
          .map((item) => (item.id === user.id ? { ...item, ...changes } : item))
          .filter((item) => {
            if (filter === "pending") return !item.isApproved;
            if (filter === "approved") return Boolean(item.isApproved);
            return true;
          }),
      );
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Не удалось обновить пользователя");
    } finally {
      setBusyId(null);
    }
  };

  if (sessionPending || isAdmin === null) {
    return <AdminLoading />;
  }
  if (!session || !isAdmin) {
    return <AdminMessage title="Доступ запрещён" body="Раздел доступен только администраторам." />;
  }

  return (
    <main className="min-h-screen bg-surface-base px-4 py-8 text-text-primary sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-accent-text">
              <ShieldCheck className="h-4 w-4" /> Администрирование
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">Доступ пользователей</h1>
            <p className="mt-1 text-sm text-text-secondary">Подтвердите аккаунты перед использованием.</p>
          </div>
          <Button variant="secondary" onClick={() => router.push("/")} className="gap-2">
            <ArrowLeft className="h-4 w-4" /> В приложение
          </Button>
        </header>

        <section className="surface-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Users className="h-4 w-4 text-accent-text" />
              {filter === "pending" ? "Ожидают" : "Пользователей"}: {users.length}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex rounded-md border border-border-subtle p-0.5">
                {(["pending", "approved", "all"] as UserFilter[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setFilter(option)}
                    className={`rounded px-3 py-1.5 text-xs capitalize transition-colors ${filter === option ? "bg-accent text-accent-foreground" : "text-text-secondary hover:bg-surface-overlay"}`}
                  >
                    {{ pending: "Ожидают", approved: "Одобрены", all: "Все" }[option]}
                  </button>
                ))}
              </div>
              <Button size="icon" variant="ghost" onClick={() => setReloadKey((value) => value + 1)} title="Обновить" aria-label="Обновить пользователей">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {error && <div className="border-b border-destructive/30 bg-destructive-muted px-4 py-3 text-sm text-destructive">{error}</div>}
          {loading ? (
            <AdminLoading />
          ) : users.length === 0 ? (
            <div className="p-12 text-center text-sm text-text-secondary">Здесь нет пользователей.</div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {users.map((user) => (
                <div key={user.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{user.name}</p>
                    <p className="truncate text-sm text-text-secondary">{user.email}</p>
                    <p className="mt-1 text-xs text-text-tertiary">Создан {new Date(user.createdAt).toLocaleDateString("ru-RU")}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {user.isBanned ? (
                      <span className="rounded-full bg-destructive-muted px-2.5 py-1 text-xs text-destructive">Заблокирован</span>
                    ) : user.isApproved ? (
                      <span className="rounded-full bg-accent-muted px-2.5 py-1 text-xs text-accent-text">Одобрен</span>
                    ) : (
                      <span className="rounded-full bg-warning/15 px-2.5 py-1 text-xs text-warning">Ожидает</span>
                    )}
                    <Button
                      size="sm"
                      variant={user.isApproved ? "outline" : "primary"}
                      disabled={busyId === user.id || Boolean(user.isBanned)}
                      onClick={() => void updateUser(user, { isApproved: !user.isApproved })}
                      className="gap-1.5"
                    >
                      {busyId === user.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {user.isApproved ? "Отозвать" : "Одобрить"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === user.id || Boolean(user.isBanned)}
                      onClick={() => void updateUser(user, { isBanned: true })}
                      title="Заблокировать"
                      aria-label={`Заблокировать ${user.email}`}
                    >
                      <Ban className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function AdminLoading() {
  return <div className="flex min-h-screen items-center justify-center bg-surface-base text-text-secondary"><Loader2 className="h-5 w-5 animate-spin" /></div>;
}

function AdminMessage({ title, body }: { title: string; body: string }) {
  return <div className="flex min-h-screen items-center justify-center bg-surface-base px-4 text-center text-text-primary"><div><h1 className="text-xl font-semibold">{title}</h1><p className="mt-2 text-sm text-text-secondary">{body}</p></div></div>;
}
