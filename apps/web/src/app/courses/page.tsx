'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useCallback, useEffect, useState } from 'react';
import { CourseCard, type CourseCardData } from '@/components/CourseCard';
import { StatusAlert } from '@/components/StatusAlert';
import { searchCourses } from '@/lib/api-client';
import type { CourseLevel, PaginationMeta, SearchCourseItem } from '@/types/lms';

function searchItemToCard(item: SearchCourseItem): CourseCardData {
  return {
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    category: item.category,
    level: item.level,
    thumbnailUrl: item.thumbnailUrl,
    instructorName: item.instructor?.name,
    averageRating: item.averageRating,
    ratingsCount: item.ratingsCount,
    enrollmentsCount: item.enrollmentsCount,
    estimatedMinutes: item.estimatedMinutes,
    lessonsCount: item.lessonsCount,
    skills: item.skillNames?.length ? item.skillNames : item.tags,
  };
}

function CatalogContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialQ = searchParams.get('q') ?? '';
  const initialCategory = searchParams.get('category') ?? '';
  const initialLevel = (searchParams.get('level') as CourseLevel | '') ?? '';
  const initialSkill = searchParams.get('skill') ?? '';
  const initialMinRating = searchParams.get('minRating') ?? '';
  const initialSort =
    (searchParams.get('sort') as 'relevance' | 'newest' | 'rating' | '') ?? 'relevance';
  const initialPage = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

  const [qInput, setQInput] = useState(initialQ);
  const [category, setCategory] = useState(initialCategory);
  const [level, setLevel] = useState<CourseLevel | ''>(initialLevel);
  const [skillInput, setSkillInput] = useState(initialSkill);
  const [minRating, setMinRating] = useState(initialMinRating);
  const [sort, setSort] = useState<'relevance' | 'newest' | 'rating'>(initialSort || 'relevance');
  const [page, setPage] = useState(initialPage);

  const [courses, setCourses] = useState<SearchCourseItem[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [facets, setFacets] = useState<Record<string, Record<string, number>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCatalog = useCallback(() => {
    const skills = skillInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const parsedMinRating = minRating ? Number(minRating) : undefined;
    return searchCourses({
      q: qInput.trim() || undefined,
      category: category.trim() || undefined,
      level: level || undefined,
      skills: skills.length > 0 ? skills : undefined,
      minRating:
        parsedMinRating !== undefined && !Number.isNaN(parsedMinRating)
          ? parsedMinRating
          : undefined,
      sort,
      page,
      limit: 12,
    });
  }, [qInput, category, level, skillInput, minRating, sort, page]);

  const retrySearch = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchCatalog()
      .then((res) => {
        setCourses(res.data);
        setMeta(res.meta);
        setFacets(res.facets ?? {});
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load catalog results.');
        setCourses([]);
      })
      .finally(() => setLoading(false));
  }, [fetchCatalog]);

  useEffect(() => {
    let active = true;
    fetchCatalog()
      .then((res) => {
        if (!active) return;
        setCourses(res.data);
        setMeta(res.meta);
        setFacets(res.facets ?? {});
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load catalog results.');
        setCourses([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCatalog]);

  const applyFilterUrl = (nextPage = 1) => {
    const sp = new URLSearchParams();
    if (qInput.trim()) sp.set('q', qInput.trim());
    if (category.trim()) sp.set('category', category.trim());
    if (level) sp.set('level', level);
    if (skillInput.trim()) sp.set('skill', skillInput.trim());
    if (minRating) sp.set('minRating', minRating);
    if (sort) sp.set('sort', sort);
    if (nextPage > 1) sp.set('page', String(nextPage));
    router.replace(sp.toString() ? `/courses?${sp.toString()}` : '/courses');
    setLoading(true);
    setPage(nextPage);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    applyFilterUrl(1);
  };

  const handleReset = () => {
    setQInput('');
    setCategory('');
    setLevel('');
    setSkillInput('');
    setMinRating('');
    setSort('relevance');
    setPage(1);
    setLoading(true);
    router.replace('/courses');
  };

  const categoryFacets = Object.entries(facets.category ?? {});

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-10 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-white">Course Catalog</h1>
        <p className="mt-1 text-sm text-slate-400">
          Powered by Meilisearch full-text search, skill facets, and relevance ranking.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="lg:col-span-2">
          <label htmlFor="catalog-q" className="block text-xs font-medium text-slate-300">
            Keyword
          </label>
          <input
            id="catalog-q"
            type="search"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search title, topic, description..."
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="catalog-category" className="block text-xs font-medium text-slate-300">
            Category
          </label>
          <input
            id="catalog-category"
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="e.g. Web Development"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="catalog-level" className="block text-xs font-medium text-slate-300">
            Level
          </label>
          <select
            id="catalog-level"
            value={level}
            onChange={(e) => setLevel(e.target.value as CourseLevel | '')}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
          >
            <option value="">All levels</option>
            <option value="BEGINNER">Beginner</option>
            <option value="INTERMEDIATE">Intermediate</option>
            <option value="ADVANCED">Advanced</option>
          </select>
        </div>

        <div>
          <label htmlFor="catalog-min-rating" className="block text-xs font-medium text-slate-300">
            Min rating
          </label>
          <select
            id="catalog-min-rating"
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
          >
            <option value="">Any rating</option>
            <option value="4.5">4.5★ & up</option>
            <option value="4">4.0★ & up</option>
            <option value="3">3.0★ & up</option>
          </select>
        </div>

        <div>
          <label htmlFor="catalog-sort" className="block text-xs font-medium text-slate-300">
            Sort by
          </label>
          <select
            id="catalog-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as 'relevance' | 'newest' | 'rating')}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
          >
            <option value="relevance">Relevance</option>
            <option value="rating">Highest Rated</option>
            <option value="newest">Newest</option>
          </select>
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <label htmlFor="catalog-skills" className="block text-xs font-medium text-slate-300">
            Skill slugs (comma-separated)
          </label>
          <input
            id="catalog-skills"
            type="text"
            value={skillInput}
            onChange={(e) => setSkillInput(e.target.value)}
            placeholder="typescript, react, postgresql"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="flex items-end gap-2 sm:col-span-2">
          <button
            type="submit"
            className="flex-1 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            Apply filters
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            Reset
          </button>
        </div>
      </form>

      {categoryFacets.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Category facets">
          <span className="font-medium text-slate-400">Categories:</span>
          {categoryFacets.map(([catName, count]) => (
            <button
              key={catName}
              type="button"
              onClick={() => {
                setCategory(catName);
                setPage(1);
                setLoading(true);
              }}
              className={`rounded-full border px-3 py-1 transition ${
                category === catName
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              }`}
            >
              {catName} ({count})
            </button>
          ))}
        </div>
      ) : null}

      {error ? <StatusAlert message={error} onRetry={retrySearch} /> : null}

      {loading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-64 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
            />
          ))}
        </div>
      ) : courses.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No published courses matched your search criteria. Try clearing filters or changing keywords.
        </div>
      ) : (
        <>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => (
              <CourseCard key={course.id} course={searchItemToCard(course)} />
            ))}
          </div>

          {meta && meta.totalPages > 1 ? (
            <div className="flex items-center justify-between border-t border-slate-800 pt-5 text-sm">
              <p className="text-slate-400">
                Page {meta.page} of {meta.totalPages} ({meta.total} total courses)
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!meta.hasPrevPage}
                  onClick={() => applyFilterUrl(page - 1)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!meta.hasNextPage}
                  onClick={() => applyFilterUrl(page + 1)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function CoursesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-10 text-sm text-slate-400">
          Loading course catalog...
        </div>
      }
    >
      <CatalogContent />
    </Suspense>
  );
}
