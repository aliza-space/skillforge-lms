'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/AuthProvider';

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const handleLogout = async () => {
    await signOut();
    setMenuOpen(false);
    router.push('/');
    router.refresh();
  };

  const navLinkClass = (href: string) => {
    const active = pathname === href || (href !== '/' && pathname.startsWith(href));
    return `rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
      active
        ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30'
        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
    }`;
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-lg font-bold tracking-tight text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500 text-sm font-extrabold text-slate-950">
              F2
            </span>
            <span>SkillForge LMS</span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            <Link href="/courses" className={navLinkClass('/courses')}>
              Catalog
            </Link>
            <Link href="/skill-gap" className={navLinkClass('/skill-gap')}>
              Skill-Gap Tool
            </Link>
            {user && (
              <Link href="/dashboard" className={navLinkClass('/dashboard')}>
                My Learning
              </Link>
            )}
            {(user?.role === 'INSTRUCTOR' || user?.role === 'ADMIN') && (
              <Link href="/instructor" className={navLinkClass('/instructor')}>
                Instructor Studio
              </Link>
            )}
            {user?.role === 'ADMIN' && (
              <Link href="/admin" className={navLinkClass('/admin')}>
                Admin Analytics
              </Link>
            )}
          </nav>
        </div>

        <div className="hidden items-center gap-3 md:flex">
          {loading ? (
            <div
              className="h-9 w-36 animate-pulse rounded-lg bg-slate-800"
              aria-label="Checking session"
            />
          ) : user ? (
            <>
              <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-sm">
                <span className="font-medium text-slate-100">{user.name}</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-sky-300">
                  {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-sky-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                Get started
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          className="inline-flex items-center justify-center rounded-lg border border-slate-700 p-2 text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 md:hidden"
          aria-expanded={menuOpen}
          aria-controls="mobile-nav-menu"
          aria-label="Toggle navigation menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <span className="text-sm font-semibold">{menuOpen ? 'Close' : 'Menu'}</span>
        </button>
      </div>

      {menuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label="Mobile navigation"
          className="border-t border-slate-800 bg-slate-950 px-4 py-3 md:hidden"
        >
          <div className="flex flex-col gap-1">
            <Link
              href="/courses"
              className={navLinkClass('/courses')}
              onClick={() => setMenuOpen(false)}
            >
              Catalog
            </Link>
            <Link
              href="/skill-gap"
              className={navLinkClass('/skill-gap')}
              onClick={() => setMenuOpen(false)}
            >
              Skill-Gap Tool
            </Link>
            {user && (
              <Link
                href="/dashboard"
                className={navLinkClass('/dashboard')}
                onClick={() => setMenuOpen(false)}
              >
                My Learning
              </Link>
            )}
            {(user?.role === 'INSTRUCTOR' || user?.role === 'ADMIN') && (
              <Link
                href="/instructor"
                className={navLinkClass('/instructor')}
                onClick={() => setMenuOpen(false)}
              >
                Instructor Studio
              </Link>
            )}
            {user?.role === 'ADMIN' && (
              <Link
                href="/admin"
                className={navLinkClass('/admin')}
                onClick={() => setMenuOpen(false)}
              >
                Admin Analytics
              </Link>
            )}

            <div className="mt-3 border-t border-slate-800 pt-3">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm">
                    <div className="font-medium text-white">{user.name}</div>
                    <div className="text-xs text-sky-300">{user.role}</div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Link
                    href="/login"
                    className="flex-1 rounded-lg border border-slate-700 px-3 py-2 text-center text-sm font-medium text-slate-200"
                    onClick={() => setMenuOpen(false)}
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    className="flex-1 rounded-lg bg-sky-500 px-3 py-2 text-center text-sm font-semibold text-slate-950"
                    onClick={() => setMenuOpen(false)}
                  >
                    Get started
                  </Link>
                </div>
              )}
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
