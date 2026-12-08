'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AccessibleBarChart } from '@/components/AccessibleBarChart';
import { useAuth } from '@/components/AuthProvider';
import { StatusAlert } from '@/components/StatusAlert';
import { ApiClientError, getCourseAnalytics } from '@/lib/api-client';
import type { CourseAnalyticsResponse } from '@/types/lms';

export interface CourseAnalyticsErrorState {
  status: number | null;
  message: string;
}

export async function fetchCourseAnalyticsState(
  courseId: string,
  params: { from?: string; to?: string } = {},
): Promise<{ data: CourseAnalyticsResponse | null; error: CourseAnalyticsErrorState | null }> {
  try {
    const res = await getCourseAnalytics(courseId, params);
    return { data: res, error: null };
  } catch (err) {
    if (err instanceof ApiClientError) {
      return { data: null, error: { status: err.status, message: err.message } };
    }
    return {
      data: null,
      error: {
        status: null,
        message: err instanceof Error ? err.message : 'Unable to fetch course analytics.',
      },
    };
  }
}

export function CourseAnalyticsView({
  data,
  loading,
  error,
  fromDate,
  toDate,
  onFromChange,
  onToChange,
  onFilterSubmit,
  onRetry,
}: {
  data: CourseAnalyticsResponse | null;
  loading: boolean;
  error: CourseAnalyticsErrorState | null;
  fromDate: string;
  toDate: string;
  onFromChange: (val: string) => void;
  onToChange: (val: string) => void;
  onFilterSubmit: (e: FormEvent) => void;
  onRetry: () => void;
}) {
  const isForbidden = error?.status === 403;
  const isExpired = error?.status === 401;

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/instructor" className="text-xs font-medium text-sky-400">
            ← Back to Instructor Studio
          </Link>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-white">
            {data ? `Analytics: ${data.course.title}` : 'Course Analytics'}
          </h1>
        </div>

        <form onSubmit={onFilterSubmit} className="flex flex-wrap items-end gap-2 text-xs">
          <div>
            <label htmlFor="course-analytics-from" className="block text-slate-400">
              From (UTC)
            </label>
            <input
              id="course-analytics-from"
              type="date"
              value={fromDate}
              onChange={(e) => onFromChange(e.target.value)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
            />
          </div>
          <div>
            <label htmlFor="course-analytics-to" className="block text-slate-400">
              To (UTC)
            </label>
            <input
              id="course-analytics-to"
              type="date"
              value={toDate}
              onChange={(e) => onToChange(e.target.value)}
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

      {error ? (
        <div className="space-y-3">
          <StatusAlert
            title={
              isForbidden
                ? 'Access Restricted (403)'
                : isExpired
                  ? 'Session Expired (401)'
                  : 'Analytics Error'
            }
            message={error.message}
            onRetry={isForbidden || isExpired ? undefined : onRetry}
          />
          {isExpired ? (
            <Link href="/login" className="inline-block text-sm font-semibold text-sky-400">
              Sign in again →
            </Link>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
            />
          ))}
        </div>
      ) : data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Course Views</p>
              <p className="mt-2 text-2xl font-bold text-white">{data.viewsCount}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Enrollments (Conversion)</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {data.enrollmentsCount} ({data.conversionRate}%)
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Lesson Completion Rate</p>
              <p className="mt-2 text-2xl font-bold text-emerald-300">
                {data.lessonCompletionRate}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Wishlist Saves · Rating</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {data.wishlistCount} · {data.averageRating.toFixed(1)}★
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <AccessibleBarChart
              title="Rating Distribution (1★ to 5★)"
              accentClassName="bg-amber-400"
              data={(['5', '4', '3', '2', '1'] as const).map((star) => ({
                label: `${star} Star${star === '1' ? '' : 's'}`,
                value: data.ratingDistribution[star] ?? 0,
              }))}
            />

            <AccessibleBarChart
              title="Engagement & Quiz Rates (%)"
              unit="%"
              maxValue={100}
              accentClassName="bg-emerald-500"
              data={[
                { label: 'View-to-Enroll Conversion', value: data.conversionRate },
                { label: 'Lesson Completion Rate', value: data.lessonCompletionRate },
                {
                  label: 'Quiz Pass Rate',
                  value: data.quizPassRate,
                  hint: `${data.quizPassedCount}/${data.quizAttemptsCount}`,
                },
                { label: 'Average Quiz Score', value: data.averageQuizScore },
              ]}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

function CourseAnalyticsContent({ courseId }: { courseId: string }) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState<CourseAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<CourseAnalyticsErrorState | null>(null);

  const retryAnalytics = useCallback(() => {
    setLoading(true);
    setError(null);
    void fetchCourseAnalyticsState(courseId, {
      from: fromDate || undefined,
      to: toDate || undefined,
    }).then((res) => {
      setData(res.data);
      setError(res.error);
      setLoading(false);
    });
  }, [courseId, fromDate, toDate]);

  useEffect(() => {
    let active = true;
    void fetchCourseAnalyticsState(courseId, {
      from: fromDate || undefined,
      to: toDate || undefined,
    }).then((res) => {
      if (!active) return;
      setData(res.data);
      setError(res.error);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [courseId, fromDate, toDate]);

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    retryAnalytics();
  };

  return (
    <CourseAnalyticsView
      data={data}
      loading={loading}
      error={error}
      fromDate={fromDate}
      toDate={toDate}
      onFromChange={setFromDate}
      onToChange={setToDate}
      onFilterSubmit={handleFilterSubmit}
      onRetry={retryAnalytics}
    />
  );
}

export default function CourseAnalyticsPage() {
  const params = useParams<{ id: string }>();
  const courseId = params?.id ?? '';
  const { user, loading: authLoading } = useAuth();

  if (authLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-slate-400">
        Checking session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <StatusAlert
          variant="info"
          message="Sign in as the course owner or Admin to inspect course analytics."
        />
        <Link href="/login" className="inline-block font-semibold text-sky-400">
          Go to Sign in →
        </Link>
      </div>
    );
  }

  return <CourseAnalyticsContent key={`${user.id}:${courseId}`} courseId={courseId} />;
}
