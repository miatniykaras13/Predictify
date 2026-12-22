import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { ApiError, apiRequest } from '../../shared/api/apiRequest';
import { Button, LoadingState, TextField } from '../../shared/ui';
import { session } from './session';
import { useSessionStatus } from './useSessionStatus';

function formError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429)
      return 'Слишком много запросов. Попробуйте позже. Повторная отправка доступна раз в минуту.';
    if (
      error.details &&
      typeof error.details === 'object' &&
      'message' in error.details &&
      typeof error.details.message === 'string'
    )
      return error.details.message;
    if (error.status === 401) return 'Проверьте почту и пароль.';
    if (error.status === 400) return 'Проверьте данные формы.';
    if (error.kind === 'network') return error.message;
  }
  return 'Не удалось отправить форму. Повторите попытку.';
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const location = useLocation();
  const registration = mode === 'register';
  const status = useSessionStatus();
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState('');
  async function resend() {
    setPending(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/users/email/verification', {
        method: 'POST',
        json: { email: address },
      });
      setNotice('Новый код отправлен.');
    } catch (error) {
      setError(formError(error));
    } finally {
      setPending(false);
    }
  }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  if (status === 'checking') return <LoadingState title="Проверяем сессию…" />;
  if (status === 'signed-in' || status === 'signing-out') {
    return <Navigate to="/events" replace />;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const data = new FormData(event.currentTarget);
    if (address) {
      setError('');
      setNotice('');
      setPending(true);
      try {
        await session.confirm(address, String(data.get('code')));
      } catch (error) {
        setError(formError(error));
      } finally {
        setPending(false);
      }
      return;
    }
    const email = String(data.get('email')).trim();
    const password = String(data.get('password'));
    const length = Array.from(password).length;
    if (
      (registration &&
        (length < 8 || !/\p{L}/u.test(password) || !/\d/.test(password))) ||
      length > 128
    ) {
      setPasswordError(
        registration
          ? 'Введите пароль от 8 до 128 символов с буквой и цифрой.'
          : 'Пароль должен содержать не более 128 символов.',
      );
      return;
    }

    setError('');
    setPasswordError('');
    setPending(true);
    try {
      if (registration) {
        const displayName = String(data.get('displayName')).trim();
        if (
          Array.from(displayName).length < 2 ||
          Array.from(displayName).length > 50
        ) {
          setError('Введите публичное имя длиной от 2 до 50 символов.');
          return;
        }
        await apiRequest('/users', {
          method: 'POST',
          json: { email, password, displayName },
        });
        setAddress(email);
      } else {
        await session.signIn(email, password);
      }
    } catch (error) {
      setError(formError(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="auth-panel" aria-labelledby="auth-title">
      <h1 id="auth-title">{registration ? 'Регистрация' : 'Вход'}</h1>
      <form
        key={address}
        className="auth-form"
        onSubmit={(event) => void submit(event)}
      >
        {address ? (
          <>
            <p>
              Письмо отправлено на {address}. Введите код в течение 10 минут.
            </p>
            <TextField
              label="Код из письма"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
            <Button type="submit" disabled={pending}>
              Подтвердить регистрацию
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => void resend()}
            >
              Отправить код повторно
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setAddress('');
                setError('');
                setNotice('');
              }}
            >
              Изменить данные
            </Button>
            {notice && <p role="status">{notice}</p>}
          </>
        ) : (
          <>
            {registration && (
              <TextField
                label="Публичное имя"
                name="displayName"
                autoComplete="nickname"
                maxLength={100}
                required
              />
            )}
            <TextField
              label="Электронная почта"
              type="email"
              name="email"
              autoComplete="username"
              maxLength={254}
              required
            />
            <TextField
              label="Пароль"
              type="password"
              name="password"
              autoComplete={registration ? 'new-password' : 'current-password'}
              error={passwordError}
              onChange={() => setPasswordError('')}
              maxLength={256}
              aria-describedby={registration ? 'password-length' : undefined}
              required
            />
            {registration && (
              <p id="password-length">
                От 8 до 128 символов, минимум одна буква и одна цифра.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="field__error">
            {error}
          </p>
        )}
        {!address && (
          <Button type="submit" disabled={pending}>
            {pending ? 'Отправляем…' : registration ? 'Получить код' : 'Войти'}
          </Button>
        )}
      </form>
      {registration ? (
        <Link to="/login">Уже есть аккаунт? Войти</Link>
      ) : (
        <>
          {location.state?.reset && (
            <p role="status">Пароль изменён. Войдите снова.</p>
          )}
          <Link to="/forgot-password">Забыли пароль?</Link>
          <Link to="/register">Создать аккаунт</Link>
        </>
      )}
    </section>
  );
}
