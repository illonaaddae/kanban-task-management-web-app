import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { Loader } from '../components/ui/Loader';
import { api } from '../services/api';
import { useStore } from '../store/store';
import toast from 'react-hot-toast';
import styles from './AcceptInvite.module.css';
import { PATHS } from '../routes';

type Status = 'verifying' | 'verified' | 'failed';

/**
 * Where the verification email lands. Readable while signed out: following the
 * link is the proof of ownership, a session is not needed for it.
 */
export function VerifyEmail() {
  const { token } = useParams<{ token: string }>();
  const isAuthenticated = useStore((state) => state.isAuthenticated);
  const [status, setStatus] = useState<Status>('verifying');
  const [resending, setResending] = useState(false);
  // Tokens are single use, so StrictMode's double effect must not post twice.
  const posted = useRef(false);

  useEffect(() => {
    if (posted.current) return;
    posted.current = true;
    if (!token) {
      setStatus('failed');
      return;
    }
    api
      .post('/auth/verify-email', { token })
      .then(() => {
        setStatus('verified');
        const user = useStore.getState().user;
        if (user) useStore.getState().setUser({ ...user, emailVerified: true });
      })
      .catch(() => setStatus('failed'));
  }, [token]);

  const resend = async () => {
    setResending(true);
    try {
      await api.post('/auth/verify-email/resend');
      toast.success('A new verification link is on its way');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : 'Could not send a new link');
    } finally {
      setResending(false);
    }
  };

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        {status === 'verifying' && <Loader />}

        {status === 'verified' && (
          <>
            <h1 className={styles.title}>Your email address is verified</h1>
            <p className={styles.body}>
              Invitations sent to this address will now show up on your Teams page.
            </p>
            <Link to={isAuthenticated ? PATHS.dashboard : PATHS.login} className={styles.link}>
              {isAuthenticated ? 'Go to your boards' : 'Sign in'}
            </Link>
          </>
        )}

        {status === 'failed' && (
          <>
            <h1 className={styles.title}>This verification link is no longer valid</h1>
            <p className={styles.body}>
              It may have expired or already been used.
              {isAuthenticated
                ? ' Send yourself a new one below.'
                : ' Sign in to request a new one.'}
            </p>
            <div className={styles.actions}>
              {isAuthenticated ? (
                <Button size="large" onClick={() => void resend()} disabled={resending}>
                  Send a new link
                </Button>
              ) : (
                <Link to={PATHS.login} className={styles.link}>
                  Sign in
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default VerifyEmail;
