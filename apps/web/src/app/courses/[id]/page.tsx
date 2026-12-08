'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import type { CourseCardData } from '@/components/CourseCard';
import { RecommendationSection } from '@/components/RecommendationSection';
import { StatusAlert } from '@/components/StatusAlert';
import {
  addToWishlist,
  ApiClientError,
  enrollInCourse,
  getCourseDetail,
  getSimilarCourses,
  listCourseRatings,
  listMyEnrollments,
  listMyWishlist,
  recordInteractionSafe,
  removeFromWishlist,
  upsertCourseRating,
} from '@/lib/api-client';
import type {
  CourseDetail,
  CourseRatingItem,
  EnrollmentSummary,
  RecommendationCourseItem,
} from '@/types/lms';

export function toSimilarCard(item: RecommendationCourseItem): CourseCardData {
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
    score: item.score,
  };
}

export async function fetchSimilarForCourse(courseId: string): Promise<{
  items: CourseCardData[];
  strategy?: string;
}> {
  const res = await getSimilarCourses(courseId, 6);
  return {
    items: res.items.filter((item) => item.courseId !== courseId).slice(0, 4).map(toSimilarCard),
    strategy: res.strategy,
  };
}

export default function CourseDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const courseId = params?.id ?? '';
  const { user } = useAuth();

  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [enrollment, setEnrollment] = useState<EnrollmentSummary | null>(null);
  const [wishlisted, setWishlisted] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  );

  const [ratings, setRatings] = useState<CourseRatingItem[]>([]);
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);

  const [similarItems, setSimilarItems] = useState<CourseCardData[]>([]);
  const [similarStrategy, setSimilarStrategy] = useState<string | undefined>(undefined);
  const [similarLoading, setSimilarLoading] = useState(true);
  const [similarError, setSimilarError] = useState<string | null>(null);

  const fetchCourseBundle = useCallback(async () => {
    if (!courseId) return null;
    const [detail, ratingsPage] = await Promise.all([
      getCourseDetail(courseId),
      listCourseRatings(courseId, 1, 10).catch(() => ({ data: [] as CourseRatingItem[] })),
    ]);

    let nextEnrollment: EnrollmentSummary | null = null;
    let nextWishlisted = false;
    if (user) {
      const [myEnrolls, myWish] = await Promise.all([
        listMyEnrollments(1, 50).catch(() => ({ data: [] as EnrollmentSummary[] })),
        listMyWishlist(1, 50).catch(() => ({ data: [] })),
      ]);
      nextEnrollment =
        myEnrolls.data.find(
          (e) => e.courseId === courseId && (e.status === 'ACTIVE' || e.status === 'COMPLETED'),
        ) ?? null;
      nextWishlisted = myWish.data.some((w) => w.courseId === courseId);
    }

    return { detail, ratings: ratingsPage.data, nextEnrollment, nextWishlisted };
  }, [courseId, user]);

  const retryCourse = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchCourseBundle()
      .then((bundle) => {
        if (!bundle) return;
        setCourse(bundle.detail);
        setRatings(bundle.ratings);
        setEnrollment(bundle.nextEnrollment);
        setWishlisted(bundle.nextWishlisted);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load course details.');
        setCourse(null);
      })
      .finally(() => setLoading(false));
  }, [fetchCourseBundle]);

  const retrySimilar = useCallback(() => {
    if (!courseId) return;
    setSimilarLoading(true);
    setSimilarError(null);
    fetchSimilarForCourse(courseId)
      .then((res) => {
        setSimilarItems(res.items);
        setSimilarStrategy(res.strategy);
      })
      .catch((err) => {
        setSimilarError(
          err instanceof Error ? err.message : 'Could not fetch similar course recommendations.',
        );
        setSimilarItems([]);
      })
      .finally(() => setSimilarLoading(false));
  }, [courseId]);

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    fetchCourseBundle()
      .then((bundle) => {
        if (!active || !bundle) return;
        setCourse(bundle.detail);
        setRatings(bundle.ratings);
        setEnrollment(bundle.nextEnrollment);
        setWishlisted(bundle.nextWishlisted);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load course details.');
        setCourse(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [courseId, fetchCourseBundle]);

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    fetchSimilarForCourse(courseId)
      .then((res) => {
        if (!active) return;
        setSimilarItems(res.items);
        setSimilarStrategy(res.strategy);
        setSimilarError(null);
      })
      .catch((err) => {
        if (!active) return;
        setSimilarError(
          err instanceof Error ? err.message : 'Could not fetch similar course recommendations.',
        );
        setSimilarItems([]);
      })
      .finally(() => {
        if (active) setSimilarLoading(false);
      });
    return () => {
      active = false;
    };
  }, [courseId]);

  const handleEnroll = async () => {
    if (!user) {
      router.push('/login');
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      const created = await enrollInCourse(courseId);
      setEnrollment(created);
      setFeedback({ variant: 'success', message: 'Enrolled! Opening course player...' });
      router.push(`/learn/${courseId}`);
    } catch (err) {
      setFeedback({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not enroll right now.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleWishlistToggle = async () => {
    if (!user) {
      router.push('/login');
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    try {
      if (wishlisted) {
        await removeFromWishlist(courseId);
        setWishlisted(false);
        setFeedback({ variant: 'success', message: 'Removed from your wishlist.' });
      } else {
        await addToWishlist(courseId);
        setWishlisted(true);
        setFeedback({ variant: 'success', message: 'Saved to your wishlist.' });
      }
    } catch (err) {
      setFeedback({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Wishlist update failed.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitRating = async (e: FormEvent) => {
    e.preventDefault();
    setRatingBusy(true);
    setFeedback(null);
    try {
      const saved = await upsertCourseRating(courseId, {
        stars,
        comment: comment.trim() || undefined,
      });
      setRatings((prev) => [saved, ...prev.filter((r) => r.userId !== saved.userId)]);
      setComment('');
      setFeedback({ variant: 'success', message: 'Your rating and review have been saved.' });
      retryCourse();
    } catch (err) {
      setFeedback({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Unable to submit rating.',
      });
    } finally {
      setRatingBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6 lg:px-8">
        <div className="h-56 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70" />
        <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-12 sm:px-6">
        <StatusAlert message={error ?? 'Course not found.'} onRetry={retryCourse} />
        <Link href="/courses" className="inline-block text-sm font-semibold text-sky-400">
          ← Back to Course Catalog
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:px-6 lg:px-8">
      <div className="grid gap-8 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 sm:p-8 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300">
              {course.category}
            </span>
            <span className="rounded bg-slate-800 px-2.5 py-1 font-medium text-slate-300">
              {course.level}
            </span>
            <span className="rounded bg-slate-800 px-2.5 py-1 text-slate-300">
              {course.language.toUpperCase()}
            </span>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-white">{course.title}</h1>
          {course.subtitle ? <p className="text-base text-slate-300">{course.subtitle}</p> : null}
          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-300">
            {course.description}
          </p>

          <div className="flex flex-wrap gap-5 pt-2 text-sm text-slate-300">
            <span>Instructor: {course.instructor.name}</span>
            <span>
              ★ {course.ratingsCount > 0 ? course.averageRating.toFixed(1) : 'New'} (
              {course.ratingsCount} ratings)
            </span>
            <span>{course.enrollmentsCount} students enrolled</span>
            {course.estimatedMinutes > 0 ? <span>{course.estimatedMinutes} min total</span> : null}
          </div>

          {course.courseSkills && course.courseSkills.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {course.courseSkills.map((entry) => (
                <span
                  key={entry.skill.id}
                  className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-300"
                >
                  {entry.skill.name}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col justify-between gap-5 rounded-xl border border-slate-800 bg-slate-950/90 p-5">
          {course.thumbnailUrl ? (
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-800">
              <Image
                src={course.thumbnailUrl}
                alt={course.title}
                fill
                sizes="(max-width: 1024px) 100vw, 33vw"
                className="object-cover"
              />
            </div>
          ) : null}

          {feedback ? (
            <StatusAlert variant={feedback.variant} message={feedback.message} />
          ) : null}

          <div className="space-y-3">
            {enrollment ? (
              <Link
                href={`/learn/${course.id}`}
                className="block w-full rounded-xl bg-emerald-500 px-4 py-3 text-center text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {enrollment.status === 'COMPLETED'
                  ? 'Review Course & Certificate'
                  : `Continue Learning (${Math.round(enrollment.progressPercent)}%)`}
              </Link>
            ) : (
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleEnroll}
                className="w-full rounded-xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
              >
                {actionBusy ? 'Enrolling...' : 'Enroll Now'}
              </button>
            )}

            <button
              type="button"
              disabled={actionBusy}
              onClick={handleWishlistToggle}
              className="w-full rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-60"
            >
              {wishlisted ? 'Remove from Wishlist' : 'Save to Wishlist'}
            </button>
          </div>
        </div>
      </div>

      <section aria-labelledby="curriculum-heading" className="space-y-4">
        <h2 id="curriculum-heading" className="text-xl font-semibold text-white">
          Course Curriculum ({course.lessons.length} lessons)
        </h2>
        {course.lessons.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-sm text-slate-400">
            Lessons are not published yet.
          </p>
        ) : (
          <ol className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">
            {course.lessons.map((lesson) => (
              <li key={lesson.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-medium text-white">
                    {lesson.orderIndex}. {lesson.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {lesson.contentType} ·{' '}
                    {lesson.durationSeconds > 0
                      ? `${Math.max(1, Math.round(lesson.durationSeconds / 60))} min`
                      : 'Self-paced'}
                  </p>
                </div>
                {lesson.isPreview || enrollment ? (
                  <Link
                    href={enrollment ? `/learn/${course.id}` : '#'}
                    onClick={(e) => {
                      if (!enrollment) e.preventDefault();
                    }}
                    className="rounded bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-300"
                  >
                    {enrollment ? 'Open lesson' : 'Preview available'}
                  </Link>
                ) : (
                  <span className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-400">
                    Enroll to unlock
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="reviews-heading" className="space-y-5">
        <h2 id="reviews-heading" className="text-xl font-semibold text-white">
          Student Ratings & Reviews
        </h2>

        {enrollment ? (
          <form
            onSubmit={handleSubmitRating}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
          >
            <h3 className="text-sm font-semibold text-white">Leave or update your review</h3>
            <div className="flex flex-wrap items-center gap-4">
              <label htmlFor="rating-stars" className="text-xs font-medium text-slate-300">
                Stars
              </label>
              <select
                id="rating-stars"
                value={stars}
                onChange={(e) => setStars(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
              >
                {[5, 4, 3, 2, 1].map((s) => (
                  <option key={s} value={s}>
                    {s} ★
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rating-comment" className="block text-xs font-medium text-slate-300">
                Comment (optional)
              </label>
              <textarea
                id="rating-comment"
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Share what helped you learn best..."
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={ratingBusy}
              className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
            >
              {ratingBusy ? 'Submitting...' : 'Submit rating'}
            </button>
          </form>
        ) : null}

        {ratings.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-sm text-slate-400">
            No student reviews yet.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {ratings.map((item) => (
              <article
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{item.user.name}</span>
                  <span className="font-medium text-amber-400">{item.stars} ★</span>
                </div>
                {item.comment ? <p className="mt-2 text-slate-300">{item.comment}</p> : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <RecommendationSection
        title="Similar Courses"
        subtitle="Recommended courses aligned by overlapping skills, tags, category, and difficulty level."
        strategy={similarStrategy}
        loading={similarLoading}
        error={similarError}
        items={similarItems}
        emptyMessage="No similar courses were returned for this course yet."
        onRetry={retrySimilar}
        onItemClick={(clickedId) => {
          if (user) {
            void recordInteractionSafe({
              eventType: 'RECOMMENDATION_CLICK',
              courseId: clickedId,
              source: `similar_to:${courseId}`,
            });
          }
        }}
      />
    </div>
  );
}
