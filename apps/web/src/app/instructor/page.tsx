'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { StatusAlert } from '@/components/StatusAlert';
import {
  ApiClientError,
  archiveCourse,
  createCourse,
  createLesson,
  deleteCourse,
  deleteLesson,
  listCourseLessons,
  listManagedCourses,
  publishCourse,
} from '@/lib/api-client';
import type {
  CourseLevel,
  CourseStatus,
  CourseSummary,
  LessonContentType,
  LessonItem,
} from '@/types/lms';

export default function InstructorStudioPage() {
  const { user, loading: authLoading } = useAuth();

  const [statusFilter, setStatusFilter] = useState<CourseStatus | ''>('');
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  );

  // Create course form
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [category, setCategory] = useState('Web Development');
  const [level, setLevel] = useState<CourseLevel>('BEGINNER');
  const [description, setDescription] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState(
    'https://placehold.co/640x360/0f172a/38bdf8?text=SkillForge',
  );
  const [estimatedMinutes, setEstimatedMinutes] = useState(90);
  const [skillSlugsText, setSkillSlugsText] = useState('typescript, react');
  const [creating, setCreating] = useState(false);

  // Lesson manager for selected course
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonType, setLessonType] = useState<LessonContentType>('TEXT');
  const [lessonVideoUrl, setLessonVideoUrl] = useState('');
  const [lessonText, setLessonText] = useState('');
  const [lessonDuration, setLessonDuration] = useState(300);
  const [lessonPreview, setLessonPreview] = useState(true);
  const [lessonBusy, setLessonBusy] = useState(false);

  const canManage = user?.role === 'INSTRUCTOR' || user?.role === 'ADMIN';

  const retryCourses = useCallback(() => {
    if (!canManage) return;
    setLoading(true);
    setError(null);
    listManagedCourses({
      status: statusFilter || undefined,
      page: 1,
      limit: 30,
    })
      .then((res) => setCourses(res.data))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load your courses.');
      })
      .finally(() => setLoading(false));
  }, [canManage, statusFilter]);

  useEffect(() => {
    if (authLoading || !canManage) return;
    let active = true;
    listManagedCourses({
      status: statusFilter || undefined,
      page: 1,
      limit: 30,
    })
      .then((res) => {
        if (!active) return;
        setCourses(res.data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load your courses.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authLoading, canManage, statusFilter]);

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 5 || description.trim().length < 20) {
      setBanner({
        variant: 'error',
        message: 'Title (min 5 chars) and description (min 20 chars) are required.',
      });
      return;
    }

    setCreating(true);
    setBanner(null);
    try {
      const skillSlugs = skillSlugsText
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const created = await createCourse({
        title: title.trim(),
        subtitle: subtitle.trim() || undefined,
        description: description.trim(),
        category: category.trim(),
        level,
        thumbnailUrl: thumbnailUrl.trim() || undefined,
        estimatedMinutes,
        skillSlugs: skillSlugs.length > 0 ? skillSlugs : undefined,
      });
      setBanner({ variant: 'success', message: `Created draft course "${created.title}".` });
      setTitle('');
      setSubtitle('');
      setDescription('');
      retryCourses();
    } catch (err) {
      setBanner({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Failed to create course.',
      });
    } finally {
      setCreating(false);
    }
  };

  const openLessons = async (courseId: string) => {
    if (selectedCourseId === courseId) {
      setSelectedCourseId(null);
      return;
    }
    setSelectedCourseId(courseId);
    const items = await listCourseLessons(courseId).catch(() => [] as LessonItem[]);
    setLessons(items);
  };

  const handleAddLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || lessonTitle.trim().length < 2) return;
    setLessonBusy(true);
    setBanner(null);
    try {
      const created = await createLesson({
        courseId: selectedCourseId,
        title: lessonTitle.trim(),
        contentType: lessonType,
        videoUrl: lessonType === 'VIDEO' ? lessonVideoUrl.trim() || undefined : undefined,
        textContent: lessonText.trim() || undefined,
        durationSeconds: lessonDuration,
        isPreview: lessonPreview,
      });
      setLessons((prev) => [...prev, created]);
      setLessonTitle('');
      setLessonVideoUrl('');
      setLessonText('');
      setBanner({ variant: 'success', message: `Added lesson "${created.title}".` });
      retryCourses();
    } catch (err) {
      setBanner({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not add lesson.',
      });
    } finally {
      setLessonBusy(false);
    }
  };

  const handleDeleteLesson = async (lessonId: string) => {
    await deleteLesson(lessonId);
    setLessons((prev) => prev.filter((l) => l.id !== lessonId));
    retryCourses();
  };

  const handleTransition = async (courseId: string, action: 'publish' | 'archive' | 'delete') => {
    setBanner(null);
    try {
      if (action === 'publish') {
        await publishCourse(courseId);
        setBanner({ variant: 'success', message: 'Course published and queued for indexing.' });
      } else if (action === 'archive') {
        await archiveCourse(courseId);
        setBanner({ variant: 'success', message: 'Course archived.' });
      } else {
        await deleteCourse(courseId);
        setBanner({ variant: 'success', message: 'Course deleted.' });
      }
      retryCourses();
    } catch (err) {
      setBanner({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : `Could not ${action} course.`,
      });
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 text-sm text-slate-400">
        Checking permissions...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <StatusAlert
          variant="info"
          message="Sign in as an Instructor or Admin to open Instructor Studio."
        />
        <Link href="/login" className="inline-block font-semibold text-sky-400">
          Go to Sign in →
        </Link>
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <StatusAlert
          title="Instructor access required (403)"
          message={`Your current role (${user.role}) does not have permission to manage courses.`}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Instructor Studio</h1>
          <p className="mt-1 text-sm text-slate-400">
            Create courses, structure lessons, publish to Meilisearch, and inspect course analytics.
          </p>
        </div>

        <select
          aria-label="Filter managed courses by status"
          value={statusFilter}
          onChange={(e) => {
            setLoading(true);
            setStatusFilter(e.target.value as CourseStatus | '');
          }}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
        >
          <option value="">All statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="PUBLISHED">Published</option>
          <option value="ARCHIVED">Archived</option>
        </select>
      </div>

      {banner ? <StatusAlert variant={banner.variant} message={banner.message} /> : null}
      {error ? <StatusAlert message={error} onRetry={retryCourses} /> : null}

      <section
        aria-labelledby="create-course-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900/75 p-6"
      >
        <h2 id="create-course-heading" className="text-lg font-semibold text-white">
          Create New Course
        </h2>
        <form onSubmit={handleCreateCourse} className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="course-title" className="block text-xs font-medium text-slate-300">
              Title
            </label>
            <input
              id="course-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Applied Distributed Caching with Redis"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="course-subtitle" className="block text-xs font-medium text-slate-300">
              Subtitle
            </label>
            <input
              id="course-subtitle"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Practical patterns for low-latency APIs"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="course-category" className="block text-xs font-medium text-slate-300">
              Category
            </label>
            <input
              id="course-category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="course-level" className="block text-xs font-medium text-slate-300">
                Level
              </label>
              <select
                id="course-level"
                value={level}
                onChange={(e) => setLevel(e.target.value as CourseLevel)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="BEGINNER">Beginner</option>
                <option value="INTERMEDIATE">Intermediate</option>
                <option value="ADVANCED">Advanced</option>
              </select>
            </div>
            <div>
              <label htmlFor="course-minutes" className="block text-xs font-medium text-slate-300">
                Est. Minutes
              </label>
              <input
                id="course-minutes"
                type="number"
                min={1}
                value={estimatedMinutes}
                onChange={(e) => setEstimatedMinutes(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div>
            <label htmlFor="course-thumb" className="block text-xs font-medium text-slate-300">
              Thumbnail URL (required before publishing)
            </label>
            <input
              id="course-thumb"
              value={thumbnailUrl}
              onChange={(e) => setThumbnailUrl(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="course-skills" className="block text-xs font-medium text-slate-300">
              Skill slugs (comma-separated)
            </label>
            <input
              id="course-skills"
              value={skillSlugsText}
              onChange={(e) => setSkillSlugsText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="course-desc" className="block text-xs font-medium text-slate-300">
              Description (min 20 characters)
            </label>
            <textarea
              id="course-desc"
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Outline learning goals, prerequisites, and outcomes..."
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-sky-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
            >
              {creating ? 'Creating...' : 'Create Draft Course'}
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="managed-courses-heading" className="space-y-4">
        <h2 id="managed-courses-heading" className="text-xl font-semibold text-white">
          Your Courses ({courses.length})
        </h2>

        {loading ? (
          <div className="h-40 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
        ) : courses.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            No courses found in this view.
          </p>
        ) : (
          <div className="space-y-4">
            {courses.map((course) => (
              <div
                key={course.id}
                className="rounded-xl border border-slate-800 bg-slate-900/75 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          course.status === 'PUBLISHED'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : course.status === 'ARCHIVED'
                              ? 'bg-slate-800 text-slate-400'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {course.status}
                      </span>
                      <span className="text-slate-400">{course.category}</span>
                      <span className="text-slate-400">{course.level}</span>
                    </div>
                    <h3 className="mt-2 text-lg font-semibold text-white">{course.title}</h3>
                    <p className="mt-1 text-xs text-slate-400">
                      {course._count?.lessons ?? 0} lessons · {course.enrollmentsCount} enrolled ·{' '}
                      {course.viewsCount} views
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <Link
                      href={`/instructor/courses/${course.id}/analytics`}
                      className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/20"
                    >
                      View Analytics
                    </Link>
                    <button
                      type="button"
                      onClick={() => openLessons(course.id)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800"
                    >
                      {selectedCourseId === course.id ? 'Hide Lessons' : 'Manage Lessons'}
                    </button>
                    {course.status !== 'PUBLISHED' ? (
                      <button
                        type="button"
                        onClick={() => handleTransition(course.id, 'publish')}
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        Publish
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleTransition(course.id, 'archive')}
                        className="rounded-lg border border-slate-700 px-3 py-1.5 font-medium text-slate-300 hover:bg-slate-800"
                      >
                        Archive
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleTransition(course.id, 'delete')}
                      className="rounded-lg border border-rose-500/30 px-3 py-1.5 font-medium text-rose-300 hover:bg-rose-500/10"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {selectedCourseId === course.id ? (
                  <div className="mt-5 space-y-4 border-t border-slate-800 pt-5">
                    <h4 className="text-sm font-semibold text-white">
                      Curriculum Lessons ({lessons.length})
                    </h4>
                    {lessons.length > 0 ? (
                      <ul className="space-y-2 text-sm">
                        {lessons.map((lesson) => (
                          <li
                            key={lesson.id}
                            className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2"
                          >
                            <span className="text-slate-200">
                              {lesson.orderIndex}. {lesson.title} ({lesson.contentType})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteLesson(lesson.id)}
                              className="text-xs text-rose-300 hover:text-rose-200"
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <form
                      onSubmit={handleAddLesson}
                      className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4 md:grid-cols-3"
                    >
                      <input
                        required
                        value={lessonTitle}
                        onChange={(e) => setLessonTitle(e.target.value)}
                        placeholder="New lesson title"
                        aria-label="New lesson title"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                      />
                      <select
                        value={lessonType}
                        onChange={(e) => setLessonType(e.target.value as LessonContentType)}
                        aria-label="Lesson content type"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                      >
                        <option value="TEXT">TEXT</option>
                        <option value="VIDEO">VIDEO</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        value={lessonDuration}
                        onChange={(e) => setLessonDuration(Number(e.target.value))}
                        aria-label="Duration seconds"
                        placeholder="Duration (sec)"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                      />
                      {lessonType === 'VIDEO' ? (
                        <input
                          value={lessonVideoUrl}
                          onChange={(e) => setLessonVideoUrl(e.target.value)}
                          placeholder="https://example.com/video.mp4"
                          aria-label="Video URL"
                          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white md:col-span-3"
                        />
                      ) : null}
                      <textarea
                        rows={2}
                        value={lessonText}
                        onChange={(e) => setLessonText(e.target.value)}
                        placeholder="Lesson reading notes or transcript..."
                        aria-label="Lesson text content"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white md:col-span-3"
                      />
                      <label className="flex items-center gap-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={lessonPreview}
                          onChange={(e) => setLessonPreview(e.target.checked)}
                        />
                        Free preview lesson
                      </label>
                      <div className="md:col-span-2 md:text-right">
                        <button
                          type="submit"
                          disabled={lessonBusy}
                          className="rounded-lg bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                        >
                          {lessonBusy ? 'Saving...' : 'Add Lesson'}
                        </button>
                      </div>
                    </form>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
