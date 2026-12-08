import type {
  AdminOverviewAnalyticsResponse,
  AuthResponse,
  AuthUser,
  CertificateSummary,
  CompleteLessonResponse,
  CourseAnalyticsResponse,
  CourseDetail,
  CourseLevel,
  CourseRatingItem,
  CourseSearchResponse,
  CourseStatus,
  CourseSummary,
  EnrollmentProgressResponse,
  EnrollmentSummary,
  LearnerAnalyticsResponse,
  LessonContentType,
  LessonItem,
  PaginatedResponse,
  QuizAttemptResult,
  QuizAttemptSummary,
  QuizSummary,
  RecommendationListResponse,
  SearchOutboxStatsResponse,
  SkillGapResponse,
  UserRole,
  WishlistItem,
} from '@/types/lms';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RawErrorPayload {
  message?: string | string[];
  code?: string;
  error?: string;
  details?: unknown;
}

function buildQuery(params: Record<string, string | number | boolean | string[] | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item.trim()) {
          sp.append(key, item.trim());
        }
      }
    } else {
      sp.set(key, String(value));
    }
  }
  const serialized = sp.toString();
  return serialized ? `?${serialized}` : '';
}

async function parseJsonSafe<T>(response: Response): Promise<T | null> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function bffFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const normalizedPath = path.startsWith('/api/') ? path : `/api/${path.replace(/^\/+/, '')}`;
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(normalizedPath, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Network error communicating with BFF server';
    throw new ApiClientError(0, message, 'NETWORK_ERROR');
  }

  const payload = await parseJsonSafe<T & RawErrorPayload>(response);

  if (!response.ok) {
    const rawMsg = payload?.message;
    const message = Array.isArray(rawMsg)
      ? rawMsg.join('; ')
      : typeof rawMsg === 'string' && rawMsg.trim()
        ? rawMsg
        : payload?.error || `Request failed (${response.status})`;
    throw new ApiClientError(response.status, message, payload?.code, payload?.details);
  }

  return (payload ?? ({} as T)) as T;
}

/* ---------- Authentication ---------- */

