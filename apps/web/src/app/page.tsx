'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import type { CourseCardData } from '@/components/CourseCard';
import { RecommendationSection } from '@/components/RecommendationSection';
import {
  getTrendingCourses,
  getUserRecommendations,
  recordInteractionSafe,
} from '@/lib/api-client';
import type { AuthUser, RecommendationCourseItem } from '@/types/lms';

export function recoItemToCardData(item: RecommendationCourseItem): CourseCardData {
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

export interface ScopedForYouState {
  ownerId: string | null;
  items: CourseCardData[];
  strategy?: string;
  loading: boolean;
  error: string | null;
}

export function resolveVisibleForYou(
  user: AuthUser | null,
  state: ScopedForYouState,
): { loading: boolean; error: string | null; items: CourseCardData[]; strategy?: string } {
  if (!user) {
    return { loading: false, error: null, items: [], strategy: undefined };
  }
  const matchesOwner = state.ownerId === user.id;
  return {
    loading: state.loading || !matchesOwner,
    error: matchesOwner ? state.error : null,
    items: matchesOwner ? state.items : [],
    strategy: matchesOwner ? state.strategy : undefined,
  };
}

export async function fetchForYouState(userId: string): Promise<ScopedForYouState> {
  try {
    const res = await getUserRecommendations({ limit: 4, excludeEnrolled: true });
    return {
      ownerId: userId,
      items: res.items.map(recoItemToCardData),
      strategy: res.strategy,
      loading: false,
      error: null,
    };
  } catch (err) {
    return {
      ownerId: userId,
      items: [],
      loading: false,
      error: err instanceof Error ? err.message : 'Could not fetch personalized recommendations.',
    };
  }
}

export interface HomePageViewProps {
  user: AuthUser | null;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSearchSubmit: (e: FormEvent) => void;
  forYou: {
    loading: boolean;
    error: string | null;
    items: CourseCardData[];
    strategy?: string;
    onRetry: () => void;
    onItemClick: (courseId: string) => void;
  };
  trending: {
    loading: boolean;
    error: string | null;
    items: CourseCardData[];
    strategy?: string;
    onRetry: () => void;
    onItemClick: (courseId: string) => void;
  };
}

export function HomePageView({
  user,
  searchQuery,
  onSearchQueryChange,
  onSearchSubmit,
  forYou,
  trending,
}: HomePageViewProps) {
  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-10 sm:px-6 lg:px-8">
      <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-950 to-sky-950/30 p-7 sm:p-10">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-400">
            Online Learning & Hybrid Recommendation Platform
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Build job-ready skills with intelligent course discovery and analytics.
          </h1>
          <p className="mt-4 text-base text-slate-300">
            Search across published courses, analyze skill gaps toward your target role, track lesson
            and quiz mastery, and discover next steps tailored to your progress.
          </p>

          <form onSubmit={onSearchSubmit} className="mt-6 flex flex-col gap-3 sm:flex-row">
            <label htmlFor="home-search-input" className="sr-only">
              Search courses by keyword or skill
            </label>
            <input
              id="home-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Search Python, React, PostgreSQL, system design..."
              className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-sky-500 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              Search Courses
            </button>
          </form>

          <div className="mt-6 flex flex-wrap gap-3 text-sm">
            <Link
              href="/courses"
              className="rounded-lg border border-slate-700 px-4 py-2 font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800"
            >
              Browse Full Catalog
            </Link>
            <Link
              href="/skill-gap"
              className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 font-medium text-sky-300 transition hover:bg-sky-500/20"
            >
              Run Skill-Gap Analyzer
            </Link>
            {user ? (
              <Link
                href={
                  user.role === 'ADMIN'
                    ? '/admin'
                    : user.role === 'INSTRUCTOR'
                      ? '/instructor'
                      : '/dashboard'
                }
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 font-medium text-emerald-300 transition hover:bg-emerald-500/20"
              >
                Open{' '}
                {user.role === 'ADMIN'
                  ? 'Admin'
                  : user.role === 'INSTRUCTOR'
                    ? 'Instructor'
                    : 'Learner'}{' '}
                Dashboard
              </Link>
            ) : (
              <Link
                href="/login"
                className="rounded-lg border border-slate-700 px-4 py-2 font-medium text-slate-200 transition hover:bg-slate-800"
              >
                Sign in for Personalized Feed
              </Link>
            )}
          </div>
        </div>
      </section>

      {user ? (
        <RecommendationSection
          key={user.id}
          title="Recommended For You"
          subtitle="Hybrid personalized suggestions ranked from your skills, enrollments, wishlist, and activity."
          strategy={forYou.strategy}
          loading={forYou.loading}
          error={forYou.error}
          items={forYou.items}
          emptyMessage="No personalized recommendations matched right now. Enroll in a course or explore the catalog to build your profile."
          onRetry={forYou.onRetry}
          onItemClick={forYou.onItemClick}
        />
      ) : null}

      <RecommendationSection
        title="Trending Courses"
        subtitle="Popular published courses across recent enrollments, ratings, and learner engagement."
        strategy={trending.strategy}
        loading={trending.loading}
        error={trending.error}
        items={trending.items}
        emptyMessage="No trending courses are published yet."
        onRetry={trending.onRetry}
        onItemClick={trending.onItemClick}
      />
    </div>
  );
}

