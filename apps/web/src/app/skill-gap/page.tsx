'use client';

import { FormEvent, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { CourseCard, type CourseCardData } from '@/components/CourseCard';
import { StatusAlert } from '@/components/StatusAlert';
import { analyzeSkillGap, ApiClientError, recordInteractionSafe } from '@/lib/api-client';
import type { SkillGapCourseItem, SkillGapResponse } from '@/types/lms';

const PRESET_ROLES: Array<{ label: string; targetRole: string; skills: string[] }> = [
  {
    label: 'Full-Stack TypeScript Engineer',
    targetRole: 'Full-Stack TypeScript Engineer',
    skills: ['typescript', 'react', 'nextjs', 'nestjs', 'postgresql'],
  },
  {
    label: 'Backend Systems & Search Engineer',
    targetRole: 'Backend Systems Engineer',
    skills: ['typescript', 'postgresql', 'redis', 'meilisearch', 'docker'],
  },
  {
    label: 'Python & Recommendation Engineer',
    targetRole: 'Machine Learning Engineer',
    skills: ['python', 'fastapi', 'sql', 'machine-learning'],
  },
];

export function normalizeSkillList(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned) {
      seen.add(cleaned);
    }
  }
  return Array.from(seen);
}

function toSkillGapCard(item: SkillGapCourseItem): CourseCardData {
  return {
    id: item.courseId,
    title: item.title,
    category: item.category,
    level: item.level,
    averageRating: item.averageRating,
    reason: item.reason,
    skills: item.coveredMissingSkills,
    score: item.score,
  };
}

export async function submitSkillGapAnalysis(input: {
  targetSkillsText: string;
  currentSkillsText?: string;
  targetRole?: string;
  limit?: number;
}): Promise<SkillGapResponse> {
  const targetSkills = normalizeSkillList(input.targetSkillsText);
  if (targetSkills.length === 0) {
    throw new Error('Enter at least one target skill (for example: typescript, postgresql).');
  }
  const currentSkills = normalizeSkillList(input.currentSkillsText ?? '');
  return analyzeSkillGap({
    targetSkills,
    currentSkills: currentSkills.length > 0 ? currentSkills : undefined,
    targetRole: input.targetRole?.trim() || undefined,
    limit: input.limit ?? 8,
  });
}

export function SkillGapResultsView({
  result,
  onSelectCourse,
}: {
  result: SkillGapResponse;
  onSelectCourse?: (courseId: string) => void;
}) {
  return (
    <section aria-label="Skill-gap results" className="space-y-8">
      <div className="grid gap-5 rounded-2xl border border-slate-800 bg-slate-900/75 p-6 md:grid-cols-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Target Skill Coverage
          </p>
          <p className="mt-2 text-3xl font-bold text-white">
            {Math.round(result.coveragePercent)}%
          </p>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-500 transition-all"
              style={{ width: `${Math.min(100, Math.round(result.coveragePercent))}%` }}
            />
          </div>
        </div>

        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Current Skills ({result.currentSkills.length})
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {result.currentSkills.length === 0 ? (
              <span className="text-xs text-slate-500">None specified</span>
            ) : (
              result.currentSkills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300"
                >
                  {skill}
                </span>
              ))
            )}
          </div>
        </div>

        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Missing Skills ({result.missingSkills.length})
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {result.missingSkills.length === 0 ? (
              <span className="text-xs text-emerald-300">All target skills covered!</span>
            ) : (
              result.missingSkills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300"
                >
                  {skill}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      <div>
        <h2 className="text-xl font-semibold text-white">Recommended Courses to Close Gaps</h2>
        {result.items.length === 0 ? (
          <p className="mt-3 rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            No published courses matched your remaining missing skills yet.
          </p>
        ) : (
          <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {result.items.map((item) => (
              <CourseCard key={item.courseId} course={toSkillGapCard(item)} onSelect={onSelectCourse} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function SkillGapPage() {
  const { user } = useAuth();
  const [targetRole, setTargetRole] = useState('');
  const [targetSkillsText, setTargetSkillsText] = useState('python, postgresql, fastapi');
  const [currentSkillsInput, setCurrentSkillsInput] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SkillGapResponse | null>(null);

  const defaultUserSkills = user?.userSkills?.map((us) => us.skill.slug).join(', ') ?? '';
  const currentSkillsText = currentSkillsInput ?? defaultUserSkills;

  const runAnalysis = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await submitSkillGapAnalysis({
        targetSkillsText,
        currentSkillsText,
        targetRole,
        limit: 8,
      });
      setResult(response);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to compute skill-gap recommendations right now.',
        );
      }
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runAnalysis();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-10 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-white">Skill-Gap Analyzer</h1>
        <p className="mt-1.5 text-sm text-slate-400">
          Compare your current skills against target competencies and discover ranked courses to
          close missing gaps.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6">
        <div className="mb-5">
          <p className="text-xs font-medium text-slate-400">Quick role presets:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESET_ROLES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setTargetRole(preset.targetRole);
                  setTargetSkillsText(preset.skills.join(', '));
                }}
                className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-200 hover:border-sky-400 hover:text-sky-300"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="skillgap-targets" className="block text-sm font-medium text-slate-200">
                Target skills (comma-separated slugs or names)
              </label>
              <input
                id="skillgap-targets"
                type="text"
                value={targetSkillsText}
                onChange={(e) => setTargetSkillsText(e.target.value)}
                placeholder="typescript, react, postgresql, docker"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="skillgap-current" className="block text-sm font-medium text-slate-200">
                Current skills (optional — defaults from your learner profile)
              </label>
              <input
                id="skillgap-current"
                type="text"
                value={currentSkillsText}
                onChange={(e) => setCurrentSkillsInput(e.target.value)}
                placeholder="html, css, sql"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="skillgap-role" className="block text-sm font-medium text-slate-200">
                Target role label (optional)
              </label>
              <input
                id="skillgap-role"
                type="text"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="e.g. Backend Engineer"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 md:w-auto"
              >
                {loading ? 'Analyzing...' : 'Analyze Skill Gaps'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {error ? <StatusAlert message={error} onRetry={runAnalysis} /> : null}

      {result ? (
        <SkillGapResultsView
          result={result}
          onSelectCourse={(courseId) => {
            if (user) {
              void recordInteractionSafe({
                eventType: 'RECOMMENDATION_CLICK',
                courseId,
                source: 'skill_gap',
              });
            }
          }}
        />
      ) : null}
    </div>
  );
}
