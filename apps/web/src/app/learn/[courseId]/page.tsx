'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { StatusAlert } from '@/components/StatusAlert';
import {
  ApiClientError,
  completeLesson,
  getCertificate,
  getCourseDetail,
  getEnrollmentProgress,
  getMyQuizAttempts,
  listCourseQuizzes,
  listMyEnrollments,
  submitQuizAttempt,
  updateWatchProgress,
} from '@/lib/api-client';
import type {
  CertificateSummary,
  CourseDetail,
  EnrollmentProgressResponse,
  EnrollmentSummary,
  QuizAttemptSummary,
  QuizSummary,
} from '@/types/lms';

export default function CoursePlayerPage() {
  const params = useParams<{ courseId: string }>();
  const courseId = params?.courseId ?? '';
  const { user, loading: authLoading } = useAuth();

  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [enrollment, setEnrollment] = useState<EnrollmentSummary | null>(null);
  const [progress, setProgress] = useState<EnrollmentProgressResponse | null>(null);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [attemptsByQuiz, setAttemptsByQuiz] = useState<Record<string, QuizAttemptSummary[]>>({});
  const [certificate, setCertificate] = useState<CertificateSummary | null>(null);

  const [selectedLessonId, setSelectedLessonId] = useState<string>('');
  const [answersByQuiz, setAnswersByQuiz] = useState<Record<string, Record<string, number>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    variant: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [busyLesson, setBusyLesson] = useState(false);
  const [busyQuizId, setBusyQuizId] = useState<string | null>(null);

  const fetchWorkspace = useCallback(async () => {
    if (!courseId || !user) return null;

    const [detail, myEnrollments] = await Promise.all([
      getCourseDetail(courseId),
      listMyEnrollments(1, 50),
    ]);

    const activeEnrollment =
      myEnrollments.data.find(
        (e) => e.courseId === courseId && (e.status === 'ACTIVE' || e.status === 'COMPLETED'),
      ) ?? null;

    let prog: EnrollmentProgressResponse | null = null;
    let courseQuizzes: QuizSummary[] = [];
    let cert: CertificateSummary | null = null;
    const mappedAttempts: Record<string, QuizAttemptSummary[]> = {};

    if (activeEnrollment) {
      [prog, courseQuizzes] = await Promise.all([
        getEnrollmentProgress(activeEnrollment.id),
        listCourseQuizzes(courseId).catch(() => [] as QuizSummary[]),
      ]);

      if (activeEnrollment.certificate) {
        cert = activeEnrollment.certificate;
      } else if (activeEnrollment.status === 'COMPLETED' || prog.progressPercent >= 100) {
        cert = await getCertificate(activeEnrollment.id).catch(() => null);
      }

      const attemptPairs = await Promise.all(
        courseQuizzes.map(async (quiz) => {
          const list = await getMyQuizAttempts(quiz.id).catch(() => [] as QuizAttemptSummary[]);
          return [quiz.id, list] as const;
        }),
      );
      for (const [qId, list] of attemptPairs) {
        mappedAttempts[qId] = list;
      }
    }

    return { detail, activeEnrollment, prog, courseQuizzes, cert, mappedAttempts };
  }, [courseId, user]);

  const retryWorkspace = useCallback(() => {
    if (!user) return;
    setLoading(true);
    setError(null);
    fetchWorkspace()
      .then((res) => {
        if (!res) return;
        setCourse(res.detail);
        setEnrollment(res.activeEnrollment);
        setProgress(res.prog);
        setQuizzes(res.courseQuizzes);
        setCertificate(res.cert);
        setAttemptsByQuiz(res.mappedAttempts);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load course workspace.');
      })
      .finally(() => setLoading(false));
  }, [user, fetchWorkspace]);

  useEffect(() => {
    if (authLoading || !user || !courseId) {
      return;
    }
    let active = true;
    fetchWorkspace()
      .then((res) => {
        if (!active || !res) return;
        setCourse(res.detail);
        setEnrollment(res.activeEnrollment);
        setProgress(res.prog);
        setQuizzes(res.courseQuizzes);
        setCertificate(res.cert);
        setAttemptsByQuiz(res.mappedAttempts);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load course workspace.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authLoading, user, courseId, fetchWorkspace]);

  const handleCompleteLesson = async (lessonId: string) => {
    setBusyLesson(true);
    setStatusMessage(null);
    try {
      const result = await completeLesson(lessonId);
      setStatusMessage({
        variant: 'success',
        message: result.courseCompleted
          ? `Course completed (${Math.round(result.progressPercent)}%)! Certificate unlocked.`
          : `Lesson marked complete. Course progress is now ${Math.round(result.progressPercent)}%.`,
      });
      if (result.certificate) {
        setCertificate(result.certificate);
      }
      if (enrollment) {
        const refreshed = await getEnrollmentProgress(enrollment.id);
        setProgress(refreshed);
      }
    } catch (err) {
      setStatusMessage({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update lesson completion.',
      });
    } finally {
      setBusyLesson(false);
    }
  };

  const handleWatchSave = async (lessonId: string, durationSeconds: number) => {
    setBusyLesson(true);
    setStatusMessage(null);
    try {
      await updateWatchProgress(lessonId, Math.max(30, Math.round(durationSeconds / 2)));
      setStatusMessage({ variant: 'info', message: 'Saved lesson watch progress.' });
    } catch (err) {
      setStatusMessage({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Unable to save watch progress.',
      });
    } finally {
      setBusyLesson(false);
    }
  };

  const handleQuizSubmit = async (e: FormEvent, quiz: QuizSummary) => {
    e.preventDefault();
    const chosen = answersByQuiz[quiz.id] ?? {};
    if (Object.keys(chosen).length < quiz.questions.length) {
      setStatusMessage({
        variant: 'error',
        message: 'Please answer every question before submitting the quiz.',
      });
      return;
    }

    setBusyQuizId(quiz.id);
    setStatusMessage(null);
    try {
      const res = await submitQuizAttempt(quiz.id, chosen);
      setAttemptsByQuiz((prev) => ({
        ...prev,
        [quiz.id]: [res.attempt, ...(prev[quiz.id] ?? [])],
      }));
      if (res.certificate) {
        setCertificate(res.certificate);
      }
      const scorePercent = res.attempt.scorePercent;
      const passed = res.attempt.passed;
      setStatusMessage({
        variant: passed ? 'success' : 'info',
        message: `Quiz submitted: ${Math.round(scorePercent)}% (${passed ? 'Passed' : 'Did not meet pass threshold'}).`,
      });
      if (enrollment) {
        const refreshed = await getEnrollmentProgress(enrollment.id);
        setProgress(refreshed);
      }
    } catch (err) {
      setStatusMessage({
        variant: 'error',
        message: err instanceof ApiClientError ? err.message : 'Quiz submission failed.',
      });
    } finally {
      setBusyQuizId(null);
    }
  };

  const handleIssueCertificate = async () => {
    if (!enrollment) return;
    setStatusMessage(null);
    try {
      const cert = await getCertificate(enrollment.id);
      setCertificate(cert);
      setStatusMessage({
        variant: 'success',
        message: `Certificate #${cert.certificateCode} verified.`,
      });
    } catch (err) {
      setStatusMessage({
        variant: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Complete all lessons and required quizzes to earn your certificate.',
      });
    }
  };

  if (authLoading || (Boolean(user) && loading)) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 text-sm text-slate-400">
        Loading learning workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <StatusAlert variant="info" message="Sign in to access your enrolled course lessons." />
        <Link href="/login" className="inline-block font-semibold text-sky-400">
          Go to Sign in →
        </Link>
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <StatusAlert message={error ?? 'Course not found.'} onRetry={retryWorkspace} />
      </div>
    );
  }

  if (!enrollment) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-12">
        <StatusAlert
          variant="info"
          title="Enrollment required"
          message="You are not actively enrolled in this course yet."
        />
        <Link
          href={`/courses/${course.id}`}
          className="inline-block rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950"
        >
          View Course & Enroll
        </Link>
      </div>
    );
  }

  const activeLesson =
    course.lessons.find((l) => l.id === selectedLessonId) ?? course.lessons[0] ?? null;
  const lessonStatusMap = new Map(
    (progress?.lessons ?? []).map((entry) => [entry.lessonId, entry.completed]),
  );

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <Link href={`/courses/${course.id}`} className="text-xs font-medium text-sky-400">
            ← Course Details
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-white">{course.title}</h1>
        </div>
        <div className="min-w-52">
          <div className="flex justify-between text-xs text-slate-300">
            <span>Progress</span>
            <span className="font-semibold">
              {Math.round(progress?.progressPercent ?? enrollment.progressPercent)}%
            </span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{
                width: `${Math.min(100, Math.round(progress?.progressPercent ?? enrollment.progressPercent))}%`,
              }}
            />
          </div>
        </div>
      </div>

      {statusMessage ? (
        <StatusAlert variant={statusMessage.variant} message={statusMessage.message} />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <aside className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="text-sm font-semibold text-white">Lessons ({course.lessons.length})</h2>
          <ul className="mt-3 space-y-1.5">
            {course.lessons.map((lesson) => {
              const isCompleted = lessonStatusMap.get(lesson.id) ?? false;
              const isSelected = activeLesson?.id === lesson.id;
              return (
                <li key={lesson.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedLessonId(lesson.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition ${
                      isSelected
                        ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">
                      {lesson.orderIndex}. {lesson.title}
                    </span>
                    <span
                      className={`ml-2 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        isCompleted
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isCompleted ? 'Done' : lesson.contentType}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className="space-y-6 lg:col-span-2">
          {activeLesson ? (
            <div className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-semibold text-white">{activeLesson.title}</h2>
                <span className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-300">
                  {activeLesson.contentType}
                </span>
              </div>

              {activeLesson.contentType === 'VIDEO' && activeLesson.videoUrl ? (
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4">
                  <p className="text-xs font-medium text-slate-400">Video resource</p>
                  {(() => {
                    const isPlaceholder = activeLesson.videoUrl.includes('cdn.example.local');
                    const topic = `${course?.title ?? ''} ${activeLesson.title} ${activeLesson.videoUrl}`.toLowerCase();
                    let youtubeId: string | null = null;
                    if (isPlaceholder) {
                      if (topic.includes('scikit') || topic.includes('recommend') || topic.includes('machine learning')) {
                        youtubeId = '0B5eIE_1vpU'; // Scikit-Learn Crash Course
                      } else if (topic.includes('next') || topic.includes('react')) {
                        youtubeId = 'wm5gMKuwSYk'; // Next.js Full Course
                      } else if (topic.includes('docker') || topic.includes('container')) {
                        youtubeId = 'fqMOX6JJhGo'; // Docker Tutorial
                      } else if (topic.includes('nest') || topic.includes('node') || topic.includes('typescript')) {
                        youtubeId = '2n3xS89YOAI'; // NestJS Course
                      } else if (topic.includes('python') || topic.includes('fastapi')) {
                        youtubeId = '7t2alSnE2-I'; // FastAPI Course
                      } else if (topic.includes('sql') || topic.includes('postgres') || topic.includes('database')) {
                        youtubeId = 'qw--VYLpxG4'; // PostgreSQL Tutorial
                      } else {
                        youtubeId = '0B5eIE_1vpU'; // Default tech/ML overview
                      }
                    }

                    if (youtubeId) {
                      const embedUrl = `https://www.youtube.com/embed/${youtubeId}`;
                      return (
                        <>
                          <iframe
                            key={embedUrl}
                            src={embedUrl}
                            title={activeLesson.title}
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                            className="aspect-video w-full rounded-lg border border-slate-800 bg-black"
                          />
                          <a
                            href={`https://www.youtube.com/watch?v=${youtubeId}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-block break-all text-xs font-medium text-sky-400 hover:underline"
                          >
                            Open video on YouTube
                          </a>
                        </>
                      );
                    }

                    return (
                      <>
                        <video
                          key={activeLesson.videoUrl}
                          controls
                          preload="metadata"
                          className="aspect-video w-full rounded-lg border border-slate-800 bg-black"
                          src={activeLesson.videoUrl}
                        />
                        <a
                          href={activeLesson.videoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block break-all text-xs font-medium text-sky-400 hover:underline"
                        >
                          Open video in new tab
                        </a>
                      </>
                    );
                  })()}
                </div>
              ) : null}

              {activeLesson.textContent ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 text-sm leading-relaxed whitespace-pre-line text-slate-200">
                  {activeLesson.textContent}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  disabled={busyLesson}
                  onClick={() => handleCompleteLesson(activeLesson.id)}
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {lessonStatusMap.get(activeLesson.id) ? 'Completed ✓' : 'Mark Lesson Complete'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const win = window.open('', '_blank', 'width=900,height=650');
                    if (!win) return;
                    const courseTitle = course?.title ?? 'Completed Course';
                    const learnerName = user?.name ?? 'Learner';
                    const dateStr = new Date().toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    });
                    win.document.write(`<!doctype html>
<html>
<head>
  <title>Certificate - ${courseTitle}</title>
  <style>
    body { font-family: Georgia, serif; background: #f8fafc; margin: 0; padding: 40px; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
    .cert { background: #fff; border: 12px double #0f172a; padding: 60px 70px; max-width: 760px; width: 100%; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,0.08); }
    .brand { font-family: system-ui, sans-serif; font-size: 14px; letter-spacing: 3px; text-transform: uppercase; color: #0284c7; font-weight: 700; margin-bottom: 16px; }
    h1 { font-size: 40px; margin: 0 0 12px; color: #0f172a; }
    .sub { font-size: 16px; color: #475569; margin-bottom: 28px; }
    .name { font-size: 32px; font-weight: bold; color: #0f172a; border-bottom: 2px solid #cbd5e1; display: inline-block; padding: 0 24px 8px; margin-bottom: 24px; }
    .course { font-size: 22px; font-weight: 600; color: #0369a1; margin: 12px 0 32px; }
    .meta { font-family: system-ui, sans-serif; font-size: 13px; color: #64748b; margin-top: 24px; }
    @media print { body { background: #fff; padding: 0; } .cert { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="cert">
    <div class="brand">SkillForge LMS</div>
    <h1>Certificate of Completion</h1>
    <div class="sub">This certifies that</div>
    <div class="name">${learnerName}</div>
    <div class="sub">has successfully completed the course</div>
    <div class="course">${courseTitle}</div>
    <div class="meta">Issued on ${dateStr}</div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
                    win.document.close();
                  }}
                  className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-sm font-semibold text-sky-300 hover:bg-sky-500/20"
                >
                  Sample Certificate (PDF)
                </button>
                {activeLesson.contentType === 'VIDEO' ? (
                  <button
                    type="button"
                    disabled={busyLesson}
                    onClick={() => handleWatchSave(activeLesson.id, activeLesson.durationSeconds)}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
                  >
                    Save Watch Progress
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
              No lessons available in this course yet.
            </p>
          )}

          {quizzes.length > 0 ? (
            <div className="space-y-4">
              <h2 className="text-xl font-semibold text-white">Quizzes</h2>
              {quizzes.map((quiz) => {
                const priorAttempts = attemptsByQuiz[quiz.id] ?? [];
                return (
                  <form
                    key={quiz.id}
                    onSubmit={(e) => handleQuizSubmit(e, quiz)}
                    className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/75 p-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-lg font-semibold text-white">{quiz.title}</h3>
                        {quiz.description ? (
                          <p className="text-xs text-slate-400">{quiz.description}</p>
                        ) : null}
                      </div>
                      <span className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-300">
                        Pass threshold: {quiz.passThreshold}%
                      </span>
                    </div>

                    {quiz.questions.map((question, qIdx) => (
                      <fieldset
                        key={question.id}
                        className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-4"
                      >
                        <legend className="text-sm font-medium text-white">
                          Q{qIdx + 1}. {question.prompt}
                        </legend>
                        <div className="space-y-2 pt-1">
                          {question.options.map((option, optIdx) => (
                            <label
                              key={`${question.id}-${optIdx}`}
                              className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-300"
                            >
                              <input
                                type="radio"
                                name={`quiz-${quiz.id}-q-${question.id}`}
                                checked={(answersByQuiz[quiz.id]?.[question.id] ?? -1) === optIdx}
                                onChange={() =>
                                  setAnswersByQuiz((prev) => ({
                                    ...prev,
                                    [quiz.id]: {
                                      ...(prev[quiz.id] ?? {}),
                                      [question.id]: optIdx,
                                    },
                                  }))
                                }
                                className="accent-sky-400"
                              />
                              <span>{option}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))}

                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <button
                        type="submit"
                        disabled={busyQuizId === quiz.id}
                        className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
                      >
                        {busyQuizId === quiz.id ? 'Grading...' : 'Submit Quiz'}
                      </button>

                      {priorAttempts.length > 0 ? (
                        <p className="text-xs text-slate-400">
                          Latest attempt: {Math.round(priorAttempts[0].scorePercent)}% (
                          {priorAttempts[0].passed ? 'Passed' : 'Not passed'}) ·{' '}
                          {priorAttempts.length} attempt(s)
                        </p>
                      ) : null}
                    </div>
                  </form>
                );
              })}
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-6">
            <h2 className="text-lg font-semibold text-white">Completion Certificate</h2>
            {certificate ? (
              <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
                <p className="font-semibold">Certificate Issued</p>
                <p className="mt-1">Certificate ID: {certificate.certificateCode}</p>
                <p className="text-xs opacity-80">
                  Issued: {new Date(certificate.issuedAt).toLocaleDateString()}
                </p>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400">
                <p>Complete 100% of lessons and pass required quizzes to unlock your certificate.</p>
                <button
                  type="button"
                  onClick={handleIssueCertificate}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  Check / Claim Certificate
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
