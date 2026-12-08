'use client';

import Link from 'next/link';
import { CourseCard, type CourseCardData } from '@/components/CourseCard';

export interface RecommendationSectionProps {
  title: string;
  subtitle?: string;
  strategy?: string;
  loading: boolean;
  error: string | null;
  items: CourseCardData[];
  emptyMessage?: string;
  onRetry?: () => void;
  onItemClick?: (courseId: string) => void;
}

export function RecommendationSection({
  title,
  subtitle,
  strategy,
  loading,
  error,
  items,
  emptyMessage = 'No recommendations available right now.',
  onRetry,
  onItemClick,
}: RecommendationSectionProps) {
  return (
    <section aria-labelledby={`section-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id={`section-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
            className="text-xl font-semibold tracking-tight text-white"
          >
            {title}
          </h2>
          {subtitle ? <p className="mt-1 text-sm text-slate-400">{subtitle}</p> : null}
        </div>
        {strategy ? (
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300">
            Strategy: {strategy.replace('_', ' ')}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div
          className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4"
          aria-busy="true"
          aria-label={`Loading ${title}`}
        >
          {[0, 1, 2, 3].map((slot) => (
            <div
              key={slot}
              className="h-56 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="h-4 w-24 rounded bg-slate-800" />
              <div className="mt-4 h-5 w-4/5 rounded bg-slate-800" />
              <div className="mt-3 h-4 w-3/5 rounded bg-slate-800" />
              <div className="mt-10 h-8 w-full rounded bg-slate-800/80" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200"
        >
          <div>
            <p className="font-semibold text-rose-100">Unable to load {title.toLowerCase()}</p>
            <p className="mt-1 text-rose-200/90">{error}</p>
          </div>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-rose-400/50 bg-rose-500/20 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">
          <p>{emptyMessage}</p>
          <Link
            href="/courses"
            className="mt-3 inline-block font-semibold text-sky-400 hover:text-sky-300"
          >
            Browse full course catalog →
          </Link>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((course) => (
            <CourseCard key={course.id} course={course} onSelect={onItemClick} />
          ))}
        </div>
      )}
    </section>
  );
}
