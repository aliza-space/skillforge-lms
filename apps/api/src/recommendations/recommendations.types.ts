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

export interface RecoCacheRefreshResponse {
  clearedKeys: number;
  refreshedAt: string;
}
