export type UserRole = 'STUDENT' | 'INSTRUCTOR' | 'ADMIN';
export type CourseLevel = 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
export type CourseStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type LessonContentType = 'VIDEO' | 'TEXT';
export type EnrollmentStatus = 'ACTIVE' | 'COMPLETED' | 'DROPPED';

export interface UserSkillSummary {
  id: string;
  proficiencyLevel: CourseLevel;
  source: string;
  skill: {
    id: string;
    name: string;
    slug: string;
    category: string;
  };
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  bio?: string | null;
  avatarUrl?: string | null;
  isActive?: boolean;
  userSkills?: UserSkillSummary[];
}

export interface AuthResponse {
  user: AuthUser;
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface CourseSkillEntry {
  weight: number;
  targetLevel: CourseLevel;
  skill: {
    id: string;
    name: string;
    slug: string;
    category: string;
  };
}

export interface CourseInstructorSummary {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface CourseSummary {
  id: string;
  title: string;
  subtitle?: string | null;
  slug: string;
  description: string;
  category: string;
  level: CourseLevel;
  language: string;
  thumbnailUrl?: string | null;
  estimatedMinutes: number;
  status: CourseStatus;
  tags: string[];
  averageRating: number;
  ratingsCount: number;
  enrollmentsCount: number;
  viewsCount: number;
  instructor: CourseInstructorSummary;
  courseSkills?: CourseSkillEntry[];
  _count?: {
    lessons: number;
  };
}

export interface SearchCourseItem {
  id: string;
  title: string;
  subtitle?: string | null;
  slug: string;
  description: string;
  category: string;
  level: CourseLevel;
  language: string;
  thumbnailUrl?: string | null;
  estimatedMinutes: number;
  tags: string[];
  skillSlugs: string[];
  skillNames: string[];
  instructor: {
    id: string;
    name: string;
  };
  averageRating: number;
  ratingsCount: number;
  enrollmentsCount: number;
  lessonsCount: number;
}

export interface CourseSearchResponse extends PaginatedResponse<SearchCourseItem> {
  facets: Record<string, Record<string, number>>;
}

export interface LessonItem {
  id: string;
  courseId?: string;
  title: string;
  contentType: LessonContentType;
  videoUrl?: string | null;
  textContent?: string | null;
  durationSeconds: number;
  orderIndex: number;
  isPreview: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CourseDetail extends CourseSummary {
  lessons: LessonItem[];
}

export interface CertificateSummary {
  id: string;
  enrollmentId: string;
  userId: string;
  courseId: string;
  certificateCode: string;
  verificationUrl?: string | null;
  issuedAt: string;
}

export interface EnrollmentSummary {
  id: string;
  userId: string;
  courseId: string;
  status: EnrollmentStatus;
  progressPercent: number;
  startedAt: string;
  completedAt?: string | null;
  course: {
    id: string;
    title: string;
    slug: string;
    thumbnailUrl?: string | null;
    level: CourseLevel;
    category: string;
    instructor: {
      id: string;
      name: string;
    };
  };
  certificate?: CertificateSummary | null;
}

export interface LessonProgressRecord {
  id: string;
  lessonId: string;
  completed: boolean;
  completedAt?: string | null;
  watchedSeconds: number;
}

export interface EnrollmentProgressResponse {
  enrollmentId: string;
  progressPercent: number;
  status: EnrollmentStatus;
  totalLessons: number;
  completedLessons: number;
  lessons: Array<{
    lessonId: string;
    title: string;
    orderIndex: number;
    contentType: LessonContentType;
    durationSeconds: number;
    completed: boolean;
    watchedSeconds: number;
    completedAt?: string | null;
  }>;
}

export interface CompleteLessonResponse {
  progress: LessonProgressRecord;
  enrollmentId: string;
  progressPercent: number;
  courseCompleted: boolean;
  certificate: CertificateSummary | null;
}

export interface SanitizedQuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  points: number;
  correctOptionIndex?: number;
}

export interface QuizSummary {
  id: string;
  courseId: string;
  lessonId?: string | null;
  title: string;
  description?: string | null;
  questions: SanitizedQuizQuestion[];
  passThreshold: number;
  maxAttempts?: number | null;
  isRequired: boolean;
}

export interface QuizAttemptSummary {
  id: string;
  quizId: string;
  userId: string;
  scorePercent: number;
  passed: boolean;
  answers: Record<string, number>;
  attemptedAt: string;
}

export interface QuizAttemptResult {
  attempt: QuizAttemptSummary;
  passThreshold?: number;
  courseCompleted?: boolean;
  certificate?: CertificateSummary | null;
}

export interface CourseRatingItem {
  id: string;
  userId: string;
  courseId: string;
  stars: number;
  comment?: string | null;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    name: string;
    avatarUrl?: string | null;
  };
}

export interface WishlistItem {
  id: string;
  userId: string;
  courseId: string;
  createdAt: string;
  course: CourseSummary;
}

export type RecommendationStrategy = 'HYBRID' | 'CONTENT_SIMILARITY' | 'COLD_START' | 'TRENDING';

export interface RecommendationCourseItem {
  courseId: string;
  title: string;
  slug: string;
  category: string;
  level: string;
  averageRating: number;
  ratingsCount: number;
  enrollmentsCount: number;
  score: number;
  reason: string;
  matchedSkills: string[];
}

export interface RecommendationListResponse {
  strategy: RecommendationStrategy;
  cached: boolean;
  generatedAt: string;
  items: RecommendationCourseItem[];
}

export interface SkillGapCourseItem {
  courseId: string;
  title: string;
  slug: string;
  category: string;
  level: string;
  averageRating: number;
  score: number;
  coveredMissingSkills: string[];
  reason: string;
}

export interface SkillGapResponse {
  strategy: 'SKILL_GAP';
  cached: boolean;
  generatedAt: string;
  currentSkills: string[];
  targetSkills: string[];
  missingSkills: string[];
  coveragePercent: number;
  items: SkillGapCourseItem[];
}

export interface AnalyticsPeriod {
  from: string | null;
  to: string | null;
}

export interface LearnerAnalyticsResponse {
  period: AnalyticsPeriod;
  enrollments: {
    total: number;
    active: number;
    completed: number;
    dropped: number;
  };
  enrolledCount: number;
  completedCount: number;
  averageProgressPercent: number;
  quizzes: {
    totalAttempts: number;
    passedAttempts: number;
    passRate: number;
    averageScore: number;
  };
  certificatesCount: number;
  acquiredSkills: Array<{
    id: string;
    name: string;
    slug: string;
    category: string;
    proficiencyLevel: CourseLevel;
    source: string;
    updatedAt: string;
  }>;
}

export interface CourseAnalyticsResponse {
  period: AnalyticsPeriod;
  course: {
    id: string;
    title: string;
    slug: string;
    status: CourseStatus;
  };
  viewsCount: number;
  interactionViewsCount: number;
  enrollmentsCount: number;
  activeEnrollmentsCount: number;
  completedEnrollmentsCount: number;
  droppedEnrollmentsCount: number;
  conversionRate: number;
  lessonCompletionRate: number;
  quizAttemptsCount: number;
  quizPassedCount: number;
  quizPassRate: number;
  averageQuizScore: number;
  ratingsCount: number;
  averageRating: number;
  ratingDistribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  wishlistCount: number;
}

export interface AdminTopCourseRow {
  id: string;
  title: string;
  slug: string;
  category: string;
  level: CourseLevel;
  enrollmentsCount: number;
  viewsCount: number;
  averageRating: number;
  ratingsCount: number;
}

export interface AdminOverviewAnalyticsResponse {
  period: AnalyticsPeriod;
  users: {
    total: number;
    byRole: Record<UserRole, number>;
  };
  courses: {
    total: number;
    byStatus: Record<CourseStatus, number>;
  };
  enrollments: {
    total: number;
    byStatus: Record<EnrollmentStatus, number>;
  };
  globalLessonCompletionRate: number;
  quizzes: {
    totalAttempts: number;
    passedAttempts: number;
    globalPassRate: number;
  };
  recommendations: {
    impressionsCount: number;
    clicksCount: number;
    ctrPercent: number;
  };
  topCourses: PaginatedResponse<AdminTopCourseRow>;
}

export interface SearchOutboxStatsResponse {
  outbox: Record<string, number>;
  queue: Record<string, number>;
  recentFailedJobs: Array<{
    id?: string;
    name?: string;
    attemptsMade?: number;
    failedReason?: string;
  }>;
}
