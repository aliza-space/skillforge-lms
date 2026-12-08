'use client';

import Image from 'next/image';
import Link from 'next/link';
import React from 'react';

export interface CourseCardData {
  id: string;
  title: string;
  subtitle?: string | null;
  category: string;
  level: string;
  thumbnailUrl?: string | null;
  instructorName?: string | null;
  averageRating?: number;
  ratingsCount?: number;
  enrollmentsCount?: number;
  estimatedMinutes?: number;
  lessonsCount?: number;
  reason?: string;
  skills?: string[];
  score?: number;
}

export interface CourseCardProps {
  course: CourseCardData;
  onSelect?: (courseId: string) => void;
  actionSlot?: React.ReactNode;
}

export function CourseCard({ course, onSelect, actionSlot }: CourseCardProps) {
  const hasRating = typeof course.ratingsCount === 'number' && course.ratingsCount > 0;
  const ratingLabel = hasRating
    ? `${(course.averageRating ?? 0).toFixed(1)} (${course.ratingsCount})`
    : 'New';

  return (
    <article className="flex h-full flex-col justify-between overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 shadow-sm transition hover:border-slate-700 hover:bg-slate-900">
      <div>
        {course.thumbnailUrl && !course.thumbnailUrl.includes('cdn.example.local') ? (
          <div className="relative aspect-video w-full overflow-hidden border-b border-slate-800 bg-slate-950">
            <Image
              src={course.thumbnailUrl}
              alt={`${course.title} thumbnail`}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
              className="object-cover"
            />
          </div>
        ) : (
          <div className="flex aspect-video w-full flex-col justify-between border-b border-slate-800 bg-gradient-to-br from-sky-950 via-slate-900 to-indigo-950 p-5">
            <span className="w-fit rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-sky-300 uppercase">
              {course.category}
            </span>
            <p className="line-clamp-2 text-lg font-bold leading-snug text-slate-100">
              {course.title}
            </p>
          </div>
        )}

        <div className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="rounded-md bg-sky-500/10 px-2 py-0.5 font-medium text-sky-300 ring-1 ring-sky-500/20">
              {course.category}
            </span>
            <span className="rounded-md bg-slate-800 px-2 py-0.5 font-medium text-slate-300">
              {course.level}
            </span>
          </div>

          <h3 className="mt-3 text-base font-semibold leading-snug text-white">
            <Link
              href={`/courses/${course.id}`}
              onClick={() => onSelect?.(course.id)}
              className="hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {course.title}
            </Link>
          </h3>

          {course.subtitle ? (
            <p className="mt-1.5 line-clamp-2 text-sm text-slate-400">{course.subtitle}</p>
          ) : null}

          {course.instructorName ? (
            <p className="mt-2 text-xs text-slate-400">Instructor: {course.instructorName}</p>
          ) : null}

          {course.reason ? (
            <p className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200">
              {course.reason}
            </p>
          ) : null}

          {course.skills && course.skills.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Course skills">
              {course.skills.slice(0, 4).map((skill) => (
                <span
                  key={skill}
                  className="rounded bg-slate-800/90 px-2 py-0.5 text-xs text-slate-300"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="border-t border-slate-800/80 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <span aria-label={`Rating ${ratingLabel}`}>
              <span className="text-amber-400" aria-hidden="true">
                ★
              </span>{' '}
              {ratingLabel}
            </span>
            {typeof course.enrollmentsCount === 'number' ? (
              <span>{course.enrollmentsCount} enrolled</span>
            ) : null}
            {typeof course.estimatedMinutes === 'number' && course.estimatedMinutes > 0 ? (
              <span>{course.estimatedMinutes} min</span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {actionSlot}
            <Link
              href={`/courses/${course.id}`}
              onClick={() => onSelect?.(course.id)}
              className="font-semibold text-sky-400 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              View course →
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
