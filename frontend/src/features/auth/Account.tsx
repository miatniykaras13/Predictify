import { ModeratorProfile } from '../moderators/ModeratorsPage';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Button, TextField, LoadingState } from '../../shared/ui';
import { ApiError, apiRequest } from '../../shared/api/apiRequest';
import { session } from './session';
import { Cabinet } from '../cabinet/Cabinet';
import { useSessionStatus } from './useSessionStatus';

function message(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 429) return 'Слишком много запросов. Попробуйте позже.';
    if (e.kind === 'network') return e.message;
    if (e.details && typeof e.details === 'object' && 'message' in e.details)
      return String(e.details.message);
  }
  return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
}
function Form({
  children,
  label,
  save,
}: {
  children: ReactNode;
  label: string;
  save: (data: FormData) => Promise<string>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  return (
    <form
      className="auth-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        if (
          data.has('repeat') &&
          data.get('repeat') !== data.get('newPassword')
        ) {
          setNotice('');
          setError('Пароли не совпадают.');
          return;
        }
        setPending(true);
        setError('');
        setNotice('');
        try {
          const result = await save(data);
          if (data.has('currentPassword') || data.has('file')) form.reset();
          setNotice(result);
        } catch (err) {
          setError(message(err));
        } finally {
          setPending(false);
        }
      }}
    >
      {children}
      {error && (
        <span className="field__error" role="alert">
          {error}
        </span>
      )}
      {notice && <span role="status">{notice}</span>}
      <Button type="submit" disabled={pending}>
        {pending ? 'Отправляем…' : label}
      </Button>
    </form>
  );
}
function Password() {
  return (
    <>
      <TextField
        label="Новый пароль"
        type="password"
        autoComplete="new-password"
        name="newPassword"
        required
      />
      <small>От 8 до 128 символов, минимум одна буква и одна цифра.</small>
      <TextField
        label="Повторите пароль"
        type="password"
        autoComplete="new-password"
        name="repeat"
        required
      />
    </>
  );
}
const recovery = '/users/password/recovery';
const storageKey = 'predictify.recoveryEmail';
export function RecoveryPage({ reset = false }: { reset?: boolean }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState(
    () => sessionStorage.getItem(storageKey) || '',
  );
  const [remaining, setRemaining] = useState(0);
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    const tick = () =>
      setRemaining(
        Math.max(
          0,
          Math.ceil(
            (Number(sessionStorage.getItem(storageKey + '.until')) -
              Date.now()) /
              1000,
          ),
        ),
      );
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  async function send() {
    await apiRequest(recovery, { method: 'POST', json: { email } });
    sessionStorage.setItem(storageKey, email);
    sessionStorage.setItem(storageKey + '.until', String(Date.now() + 60000));
    setRemaining(60);
  }
  return (
    <section className="auth-panel">
      <h1>{reset ? 'Новый пароль' : 'Восстановление пароля'}</h1>
      {reset && (
        <p>
          Если адрес зарегистрирован, код придёт на почту. Введите его в течение
          10 минут.
        </p>
      )}
      <Form
        label={reset ? 'Сохранить пароль' : 'Получить код'}
        save={async (data) => {
          if (!reset) {
            await send();
            navigate('/reset-password');
            return '';
          }
          await apiRequest(recovery, {
            method: 'PUT',
            json: {
              email,
              code: data.get('code'),
              newPassword: data.get('newPassword'),
            },
          });
          sessionStorage.removeItem(storageKey);
          sessionStorage.removeItem(storageKey + '.until');
          navigate('/login', { replace: true, state: { reset: true } });
          return '';
        }}
      >
        <TextField
          label="Электронная почта"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {reset && (
          <>
            <TextField
              label="Код из письма"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
            <Password />
          </>
        )}
      </Form>
      {reset && (
        <Button
          variant="secondary"
          disabled={sending || remaining > 0 || !email}
          onClick={async () => {
            setSending(true);
            try {
              await send();
              setNotice('Новый код запрошен.');
            } catch (e) {
              setNotice(message(e));
            } finally {
              setSending(false);
            }
          }}
        >
          {remaining
            ? 'Повторная отправка через ' + remaining + ' с'
            : 'Отправить код повторно'}
        </Button>
      )}
      {notice && <span role="status">{notice}</span>}
      <Link to="/login">Вернуться ко входу</Link>
    </section>
  );
}

