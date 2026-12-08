import { CourseLevel, CourseStatus } from '@prisma/client';
import { PaginationMeta } from '../common/dto/pagination.dto';

export interface CourseSearchDocument {
  id: string;
  title: string;
  subtitle: string | null;
  slug: string;
  description: string;
  category: string;
  level: CourseLevel;
  language: string;
  thumbnailUrl: string | null;
  estimatedMinutes: number;
  status: CourseStatus;
  tags: string[];
  skillSlugs: string[];
  skillNames: string[];
  instructorId: string;
  instructorName: string;
  averageRating: number;
  ratingsCount: number;
  enrollmentsCount: number;
  lessonsCount: number;
  publishedAtTimestamp: number;
  createdAtTimestamp: number;
}

export interface CourseSearchResultItem {
  id: string;
  title: string;
  subtitle: string | null;
  slug: string;
  description: string;
  category: string;
  level: CourseLevel;
  language: string;
  thumbnailUrl: string | null;
  estimatedMinutes: number;
  status: CourseStatus;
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

export interface CourseSearchResponse {
  data: CourseSearchResultItem[];
  meta: PaginationMeta;
  facets: Record<string, Record<string, number>>;
}

export interface OutboxJobPayload {
  outboxEventId: string;
}

export interface ReindexResult {
  indexedCount: number;
  deletedNonPublishedCount: number;
  durationMs: number;
}

export interface RecoveryResult {
  recoveredCount: number;
  failedCount: number;
}