export default function HomePage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');

  const [forYouState, setForYouState] = useState<ScopedForYouState>({
    ownerId: null,
    items: [],
    loading: false,
    error: null,
  });

  const [trendingItems, setTrendingItems] = useState<CourseCardData[]>([]);
  const [trendingStrategy, setTrendingStrategy] = useState<string | undefined>(undefined);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState<string | null>(null);
  const loggedImpressionsRef = useRef<Set<string>>(new Set());

  const retryForYou = useCallback(() => {
    if (!user) return;
    setForYouState((prev) => ({ ...prev, ownerId: user.id, loading: true, error: null }));
    void fetchForYouState(user.id).then((next) => setForYouState(next));
  }, [user]);

  const retryTrending = useCallback(() => {
    setTrendingLoading(true);
    setTrendingError(null);
    getTrendingCourses(4)
      .then((res) => {
        setTrendingItems(res.items.map(recoItemToCardData));
        setTrendingStrategy(res.strategy);
      })
      .catch((err) => {
        setTrendingError(err instanceof Error ? err.message : 'Could not fetch trending courses.');
        setTrendingItems([]);
      })
      .finally(() => setTrendingLoading(false));
  }, []);

  useEffect(() => {
    if (authLoading || !user) return;
    let active = true;
    void fetchForYouState(user.id).then((next) => {
      if (active) setForYouState(next);
    });
    return () => {
      active = false;
    };
  }, [authLoading, user]);

  useEffect(() => {
    let active = true;
    getTrendingCourses(4)
      .then((res) => {
        if (!active) return;
        setTrendingItems(res.items.map(recoItemToCardData));
        setTrendingStrategy(res.strategy);
      })
      .catch((err) => {
        if (!active) return;
        setTrendingError(err instanceof Error ? err.message : 'Could not fetch trending courses.');
        setTrendingItems([]);
      })
      .finally(() => {
        if (active) setTrendingLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleForYou = resolveVisibleForYou(user, forYouState);

  useEffect(() => {
    if (!user) {
      loggedImpressionsRef.current.clear();
      return;
    }
    const entries = [
      ...visibleForYou.items.map((item) => ({ id: item.id, source: 'home_for_you' })),
      ...trendingItems.map((item) => ({ id: item.id, source: 'home_trending' })),
    ];
    for (const entry of entries) {
      const key = `${user.id}:${entry.source}:${entry.id}`;
      if (!loggedImpressionsRef.current.has(key)) {
        loggedImpressionsRef.current.add(key);
        void recordInteractionSafe({
          eventType: 'RECOMMENDATION_IMPRESSION',
          courseId: entry.id,
          source: entry.source,
        });
      }
    }
  }, [user, visibleForYou.items, trendingItems]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    router.push(trimmed ? `/courses?q=${encodeURIComponent(trimmed)}` : '/courses');
  };

  const trackRecoClick = (source: string) => (courseId: string) => {
    if (user) {
      void recordInteractionSafe({
        eventType: 'RECOMMENDATION_CLICK',
        courseId,
        source,
      });
    }
  };

  return (
    <HomePageView
      user={user}
      searchQuery={searchQuery}
      onSearchQueryChange={setSearchQuery}
      onSearchSubmit={handleSearchSubmit}
      forYou={{
        loading: visibleForYou.loading,
        error: visibleForYou.error,
        items: visibleForYou.items,
        strategy: visibleForYou.strategy,
        onRetry: retryForYou,
        onItemClick: trackRecoClick('home_for_you'),
      }}
      trending={{
        loading: trendingLoading,
        error: trendingError,
        items: trendingItems,
        strategy: trendingStrategy,
        onRetry: retryTrending,
        onItemClick: trackRecoClick('home_trending'),
      }}
    />
  );
}
