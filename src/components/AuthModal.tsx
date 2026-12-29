import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { AuthUser, UserRole } from '../types';
import { apiFetch, setAuthToken } from '../utils/api';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
  initialMode?: 'login' | 'register';
  defaultRole?: UserRole;
  contextMessage?: string;
}

const AUTH_BACKDROP = '/src/assets/images/console_parallax_backdrop_1798549206960.jpg';

export function AuthModal({
  isOpen,
  onClose,
  onAuthenticated,
  initialMode = 'register',
  defaultRole = 'attendee',
  contextMessage,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>(defaultRole);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = mode === 'register' ? { name, email, password, role } : { email, password };
      const res = await apiFetch<{ user: AuthUser; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="auth-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-dialog-title"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md overflow-hidden rounded-[2rem] bg-[#111111] shadow-[0_32px_90px_rgba(0,0,0,0.5)]"
          >
            <img
              src={AUTH_BACKDROP}
              alt=""
              referrerPolicy="no-referrer"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/75 to-black/55"
            />

            <div className="relative z-10 p-6 sm:p-7 text-white">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="font-script text-2xl font-bold text-white leading-none">
                    Passlingo
                  </span>
                  <h2 id="auth-dialog-title" className="mt-2 font-display text-xl font-bold tracking-tight text-white">
                    {mode === 'register' ? 'Create account' : 'Sign in to your pass'}
                  </h2>
                  {contextMessage && (
                    <p className="mt-1 text-xs text-white/75">{contextMessage}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close sign in dialog"
                  className="rounded-full border border-white/20 bg-white/10 p-2 text-white backdrop-blur-md hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5 flex rounded-full border border-white/15 bg-white/10 p-1 backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 rounded-full py-2 text-xs font-semibold transition-colors ${
                    mode === 'register' ? 'bg-white text-[#111111]' : 'text-white/80 hover:text-white'
                  }`}
                >
                  Create account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 rounded-full py-2 text-xs font-semibold transition-colors ${
                    mode === 'login' ? 'bg-white text-[#111111]' : 'text-white/80 hover:text-white'
                  }`}
                >
                  Sign in
                </button>
              </div>

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {mode === 'register' && (
                  <>
                    <div>
                      <label htmlFor="auth-name" className="block text-[11px] font-semibold text-white/80">
                        Full name
                      </label>
                      <input
                        id="auth-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Ada Okafor"
                        className="glass-input-dark mt-1.5 w-full rounded-2xl px-4 py-2.5 text-sm text-white placeholder-white/45 focus:border-[#D93829] focus:outline-none"
                      />
                    </div>

                    <div>
                      <span className="block text-[11px] font-semibold text-white/80">Account role</span>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        {(['attendee', 'organizer', 'staff'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setRole(r)}
                            className={`rounded-full border px-2 py-2 text-xs font-semibold capitalize backdrop-blur-md transition-all ${
                              role === r
                                ? 'border-[#D93829] bg-[#D93829] text-white'
                                : 'border-white/20 bg-white/10 text-white/85 hover:bg-white/18'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[11px] text-white/65">
                        {role === 'attendee' && 'Book passes, cancel for refunds, and join waitlists.'}
                        {role === 'organizer' && 'Publish events, manage tiers, and view your bookings.'}
                        {role === 'staff' && 'Verify signed QR passes at assigned event doors.'}
                      </p>
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-[11px] font-semibold text-white/80">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="glass-input-dark mt-1.5 w-full rounded-2xl px-4 py-2.5 text-sm text-white placeholder-white/45 focus:border-[#D93829] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-[11px] font-semibold text-white/80">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="glass-input-dark mt-1.5 w-full rounded-2xl px-4 py-2.5 text-sm text-white placeholder-white/45 focus:border-[#D93829] focus:outline-none"
                  />
                </div>

                {error && (
                  <p role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/25 px-3.5 py-2.5 text-xs text-red-100 backdrop-blur-md">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-full bg-[#D93829] px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_rgba(217,56,41,0.42)] hover:bg-[#BE2F22] disabled:opacity-60 transition-colors"
                >
                  {submitting
                    ? 'Processing...'
                    : mode === 'register'
                      ? 'Create account & continue'
                      : 'Sign in'}
                </button>
              </form>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