export function login(input: { email: string; password: string }): Promise<AuthResponse> {
  return bffFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function register(input: {
  name: string;
  email: string;
  password: string;
  role?: Exclude<UserRole, 'ADMIN'>;
  instructorInviteCode?: string;
}): Promise<AuthResponse> {
  return bffFetch<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function logout(): Promise<{ success: boolean }> {
  return bffFetch<{ success: boolean }>('/api/auth/logout', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function getMe(): Promise<AuthUser> {
  const payload = await bffFetch<{ user?: AuthUser } & AuthUser>('/api/auth/me', {
    method: 'GET',
    cache: 'no-store',
  });
  return payload.user ?? payload;
}

/* ---------- Search & Course Catalog ---------- */

export interface SearchCoursesParams {
  q?: string;
  category?: string;
  level?: CourseLevel;
  skills?: string[];
  minRating?: number;
  sort?: 'relevance' | 'newest' | 'rating';
  page?: number;
  limit?: number;
}

export function searchCourses(params: SearchCoursesParams = {}): Promise<CourseSearchResponse> {
  const qs = buildQuery({
    q: params.q,
    category: params.category,
    level: params.level,
    skills: params.skills,
    minRating: params.minRating,
    sort: params.sort,
    page: params.page ?? 1,
    limit: params.limit ?? 12,
  });
  return bffFetch<CourseSearchResponse>(`/api/search/courses${qs}`, { cache: 'no-store' });
}

export function listPublishedCourses(params: {
  category?: string;
  level?: CourseLevel;
  page?: number;
  limit?: number;
} = {}): Promise<PaginatedResponse<CourseSummary>> {
  const qs = buildQuery({
    category: params.category,
    level: params.level,
    page: params.page ?? 1,
    limit: params.limit ?? 12,
  });
  return bffFetch<PaginatedResponse<CourseSummary>>(`/api/courses${qs}`, { cache: 'no-store' });
}

export function getCourseDetail(courseId: string): Promise<CourseDetail> {
  return bffFetch<CourseDetail>(`/api/courses/${encodeURIComponent(courseId)}`, {
    cache: 'no-store',
  });
}

/* ---------- Instructor Course & Lesson Management ---------- */

export function listManagedCourses(params: {
  status?: CourseStatus;
  page?: number;
  limit?: number;
} = {}): Promise<PaginatedResponse<CourseSummary>> {
  const qs = buildQuery({
    status: params.status,
    page: params.page ?? 1,
    limit: params.limit ?? 20,
  });
  return bffFetch<PaginatedResponse<CourseSummary>>(`/api/courses/manage${qs}`, {
    cache: 'no-store',
  });
}

export function createCourse(input: {
  title: string;
  subtitle?: string;
  description: string;
  category: string;
  level: CourseLevel;
  language?: string;
  thumbnailUrl?: string;
  estimatedMinutes?: number;
  tags?: string[];
  skillSlugs?: string[];
}): Promise<CourseSummary> {
  return bffFetch<CourseSummary>('/api/courses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateCourse(
  courseId: string,
  input: Partial<{
    title: string;
    subtitle: string;
    description: string;
    category: string;
    level: CourseLevel;
    thumbnailUrl: string;
    estimatedMinutes: number;
    tags: string[];
    skillSlugs: string[];
  }>,
): Promise<CourseSummary> {
  return bffFetch<CourseSummary>(`/api/courses/${encodeURIComponent(courseId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function publishCourse(courseId: string): Promise<CourseSummary> {
  return bffFetch<CourseSummary>(`/api/courses/${encodeURIComponent(courseId)}/publish`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function archiveCourse(courseId: string): Promise<CourseSummary> {
  return bffFetch<CourseSummary>(`/api/courses/${encodeURIComponent(courseId)}/archive`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function deleteCourse(courseId: string): Promise<{ deleted: boolean }> {
  return bffFetch<{ deleted: boolean }>(`/api/courses/${encodeURIComponent(courseId)}`, {
    method: 'DELETE',
  });
}

export function listCourseLessons(courseId: string): Promise<LessonItem[]> {
  return bffFetch<LessonItem[]>(`/api/lessons/course/${encodeURIComponent(courseId)}`, {
    cache: 'no-store',
  });
}

export function createLesson(input: {
  courseId: string;
  title: string;
  contentType: LessonContentType;
  videoUrl?: string;
  textContent?: string;
  durationSeconds?: number;
  orderIndex?: number;
  isPreview?: boolean;
}): Promise<LessonItem> {
  return bffFetch<LessonItem>('/api/lessons', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function deleteLesson(lessonId: string): Promise<{ deleted: boolean }> {
  return bffFetch<{ deleted: boolean }>(`/api/lessons/${encodeURIComponent(lessonId)}`, {
    method: 'DELETE',
  });
}

/* ---------- Enrollments, Progress, Quizzes, Certificates ---------- */

export function enrollInCourse(courseId: string): Promise<EnrollmentSummary> {
  return bffFetch<EnrollmentSummary>('/api/enrollments', {
    method: 'POST',
    body: JSON.stringify({ courseId }),
  });
}

export function listMyEnrollments(page = 1, limit = 20): Promise<PaginatedResponse<EnrollmentSummary>> {
  const qs = buildQuery({ page, limit });
  return bffFetch<PaginatedResponse<EnrollmentSummary>>(`/api/enrollments/me${qs}`, {
    cache: 'no-store',
  });
}

export function dropEnrollment(enrollmentId: string): Promise<EnrollmentSummary> {
  return bffFetch<EnrollmentSummary>(`/api/enrollments/${encodeURIComponent(enrollmentId)}`, {
    method: 'DELETE',
  });
}

export function getCertificate(enrollmentId: string): Promise<CertificateSummary> {
  return bffFetch<CertificateSummary>(
    `/api/enrollments/${encodeURIComponent(enrollmentId)}/certificate`,
    { cache: 'no-store' },
  );
}

export function getEnrollmentProgress(enrollmentId: string): Promise<EnrollmentProgressResponse> {
  return bffFetch<EnrollmentProgressResponse>(
    `/api/progress/enrollment/${encodeURIComponent(enrollmentId)}`,
    { cache: 'no-store' },
  );
}

export function completeLesson(lessonId: string): Promise<CompleteLessonResponse> {
  return bffFetch<CompleteLessonResponse>(
    `/api/progress/lessons/${encodeURIComponent(lessonId)}/complete`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export function updateWatchProgress(
  lessonId: string,
  watchedSeconds: number,
): Promise<{ secondsWatched?: number; watchedSeconds?: number }> {
  return bffFetch<{ secondsWatched?: number; watchedSeconds?: number }>(
    `/api/progress/lessons/${encodeURIComponent(lessonId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ secondsWatched: watchedSeconds, lastPositionSeconds: watchedSeconds }),
    },
  );
}

export function listCourseQuizzes(courseId: string): Promise<QuizSummary[]> {
  return bffFetch<QuizSummary[]>(`/api/quizzes/course/${encodeURIComponent(courseId)}`, {
    cache: 'no-store',
  });
}

export function createQuiz(input: {
  courseId: string;
  lessonId?: string;
  title: string;
  description?: string;
  passThreshold?: number;
  maxAttempts?: number;
  isRequired?: boolean;
  questions: Array<{
    id: string;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    points?: number;
  }>;
}): Promise<QuizSummary> {
  return bffFetch<QuizSummary>('/api/quizzes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function submitQuizAttempt(
  quizId: string,
  answers: Record<string, number>,
): Promise<QuizAttemptResult> {
  return bffFetch<QuizAttemptResult>(`/api/quizzes/${encodeURIComponent(quizId)}/attempts`, {
    method: 'POST',
    body: JSON.stringify({ answers }),
  });
}

export function getMyQuizAttempts(quizId: string): Promise<QuizAttemptSummary[]> {
  return bffFetch<QuizAttemptSummary[]>(
    `/api/quizzes/${encodeURIComponent(quizId)}/attempts/me`,
    { cache: 'no-store' },
  );
}

/* ---------- Wishlist, Ratings & Telemetry ---------- */

export function listCourseRatings(
  courseId: string,
  page = 1,
  limit = 10,
): Promise<PaginatedResponse<CourseRatingItem>> {
  const qs = buildQuery({ page, limit });
  return bffFetch<PaginatedResponse<CourseRatingItem>>(
    `/api/courses/${encodeURIComponent(courseId)}/ratings${qs}`,
    { cache: 'no-store' },
  );
}

export function upsertCourseRating(
  courseId: string,
  input: { stars: number; comment?: string },
): Promise<CourseRatingItem> {
  return bffFetch<CourseRatingItem>(`/api/courses/${encodeURIComponent(courseId)}/ratings`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function listMyWishlist(page = 1, limit = 20): Promise<PaginatedResponse<WishlistItem>> {
  const qs = buildQuery({ page, limit });
  return bffFetch<PaginatedResponse<WishlistItem>>(`/api/courses/wishlist/me${qs}`, {
    cache: 'no-store',
  });
}

export function addToWishlist(courseId: string): Promise<{ id: string; courseId: string }> {
  return bffFetch<{ id: string; courseId: string }>(
    `/api/courses/${encodeURIComponent(courseId)}/wishlist`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export function removeFromWishlist(
  courseId: string,
): Promise<{ removed: boolean; courseId: string }> {
  return bffFetch<{ removed: boolean; courseId: string }>(
    `/api/courses/${encodeURIComponent(courseId)}/wishlist`,
    { method: 'DELETE' },
  );
}

export async function recordInteractionSafe(input: {
  eventType:
    | 'COURSE_VIEW'
    | 'SEARCH'
    | 'RECOMMENDATION_IMPRESSION'
    | 'RECOMMENDATION_CLICK';
  courseId?: string;
  source?: string;
  clientEventId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await bffFetch<unknown>('/api/interactions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch {
    // Non-blocking telemetry: ignore client/rate-limit errors gracefully.
  }
}

/* ---------- Recommendations ---------- */

export function getUserRecommendations(params: {
  limit?: number;
  excludeEnrolled?: boolean;
} = {}): Promise<RecommendationListResponse> {
  const qs = buildQuery({
    limit: params.limit ?? 8,
    exclude_enrolled: params.excludeEnrolled ?? true,
  });
  return bffFetch<RecommendationListResponse>(`/api/recommend/user${qs}`, {
    cache: 'no-store',
  });
}

export function getSimilarCourses(
  courseId: string,
  limit = 6,
): Promise<RecommendationListResponse> {
  const qs = buildQuery({ course_id: courseId, limit });
  return bffFetch<RecommendationListResponse>(`/api/recommend/similar${qs}`, {
    cache: 'no-store',
  });
}

export function getTrendingCourses(limit = 8): Promise<RecommendationListResponse> {
  const qs = buildQuery({ limit });
  return bffFetch<RecommendationListResponse>(`/api/recommend/trending${qs}`, {
    cache: 'no-store',
  });
}

export function analyzeSkillGap(input: {
  targetSkills: string[];
  currentSkills?: string[];
  targetRole?: string;
  limit?: number;
}): Promise<SkillGapResponse> {
  return bffFetch<SkillGapResponse>('/api/recommend/skillgap', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/* ---------- Analytics & Admin Search Ops ---------- */

export function getLearnerAnalytics(params: {
  from?: string;
  to?: string;
} = {}): Promise<LearnerAnalyticsResponse> {
  const qs = buildQuery({ from: params.from, to: params.to });
  return bffFetch<LearnerAnalyticsResponse>(`/api/analytics/learner/me${qs}`, {
    cache: 'no-store',
  });
}

export function getCourseAnalytics(
  courseId: string,
  params: { from?: string; to?: string } = {},
): Promise<CourseAnalyticsResponse> {
  const qs = buildQuery({ from: params.from, to: params.to });
  return bffFetch<CourseAnalyticsResponse>(
    `/api/analytics/courses/${encodeURIComponent(courseId)}${qs}`,
    { cache: 'no-store' },
  );
}

export function getAdminOverviewAnalytics(params: {
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
} = {}): Promise<AdminOverviewAnalyticsResponse> {
  const qs = buildQuery({
    from: params.from,
    to: params.to,
    page: params.page ?? 1,
    limit: params.limit ?? 10,
  });
  return bffFetch<AdminOverviewAnalyticsResponse>(`/api/analytics/overview${qs}`, {
    cache: 'no-store',
  });
}

export function getSearchOutboxStats(): Promise<SearchOutboxStatsResponse> {
  return bffFetch<SearchOutboxStatsResponse>('/api/search/outbox/stats', {
    cache: 'no-store',
  });
}

export function triggerSearchReindex(): Promise<{
  indexedCount: number;
  deletedNonPublishedCount: number;
  durationMs: number;
}> {
  return bffFetch('/api/search/reindex', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function triggerSearchRecover(): Promise<{
  recoveredCount: number;
  failedCount: number;
}> {
  return bffFetch('/api/search/recover', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
