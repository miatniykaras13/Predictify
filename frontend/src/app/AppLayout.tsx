import { useEffect, useState } from 'react';
import { session } from '../features/auth/session';
import { useSessionStatus } from '../features/auth/useSessionStatus';
import { Link, NavLink, Outlet } from 'react-router';
import { AuthNavigation } from '../features/auth/AuthNavigation';

export function AppLayout() {
  const status = useSessionStatus();
  const userId = session.getUserId();
  const [profile, setProfile] = useState<{ id: number; role: string } | null>(
    null,
  );
  useEffect(() => {
    if (status !== 'signed-in' || !userId) {
      setProfile(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    session
      .request<{ id: number; role: string }>(`/users/${userId}`, { signal })
      .then((user) => {
        if (!signal.aborted) setProfile(user);
      })
      .catch(() => {
        if (!signal.aborted) setProfile({ id: userId, role: 'unknown' });
      });
    return () => controller.abort();
  }, [status, userId]);
  let isAdmin: boolean | null = null;
  if (status !== 'checking' && status !== 'signed-in') isAdmin = false;
  if (status === 'signed-in' && profile && profile.id === userId)
    isAdmin = profile.role === 'admin';
  const isStaff =
    status === 'signed-in' &&
    profile !== null &&
    profile.id === userId &&
    (profile.role === 'admin' || profile.role === 'moderator');
  return (
    <>
      <a className="skip-link" href="#main-content">
        Перейти к содержимому
      </a>
      <header className="app-header">
        <div className="container app-header__inner">
          <Link className="brand" to="/events">
            Predictify
          </Link>
          <nav className="main-nav" aria-label="Основная навигация">
            <NavLink to="/events">События</NavLink>
            <NavLink to="/leaderboard">Рейтинг</NavLink>
            <AuthNavigation isAdmin={isAdmin === true} isStaff={isStaff} />
          </nav>
        </div>
      </header>
      <main className="container app-main" id="main-content" tabIndex={-1}>
        <Outlet context={{ isAdmin }} />
      </main>
    </>
  );
}
