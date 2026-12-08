'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AccessibleBarChart } from '@/components/AccessibleBarChart';
import { useAuth } from '@/components/AuthProvider';
import { CourseCard, type CourseCardData } from '@/components/CourseCard';
import { RecommendationSection } from '@/components/RecommendationSection';
import { StatusAlert } from '@/components/StatusAlert';
import {
  ApiClientError,
  dropEnrollment,
  getLearnerAnalytics,
  getUserRecommendations,
  listMyEnrollments,
  listMyWishlist,
  recordInteractionSafe,
  removeFromWishlist,
} from '@/lib/api-client';
import type {
  AuthUser,
  EnrollmentSummary,
  LearnerAnalyticsResponse,
  RecommendationCourseItem,
  WishlistItem,
} from '@/types/lms';

function recoToCard(item: RecommendationCourseItem): CourseCardData {
  return {
    id: item.courseId,
    title: item.title,
    category: item.category,
    level: item.level,
    averageRating: item.averageRating,
    ratingsCount: item.ratingsCount,
    enrollmentsCount: item.enrollmentsCount,
    reason: item.reason,
    skills: item.matchedSkills,
  };
}

export interface AnalyticsErrorState {
  status: number | null;
  message: string;
}

export function classifyAnalyticsError(err: unknown, fallback: string): AnalyticsErrorState {
  if (err instanceof ApiClientError) {
    return { status: err.status, message: err.message };
  }
  return { status: null, message: err instanceof Error ? err.message : fallback };
}

