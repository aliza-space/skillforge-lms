'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AccessibleBarChart } from '@/components/AccessibleBarChart';
import { useAuth } from '@/components/AuthProvider';
import { StatusAlert } from '@/components/StatusAlert';
import {
  ApiClientError,
  getAdminOverviewAnalytics,
  getSearchOutboxStats,
  triggerSearchRecover,
  triggerSearchReindex,
} from '@/lib/api-client';
import type {
  AdminOverviewAnalyticsResponse,
  AuthUser,
  SearchOutboxStatsResponse,
} from '@/types/lms';

export function AdminForbiddenAlert({ role }: { role: AuthUser['role'] }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <StatusAlert
        title="Administrator access required (403)"
        message={`Your role (${role}) cannot access global platform analytics or search operations.`}
      />
    </div>
  );
}

function AdminDashboardContent() {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [overview, setOverview] = useState<AdminOverviewAnalyticsResponse | null>(null);
  const [outboxStats, setOutboxStats] = useState<SearchOutboxStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [opsBanner, setOpsBanner] = useState<{
    variant: 'success' | 'error';
    message: string;
  } | null>(null);
  const [opsBusy, setOpsBusy] = useState(false);

  const retryAdminData = useCallback(() => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    Promise.all([
      getAdminOverviewAnalytics({
        from: fromDate || undefined,
        to: toDate || undefined,
        page,
        limit: 10,
      }),
      getSearchOutboxStats(),
    ])
      .then(([overviewRes, outboxRes]) => {
        setOverview(overviewRes);
        setOutboxStats(outboxRes);
      })
      .catch((err) => {
        if (err instanceof ApiClientError && err.status === 403) {
          setForbidden(true);
        }
        setError(err instanceof Error ? err.message : 'Unable to load admin analytics.');
        setOverview(null);
      })
      .finally(() => setLoading(false));
  }, [fromDate, toDate, page]);

  useEffect(() => {
    let active = true;
    Promise.all([
      getAdminOverviewAnalytics({
        from: fromDate || undefined,
        to: toDate || undefined,
        page,
        limit: 10,
      }),
      getSearchOutboxStats(),
    ])
      .then(([overviewRes, outboxRes]) => {
        if (!active) return;
        setOverview(overviewRes);
        setOutboxStats(outboxRes);
        setError(null);
        setForbidden(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 403) {
          setForbidden(true);
        }
        setError(err instanceof Error ? err.message : 'Unable to load admin analytics.');
        setOverview(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fromDate, toDate, page]);

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    retryAdminData();
  };

  const handleReindex = async () => {
    setOpsBusy(true);
    setOpsBanner(null);
    try {
      const res = await triggerSearchReindex();
      setOpsBanner({
        variant: 'success',
        message: `Reindexed ${res.indexedCount} published courses (${res.deletedNonPublishedCount} removed) in ${res.durationMs}ms.`,
      });
      retryAdminData();
    } catch (err) {
      setOpsBanner({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Search reindex failed.',
      });
    } finally {
      setOpsBusy(false);
    }
  };

  const handleRecoverOutbox = async () => {
    setOpsBusy(true);
    setOpsBanner(null);
    try {
      const res = await triggerSearchRecover();
      setOpsBanner({
        variant: 'success',
        message: `Recovered ${res.recoveredCount} outbox events (${res.failedCount} failed).`,
      });
      retryAdminData();
    } catch (err) {
      setOpsBanner({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Outbox recovery failed.',
      });
    } finally {
      setOpsBusy(false);
    }
  };

  if (forbidden) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <StatusAlert
          title="Administrator access required (403)"
          message={error ?? 'Access denied for global platform analytics.'}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">
            Platform Overview & Search Operations
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Global enrollment KPIs, recommendation CTR, top-performing courses, and Meilisearch
            outbox controls.
          </p>
        </div>

        <form onSubmit={handleFilterSubmit} className="flex flex-wrap items-end gap-2 text-xs">
          <div>
            <label htmlFor="admin-from" className="block text-slate-400">
              From (UTC)
            </label>
            <input
              id="admin-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
            />
          </div>
          <div>
            <label htmlFor="admin-to" className="block text-slate-400">
              To (UTC)
            </label>
            <input
              id="admin-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-400"
          >
            Apply window
          </button>
        </form>
      </div>

      {error ? <StatusAlert message={error} onRetry={retryAdminData} /> : null}
      {opsBanner ? <StatusAlert variant={opsBanner.variant} message={opsBanner.message} /> : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
            />
          ))}
        </div>
      ) : overview ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Total Users</p>
              <p className="mt-2 text-2xl font-bold text-white">{overview.users.total}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Courses · Enrollments</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {overview.courses.total} · {overview.enrollments.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Global Completion / Quiz Pass</p>
              <p className="mt-2 text-2xl font-bold text-emerald-300">
                {overview.globalLessonCompletionRate}% / {overview.quizzes.globalPassRate}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Recommendation CTR</p>
              <p className="mt-2 text-2xl font-bold text-sky-300">
                {overview.recommendations.ctrPercent}% ({overview.recommendations.clicksCount}/
                {overview.recommendations.impressionsCount})
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <AccessibleBarChart
              title="Users by Role"
              data={[
                { label: 'Students', value: overview.users.byRole.STUDENT ?? 0 },
                { label: 'Instructors', value: overview.users.byRole.INSTRUCTOR ?? 0 },
                { label: 'Admins', value: overview.users.byRole.ADMIN ?? 0 },
              ]}
            />
            <AccessibleBarChart
              title="Courses by Status"
              accentClassName="bg-emerald-500"
              data={[
                { label: 'Published', value: overview.courses.byStatus.PUBLISHED ?? 0 },
                { label: 'Draft', value: overview.courses.byStatus.DRAFT ?? 0 },
                { label: 'Archived', value: overview.courses.byStatus.ARCHIVED ?? 0 },
              ]}
            />
            <AccessibleBarChart
              title="Enrollments by Status"
              accentClassName="bg-indigo-400"
              data={[
                { label: 'Active', value: overview.enrollments.byStatus.ACTIVE ?? 0 },
                { label: 'Completed', value: overview.enrollments.byStatus.COMPLETED ?? 0 },
                { label: 'Dropped', value: overview.enrollments.byStatus.DROPPED ?? 0 },
              ]}
            />
          </div>

          <section aria-labelledby="top-courses-heading" className="space-y-4">
            <h2 id="top-courses-heading" className="text-xl font-semibold text-white">
              Top Published Courses
            </h2>
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/70">
              <table className="min-w-full divide-y divide-slate-800 text-left text-sm">
                <thead className="bg-slate-950/70 text-xs uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Level</th>
                    <th className="px-4 py-3">Enrollments</th>
                    <th className="px-4 py-3">Views</th>
                    <th className="px-4 py-3">Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {overview.topCourses.data.map((course) => (
                    <tr key={course.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-medium text-white">
                        <Link href={`/courses/${course.id}`} className="hover:text-sky-300">
                          {course.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{course.category}</td>
                      <td className="px-4 py-3 text-slate-300">{course.level}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-200">
                        {course.enrollmentsCount}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-200">{course.viewsCount}</td>
                      <td className="px-4 py-3 tabular-nums text-amber-300">
                        {course.ratingsCount > 0 ? `${course.averageRating.toFixed(1)}★` : 'New'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {overview.topCourses.meta.totalPages > 1 ? (
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Page {overview.topCourses.meta.page} of {overview.topCourses.meta.totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!overview.topCourses.meta.hasPrevPage}
                    onClick={() => {
                      setLoading(true);
                      setPage((p) => Math.max(1, p - 1));
                    }}
                    className="rounded border border-slate-700 px-3 py-1 text-slate-200 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={!overview.topCourses.meta.hasNextPage}
                    onClick={() => {
                      setLoading(true);
                      setPage((p) => p + 1);
                    }}
                    className="rounded border border-slate-700 px-3 py-1 text-slate-200 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </>
      ) : null}

      {outboxStats ? (
        <section
          aria-labelledby="search-ops-heading"
          className="rounded-2xl border border-slate-800 bg-slate-900/75 p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 id="search-ops-heading" className="text-lg font-semibold text-white">
                Search Index & Outbox Operations
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Inspect PostgreSQL outbox synchronization and trigger full Meilisearch reindex or
                recovery.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={opsBusy}
                onClick={handleReindex}
                className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
              >
                Reindex All Courses
              </button>
              <button
                type="button"
                disabled={opsBusy}
                onClick={handleRecoverOutbox}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
              >
                Recover Pending Outbox
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
              <p className="font-semibold text-slate-200">Outbox Counts</p>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-slate-300">
                {Object.entries(outboxStats.outbox).map(([key, val]) => (
                  <div key={key} className="flex justify-between rounded bg-slate-900 px-2.5 py-1.5">
                    <dt>{key}</dt>
                    <dd className="font-semibold text-white">{val}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
              <p className="font-semibold text-slate-200">BullMQ Queue Counts</p>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-slate-300">
                {Object.entries(outboxStats.queue).map(([key, val]) => (
                  <div key={key} className="flex justify-between rounded bg-slate-900 px-2.5 py-1.5">
                    <dt>{key}</dt>
                    <dd className="font-semibold text-white">{val}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function AdminDashboardPage() {
  const { user, loading: authLoading } = useAuth();

  if (authLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 text-sm text-slate-400">
        Checking session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <StatusAlert
          variant="info"
          message="Sign in with an Admin account to view platform analytics."
        />
        <Link href="/login" className="inline-block font-semibold text-sky-400">
          Go to Sign in →
        </Link>
      </div>
    );
  }

  if (user.role !== 'ADMIN') {
    return <AdminForbiddenAlert role={user.role} />;
  }

  return <AdminDashboardContent key={user.id} />;
}
