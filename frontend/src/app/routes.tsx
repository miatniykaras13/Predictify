import { ModeratorsPage } from '../features/moderators/ModeratorsPage';
import { EventEditorPage } from '../features/manage/EventEditorPage';
import { ManageEventsPage } from '../features/manage/ManageEventsPage';
import { RecoveryPage, ProfilePage } from '../features/auth/Account';
import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router';
import { AuthPage } from '../features/auth/AuthPage';
import { CatalogPage } from '../features/catalog/CatalogPage';
import { EventPage } from '../features/catalog/EventPage';
import { CategoriesPage } from '../features/categories/CategoriesPage';
import { LeaderboardPage } from '../features/leaderboard/LeaderboardPage';
import { LoadingState } from '../shared/ui';
import { AppLayout } from './AppLayout';

const UiDemo = import.meta.env.DEV
  ? lazy(() => import('../features/ui-demo/UiDemo'))
  : null;

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="events" element={<CatalogPage />} />
        <Route path="events/:eventId" element={<EventPage />} />
        <Route path="admin/moderators" element={<ModeratorsPage />} />
        <Route path="admin/categories" element={<CategoriesPage />} />
        <Route path="admin/events" element={<ManageEventsPage />} />
        <Route path="admin/events/:eventId" element={<EventEditorPage />} />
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
