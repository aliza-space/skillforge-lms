import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AccessibleBarChart } from '@/components/AccessibleBarChart';
import { CourseCard } from '@/components/CourseCard';
import { RecommendationSection } from '@/components/RecommendationSection';
import { StatusAlert } from '@/components/StatusAlert';

const WEB_SRC_DIR = path.resolve(process.cwd(), 'src');

function collectTsFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('Step 9 UI Components & Security Boundaries', () => {
  it('CourseCard renders recommendation fields and omits absent thumbnail/instructor gracefully', () => {
    const html = renderToStaticMarkup(
      React.createElement(CourseCard, {
        course: {
          id: 'course-101',
          title: 'FastAPI Hybrid Systems',
          category: 'Data & AI',
          level: 'INTERMEDIATE',
          averageRating: 4.9,
          ratingsCount: 15,
          enrollmentsCount: 88,
          reason: 'Closes missing skill: fastapi',
          skills: ['python', 'fastapi'],
        },
      }),
    );

    expect(html).toContain('FastAPI Hybrid Systems');
    expect(html).toContain('Data &amp; AI');
    expect(html).toContain('INTERMEDIATE');
    expect(html).toContain('Closes missing skill: fastapi');
    expect(html).toContain('python');
    expect(html).toContain('4.9 (15)');
    expect(html).toContain('88 enrolled');
    expect(html).toContain('/courses/course-101');
    expect(html).not.toContain('Instructor:');
    expect(html).not.toContain('<img');
  });

  it('RecommendationSection handles loading, error with Retry, empty, and populated states cleanly', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(RecommendationSection, {
        title: 'Recommended For You',
        loading: true,
        error: null,
        items: [],
      }),
    );
    expect(loadingHtml).toContain('aria-busy="true"');

    const errorHtml = renderToStaticMarkup(
      React.createElement(RecommendationSection, {
        title: 'Recommended For You',
        loading: false,
        error: 'Recommender temporarily unavailable',
        items: [],
        onRetry: vi.fn(),
      }),
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('Recommender temporarily unavailable');
    expect(errorHtml).toContain('Retry');

    const emptyHtml = renderToStaticMarkup(
      React.createElement(RecommendationSection, {
        title: 'Similar Courses',
        loading: false,
        error: null,
        items: [],
        emptyMessage: 'No similar courses yet.',
      }),
    );
    expect(emptyHtml).toContain('No similar courses yet.');
    expect(emptyHtml).toContain('/courses');

    const populatedHtml = renderToStaticMarkup(
      React.createElement(RecommendationSection, {
        title: 'Trending Courses',
        strategy: 'TRENDING',
        loading: false,
        error: null,
        items: [
          {
            id: 'c-trend-1',
            title: 'PostgreSQL Indexing Mastery',
            category: 'Databases',
            level: 'ADVANCED',
            ratingsCount: 0,
          },
        ],
      }),
    );
    expect(populatedHtml).toContain('Strategy: TRENDING');
    expect(populatedHtml).toContain('PostgreSQL Indexing Mastery');
    expect(populatedHtml).toContain('New');
  });

  it('AccessibleBarChart provides descriptive roles, labels, and tabular numeric values', () => {
    const html = renderToStaticMarkup(
      React.createElement(AccessibleBarChart, {
        title: 'Rating Distribution (1★ to 5★)',
        data: [
          { label: '5 Stars', value: 18 },
          { label: '4 Stars', value: 7 },
          { label: '1 Star', value: 0 },
        ],
      }),
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('role="img"');
    expect(html).toContain('5 Stars: 18');
    expect(html).toContain('4 Stars: 7');
    expect(html).toContain('1 Star: 0');
  });

  it('StatusAlert uses accessible alert/status semantics', () => {
    const errHtml = renderToStaticMarkup(
      React.createElement(StatusAlert, {
        title: 'Access Restricted (403)',
        message: 'Forbidden',
        onRetry: vi.fn(),
      }),
    );
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain('Access Restricted (403)');
    expect(errHtml).toContain('Retry');

    const okHtml = renderToStaticMarkup(
      React.createElement(StatusAlert, {
        variant: 'success',
        message: 'Course published',
      }),
    );
    expect(okHtml).toContain('role="status"');
  });

  it('client UI and library code never bypass BFF or expose FastAPI/Nest internals or browser token storage', () => {
    const clientFiles = collectTsFiles(WEB_SRC_DIR).filter(
      (filePath) => !filePath.includes(`${path.sep}app${path.sep}api${path.sep}`) && !filePath.endsWith(`auth-bff.ts`),
    );

    expect(clientFiles.length).toBeGreaterThan(10);

    for (const filePath of clientFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toContain('RECO_INTERNAL_API_KEY');
      expect(content).not.toContain('NEST_API_URL');
      expect(content).not.toContain('localhost:3001');
      expect(content).not.toContain('localhost:8000');
      expect(content).not.toContain('localStorage');
      expect(content).not.toContain('sessionStorage');
    }
  });
});