export function LearnerAnalyticsView({
  analytics,
  loading,
  error,
  onRetry,
}: {
  analytics: LearnerAnalyticsResponse | null;
  loading: boolean;
  error: AnalyticsErrorState | null;
  onRetry: () => void;
}) {
  const isAuthError = error?.status === 401 || error?.status === 403;
  const alertTitle =
    error?.status === 401
      ? 'Session Expired (401)'
      : error?.status === 403
        ? 'Access Restricted (403)'
        : undefined;

  return (
    <section aria-labelledby="learner-analytics-heading" className="space-y-5">
      <h2 id="learner-analytics-heading" className="text-xl font-semibold text-white">
        Learner Analytics
      </h2>

      {error ? (
        <div className="space-y-3">
          <StatusAlert
            title={alertTitle}
            message={error.message}
            onRetry={isAuthError ? undefined : onRetry}
          />
          {error.status === 401 ? (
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
      ) : analytics ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Active / Total Enrollments</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {analytics.enrollments.active} active · {analytics.enrolledCount} total
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Average Progress</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {Math.round(analytics.averageProgressPercent)}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Quiz Pass Rate</p>
              <p className="mt-2 text-2xl font-bold text-white">
                {Math.round(analytics.quizzes.passRate)}% ({analytics.quizzes.passedAttempts}/
                {analytics.quizzes.totalAttempts})
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
              <p className="text-xs text-slate-400">Certificates Earned</p>
              <p className="mt-2 text-2xl font-bold text-emerald-300">
                {analytics.certificatesCount}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <AccessibleBarChart
              title="Progress & Quiz Mastery (%)"
              unit="%"
              maxValue={100}
              data={[
                {
                  label: 'Average Course Progress',
                  value: Math.round(analytics.averageProgressPercent),
                },
                { label: 'Quiz Pass Rate', value: Math.round(analytics.quizzes.passRate) },
                { label: 'Average Quiz Score', value: Math.round(analytics.quizzes.averageScore) },
              ]}
            />

            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="text-sm font-semibold text-white">
                Acquired Skills ({analytics.acquiredSkills.length})
              </h3>
              {analytics.acquiredSkills.length === 0 ? (
                <p className="mt-3 text-xs text-slate-400">
                  Complete courses to accumulate verified skill badges here.
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {analytics.acquiredSkills.map((skill) => (
                    <span
                      key={skill.id}
                      className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-200"
                    >
                      {skill.name} · {skill.proficiencyLevel}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DashboardContent({ user }: { user: AuthUser }) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [analytics, setAnalytics] = useState<LearnerAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<AnalyticsErrorState | null>(null);

  const [enrollments, setEnrollments] = useState<EnrollmentSummary[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);

  const [forYouItems, setForYouItems] = useState<CourseCardData[]>([]);
  const [forYouStrategy, setForYouStrategy] = useState<string | undefined>(undefined);
  const [forYouLoading, setForYouLoading] = useState(true);
  const [forYouError, setForYouError] = useState<string | null>(null);

  const retryAnalytics = useCallback(() => {
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    getLearnerAnalytics({
      from: fromDate || undefined,
      to: toDate || undefined,
    })
      .then((res) => setAnalytics(res))
      .catch((err) => {
        setAnalyticsError(classifyAnalyticsError(err, 'Unable to load learner analytics.'));
      })
      .finally(() => setAnalyticsLoading(false));
  }, [fromDate, toDate]);

  const reloadEnrollmentsAndWishlist = useCallback(() => {
    Promise.all([
      listMyEnrollments(1, 50).catch(() => ({ data: [] as EnrollmentSummary[] })),
      listMyWishlist(1, 50).catch(() => ({ data: [] as WishlistItem[] })),
    ]).then(([enrolls, wish]) => {
      setEnrollments(enrolls.data);
      setWishlist(wish.data);
    });
  }, []);

  const retryForYou = useCallback(() => {
    setForYouLoading(true);
    setForYouError(null);
    getUserRecommendations({ limit: 4, excludeEnrolled: true })
      .then((res) => {
        setForYouItems(res.items.map(recoToCard));
        setForYouStrategy(res.strategy);
      })
      .catch((err) => {
        setForYouError(err instanceof Error ? err.message : 'Unable to load recommendations.');
      })
      .finally(() => setForYouLoading(false));
  }, []);

  useEffect(() => {
    let active = true;

    getLearnerAnalytics({
      from: fromDate || undefined,
      to: toDate || undefined,
    })
      .then((res) => {
        if (!active) return;
        setAnalytics(res);
        setAnalyticsError(null);
      })
      .catch((err) => {
        if (!active) return;
        setAnalyticsError(classifyAnalyticsError(err, 'Unable to load learner analytics.'));
      })
      .finally(() => {
        if (active) setAnalyticsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [fromDate, toDate]);

  useEffect(() => {
    let active = true;

    Promise.all([
      listMyEnrollments(1, 50).catch(() => ({ data: [] as EnrollmentSummary[] })),
      listMyWishlist(1, 50).catch(() => ({ data: [] as WishlistItem[] })),
    ]).then(([enrolls, wish]) => {
      if (!active) return;
      setEnrollments(enrolls.data);
      setWishlist(wish.data);
    });

    getUserRecommendations({ limit: 4, excludeEnrolled: true })
      .then((res) => {
        if (!active) return;
        setForYouItems(res.items.map(recoToCard));
        setForYouStrategy(res.strategy);
        setForYouError(null);
      })
      .catch((err) => {
        if (!active) return;
        setForYouError(err instanceof Error ? err.message : 'Unable to load recommendations.');
      })
      .finally(() => {
        if (active) setForYouLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    retryAnalytics();
  };

  const handleDrop = async (enrollmentId: string) => {
    await dropEnrollment(enrollmentId);
    reloadEnrollmentsAndWishlist();
    retryAnalytics();
  };

  const handleRemoveWishlist = async (courseId: string) => {
    await removeFromWishlist(courseId);
    setWishlist((prev) => prev.filter((item) => item.courseId !== courseId));
  };

  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">
            Welcome back, {user.name}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Track enrollments, progress, quiz performance, acquired skills, and personalized picks.
          </p>
        </div>

        <form onSubmit={handleFilterSubmit} className="flex flex-wrap items-end gap-2 text-xs">
          <div>
            <label htmlFor="learner-from" className="block text-slate-400">
              From (UTC)
            </label>
            <input
              id="learner-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
            />
          </div>
          <div>
            <label htmlFor="learner-to" className="block text-slate-400">
              To (UTC)
            </label>
            <input
              id="learner-to"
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

      <LearnerAnalyticsView
        analytics={analytics}
        loading={analyticsLoading}
        error={analyticsError}
        onRetry={retryAnalytics}
      />

      <RecommendationSection
        title="Recommended For You"
        subtitle="Personalized next courses based on your activity and skill history."
        strategy={forYouStrategy}
        loading={forYouLoading}
        error={forYouError}
        items={forYouItems}
        emptyMessage="No personalized courses to suggest right now."
        onRetry={retryForYou}
        onItemClick={(courseId) => {
          void recordInteractionSafe({
            eventType: 'RECOMMENDATION_CLICK',
            courseId,
            source: 'dashboard_for_you',
          });
        }}
      />

      <section aria-labelledby="enrollments-heading" className="space-y-4">
        <h2 id="enrollments-heading" className="text-xl font-semibold text-white">
          My Enrollments ({enrollments.length})
        </h2>
        {enrollments.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            You have no course enrollments yet.{' '}
            <Link href="/courses" className="font-semibold text-sky-400">
              Explore courses →
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {enrollments.map((enrollment) => (
              <div
                key={enrollment.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/75 p-5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-sky-300">{enrollment.course.category}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                      {enrollment.status}
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-white">
                    {enrollment.course.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Instructor: {enrollment.course.instructor.name} · Progress:{' '}
                    {Math.round(enrollment.progressPercent)}%
                  </p>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, Math.round(enrollment.progressPercent))}%` }}
                    />
                  </div>
                  {enrollment.certificate ? (
                    <p className="mt-2 text-xs text-emerald-300">
                      Certificate: #{enrollment.certificate.certificateCode}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={`/learn/${enrollment.courseId}`}
                    className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    {enrollment.status === 'COMPLETED' ? 'Review & Certificate' : 'Continue Learning'}
                  </Link>
                  {enrollment.status === 'ACTIVE' ? (
                    <button
                      type="button"
                      onClick={() => handleDrop(enrollment.id)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Drop
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="wishlist-heading" className="space-y-4">
        <h2 id="wishlist-heading" className="text-xl font-semibold text-white">
          Saved Wishlist ({wishlist.length})
        </h2>
        {wishlist.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-sm text-slate-400">
            No saved wishlist courses yet.
          </p>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {wishlist.map((entry) => (
              <CourseCard
                key={entry.id}
                course={{
                  id: entry.course.id,
                  title: entry.course.title,
                  subtitle: entry.course.subtitle,
                  category: entry.course.category,
                  level: entry.course.level,
                  thumbnailUrl: entry.course.thumbnailUrl,
                  instructorName: entry.course.instructor?.name,
                  averageRating: entry.course.averageRating,
                  ratingsCount: entry.course.ratingsCount,
                  enrollmentsCount: entry.course.enrollmentsCount,
                }}
                actionSlot={
                  <button
                    type="button"
                    onClick={() => handleRemoveWishlist(entry.courseId)}
                    className="text-xs font-medium text-rose-300 hover:text-rose-200"
                  >
                    Remove
                  </button>
                }
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function LearnerDashboardPage() {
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
        <StatusAlert variant="info" message="Sign in to view your learning dashboard and analytics." />
        <Link href="/login" className="inline-block font-semibold text-sky-400">
          Go to Sign in →
        </Link>
      </div>
    );
  }

  // Keying by user.id guarantees React destroys all user-scoped state immediately on account switch.
  return <DashboardContent key={user.id} user={user} />;
}
