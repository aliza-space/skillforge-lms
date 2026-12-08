'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { StatusAlert } from '@/components/StatusAlert';
import { ApiClientError, register } from '@/lib/api-client';
import type { UserRole } from '@/types/lms';

export default function RegisterPage() {
  const router = useRouter();
  const { setSessionUser, refreshSession } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Exclude<UserRole, 'ADMIN'>>('STUDENT');
  const [instructorInviteCode, setInstructorInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await register({
        name: name.trim(),
        email: email.trim(),
        password,
        role,
        instructorInviteCode:
          role === 'INSTRUCTOR' && instructorInviteCode.trim()
            ? instructorInviteCode.trim()
            : undefined,
      });
      setSessionUser(res.user);
      await refreshSession();
      router.push(role === 'INSTRUCTOR' ? '/instructor' : '/dashboard');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to complete registration. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-7 shadow-xl">
        <h1 className="text-2xl font-bold text-white">Create your account</h1>
        <p className="mt-1.5 text-sm text-slate-400">
          Start learning or publish structured courses as an instructor.
        </p>

        {error ? (
          <div className="mt-5">
            <StatusAlert message={error} />
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="register-name" className="block text-sm font-medium text-slate-200">
              Full name
            </label>
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              placeholder="Amina Rao"
            />
          </div>

          <div>
            <label htmlFor="register-email" className="block text-sm font-medium text-slate-200">
              Email address
            </label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              placeholder="amina@example.com"
            />
          </div>

          <div>
            <label htmlFor="register-password" className="block text-sm font-medium text-slate-200">
              Password (minimum 8 characters)
            </label>
            <input
              id="register-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              placeholder="Strong password with letters and numbers"
            />
          </div>

          <div>
            <label htmlFor="register-role" className="block text-sm font-medium text-slate-200">
              Account type
            </label>
            <select
              id="register-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Exclude<UserRole, 'ADMIN'>)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-400 focus:outline-none"
            >
              <option value="STUDENT">Student / Learner</option>
              <option value="INSTRUCTOR">Instructor</option>
            </select>
          </div>

          {role === 'INSTRUCTOR' ? (
            <div>
              <label
                htmlFor="register-invite"
                className="block text-sm font-medium text-slate-200"
              >
                Instructor invite code (if configured)
              </label>
              <input
                id="register-invite"
                type="text"
                value={instructorInviteCode}
                onChange={(e) => setInstructorInviteCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                placeholder="Optional platform invite code"
              />
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-400">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-sky-400 hover:text-sky-300">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