type Profile = {
  role: string;
  categoryIds: number[];
  displayName: string;
  email: string;
  avatarUrl: string | null;
};
export function ProfilePage() {
  const status = useSessionStatus();
  if (status === 'checking' || status === 'signing-out')
    return <LoadingState />;
  if (status !== 'signed-in') return <Navigate to="/login" replace />;
  const path = '/users/' + session.getUserId();
  return (
    <>
      <Cabinet key={'cabinet' + path} path={path} />
      <Settings key={path} path={path} />
    </>
  );
}
function Settings({ path }: { path: string }) {
  const [user, setUser] = useState<Profile>();
  const [error, setError] = useState('');
  const [broken, setBroken] = useState(false);
  const [retried, setRetried] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    session
      .request<Profile>(path)
      .then((value) => {
        if (active) setUser(value);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path]);
  if (!user) return error ? <p role="alert">{error}</p> : <LoadingState />;
  const url = user.avatarUrl;
  function avatar(avatarUrl: string | null) {
    setUser((old) => old && { ...old, avatarUrl });
    setBroken(false);
    setRetried(false);
  }
  return (
    <section className="auth-panel">
      <h1>Профиль</h1>
      <p>{user.email}</p>
      {user.role === 'moderator' && <ModeratorProfile ids={user.categoryIds} />}
      {url && !broken ? (
        <img
          key={url + retried}
          className="profile-avatar"
          alt="Аватар"
          src={url}
          onError={async () => {
            let next: string | null = null;
            if (!retried) {
              try {
                next = (await session.request<Profile>(path)).avatarUrl;
              } catch {
                next = null;
              }
            }
            if (next) {
              setRetried(true);
              setUser((old) =>
                old?.avatarUrl === url ? { ...old, avatarUrl: next } : old,
              );
            } else setBroken(true);
          }}
        />
      ) : (
        <svg
          className="profile-avatar"
          viewBox="0 0 64 64"
          aria-label="Нет аватарки"
          role="img"
          fill="currentColor"
        >
          <circle cx="32" cy="22" r="11" />
          <path d="M10 56a22 19 0 0 1 44 0" />
        </svg>
      )}
      <Form
        label="Сохранить аватарку"
        save={async (body) => {
          setError('');
          const value = await session.request<Profile>(path + '/avatar', {
            method: 'PUT',
            body,
          });
          avatar(value.avatarUrl);
          return 'Аватарка обновлена.';
        }}
      >
        <TextField
          type="file"
          name="file"
          label="JPEG, PNG или WebP до 5 МБ"
          accept="image/jpeg,image/png,image/webp"
          required
        />
        <small>Фото будет обрезано до квадрата по центру.</small>
      </Form>
      {url && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await session.request(path + '/avatar', { method: 'DELETE' });
              avatar(null);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Удалить аватарку
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      <Form
        label="Сохранить имя"
        save={async (data) => {
          const value = await session.request<Profile>(path, {
            method: 'PATCH',
            json: { displayName: data.get('displayName') },
          });
          setUser((old) => old && { ...old, displayName: value.displayName });
          return 'Имя сохранено.';
        }}
      >
        <TextField
          label="Публичное имя"
          name="displayName"
          defaultValue={user.displayName}
          required
        />
      </Form>
      <Form
        label="Изменить пароль"
        save={async (data) => {
          await session.request(path + '/password', {
            method: 'PATCH',
            json: {
              currentPassword: data.get('currentPassword'),
              newPassword: data.get('newPassword'),
            },
          });
          return 'Пароль изменён. Другие сеансы завершены.';
        }}
      >
        <h2>Смена пароля</h2>
        <TextField
          type="password"
          name="currentPassword"
          label="Текущий пароль"
          autoComplete="current-password"
          required
        />
        <Password />
      </Form>
    </section>
  );
}
