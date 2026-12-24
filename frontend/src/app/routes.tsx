import { ModeratorsPage } from '../features/moderators/ModeratorsPage';
import { DraftEditorPage } from '../features/manage/DraftEditorPage';
import { ManageEventsPage } from '../features/manage/ManageEventsPage';
import { RecoveryPage, ProfilePage } from '../features/auth/Account';
import { lazy, Suspense } from 'react';
import {
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useOutletContext,
  useParams,
} from 'react-router';
import { AuthPage } from '../features/auth/AuthPage';
import { CatalogPage } from '../features/catalog/CatalogPage';
import { EventPage } from '../features/catalog/EventPage';
import { CategoriesPage } from '../features/categories/CategoriesPage';
import { LeaderboardPage } from '../features/leaderboard/LeaderboardPage';
import { LoadingState } from '../shared/ui';
import { AppLayout, type AppOutletContext } from './AppLayout';

const UiDemo = import.meta.env.DEV
  ? lazy(() => import('../features/ui-demo/UiDemo'))
  : null;

function ManageEventsGuard() {
  const { status, isStaff, profile } = useOutletContext<AppOutletContext>();
  if (status === 'checking' || (status === 'signed-in' && !profile))
    return <LoadingState />;
  if (status === 'guest') return <Navigate to="/login" replace />;
  if (!isStaff || !profile) return <Navigate to="/events" replace />;
  return (
    <Outlet
      key={profile.id}
      context={profile.role === 'admin' ? null : profile.categoryIds}
    />
  );
}

function DraftEditorRoute() {
  const { eventId = '' } = useParams();
  return <DraftEditorPage key={eventId} eventId={eventId} />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="events" element={<CatalogPage />} />
        <Route path="events/:eventId" element={<EventPage />} />
        <Route path="admin/moderators" element={<ModeratorsPage />} />
        <Route path="admin/categories" element={<CategoriesPage />} />
        <Route element={<ManageEventsGuard />}>
          <Route path="admin/events" element={<ManageEventsPage />} />
          <Route path="admin/events/:eventId" element={<DraftEditorRoute />} />
        </Route>
        <Route path="leaderboard" element={<LeaderboardPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="forgot-password" element={<RecoveryPage key="forgot" />} />
        <Route
          path="reset-password"
          element={<RecoveryPage key="reset" reset />}
        />
        <Route path="login" element={<AuthPage key="login" mode="login" />} />
        <Route
          path="register"
          element={<AuthPage key="register" mode="register" />}
        />
        {UiDemo && (
          <Route
            path="dev/ui"
            element={
              <Suspense fallback={<LoadingState />}>
                <UiDemo />
              </Suspense>
            }
          />
        )}
        <Route
          path="*"
          element={
            <>
              <h1>Страница не найдена</h1>
              <Link to="/events">К событиям</Link>
            </>
          }
        />
      </Route>
    </Routes>
  );
}
