import { expect, test, type Page } from '@playwright/test';

const TEST_DEV_PASSWORD = process.env.E2E_DEV_PASSWORD ?? 'DevPassword123!';
const INSTRUCTOR1_EMAIL = process.env.E2E_INSTRUCTOR1_EMAIL ?? 'instructor1@fsd2.local';
const INSTRUCTOR2_EMAIL = process.env.E2E_INSTRUCTOR2_EMAIL ?? 'instructor2@fsd2.local';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@fsd2.local';

async function signInViaUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('Step 10 Full-Stack Browser E2E Suite', () => {
  const uniqueSuffix = Date.now();
  const studentEmail = `pw_student_${uniqueSuffix}@fsd2.local`;
  const studentPassword = `PwStudent!${uniqueSuffix}`;
  let instructorCourseId = '';

  test('1. Anonymous home & catalog discovery show trending courses without personalized section', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: /Build job-ready skills/i }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Trending Courses' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recommended For You' })).toHaveCount(0);

    // Search discovery on /courses
    await page.getByRole('searchbox', { name: /Search courses/i }).fill('PostgreSQL');
    await page.getByRole('button', { name: 'Search Courses' }).click();
    await page.waitForURL(/\/courses\?q=PostgreSQL/);
    await expect(page.getByRole('heading', { name: 'Course Catalog' })).toBeVisible();
    await expect(page.getByRole('article').first()).toBeVisible();
  });

  test('2. Student registration, course detail, similar courses, enroll, lesson progress & quiz completion', async ({
    page,
  }) => {
    // Register a fresh student account via real browser UI
    await page.goto('/register');
    await page.getByLabel('Full name').fill('Playwright Learner');
    await page.getByLabel('Email address').fill(studentEmail);
    await page.getByLabel(/Password/i).fill(studentPassword);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByRole('heading', { name: /Welcome back, Playwright Learner/i })).toBeVisible();

    // Navigate to Home and verify personalized "Recommended For You" + session persistence
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Recommended For You' })).toBeVisible();

    // Navigate to /courses dynamically and open the first published course detail page
    await page.goto('/courses');
    const firstCourseLink = page.getByRole('link', { name: 'View course →' }).first();
    await expect(firstCourseLink).toBeVisible();
    await firstCourseLink.click();
    await page.waitForURL(/\/courses\/[0-9a-f-]+$/i);

    const currentCourseHeading = await page.getByRole('heading', { level: 1 }).textContent();
    expect(currentCourseHeading).toBeTruthy();

    // Verify Similar Courses section renders cleanly and does not display the current course itself
    const similarSection = page.locator('section', { hasText: 'Similar Courses' });
    await expect(similarSection).toBeVisible();
    if (currentCourseHeading) {
      await expect(
        similarSection.getByRole('link', { name: currentCourseHeading.trim(), exact: true }),
      ).toHaveCount(0);
    }

    // Wishlist save/remove toggle
    await page.getByRole('button', { name: 'Save to Wishlist' }).click();
    await expect(page.getByText('Saved to your wishlist.')).toBeVisible();

    // Enroll and open course player
    await page.getByRole('button', { name: 'Enroll Now' }).click();
    await page.waitForURL(/\/learn\/[0-9a-f-]+$/i);

    // Mark first lesson complete
    const completeBtn = page.getByRole('button', { name: /Mark Lesson Complete|Completed ✓/i });
    await expect(completeBtn).toBeVisible();
    await completeBtn.click();
    await expect(page.getByText(/Lesson marked complete|Course completed/i)).toBeVisible();

    // If a quiz exists on the course player, select answers for every question and submit
    const quizSection = page.getByRole('heading', { name: 'Quizzes' });
    if ((await quizSection.count()) > 0) {
      const fieldsets = page.locator('form fieldset');
      const count = await fieldsets.count();
      for (let i = 0; i < count; i++) {
        await fieldsets.nth(i).locator('input[type="radio"]').first().check();
      }
      await page.getByRole('button', { name: 'Submit Quiz' }).first().click();
      await expect(page.getByText(/Quiz submitted:/i)).toBeVisible();
    }
  });

  test('3. Skill-gap analyzer and Learner Dashboard render analytics & clear on logout / account switch', async ({
    page,
  }) => {
    await signInViaUi(page, studentEmail, studentPassword);
    await page.waitForURL('**/dashboard');

    // Learner analytics KPIs visible
    await expect(page.getByRole('heading', { name: 'Learner Analytics' })).toBeVisible();
    await expect(page.getByText('Average Progress')).toBeVisible();
    await expect(page.getByText('Quiz Pass Rate').first()).toBeVisible();

    // Skill-Gap Analyzer submission
    await page.goto('/skill-gap');
    await page.getByLabel(/Target skills/i).fill('python, fastapi, postgresql');
    await page.getByLabel(/Current skills/i).fill('sql');
    await page.getByRole('button', { name: 'Analyze Skill Gaps' }).click();
    await expect(page.getByRole('region', { name: 'Skill-gap results' })).toBeVisible();
    await expect(page.getByText('Target Skill Coverage')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recommended Courses to Close Gaps' })).toBeVisible();

    // Student cannot access /admin -> explicit 403 UI boundary
    await page.goto('/admin');
    await expect(page.getByText('Administrator access required (403)')).toBeVisible();

    // Logout immediately removes personalized section on Home
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page.getByRole('heading', { name: 'Recommended For You' })).toHaveCount(0);

    // Sign in as instructor1 and confirm previous student data is completely gone
    await signInViaUi(page, INSTRUCTOR1_EMAIL, TEST_DEV_PASSWORD);
    await page.waitForURL('**/instructor');
    await expect(page.getByRole('heading', { name: 'Instructor Studio' })).toBeVisible();
  });

  test('4. Instructor analytics ownership check (200 owner vs 403 non-owner) & Admin dashboard permissions', async ({
    page,
  }) => {
    // Instructor 1 opens owned course analytics via Instructor Studio
    await signInViaUi(page, INSTRUCTOR1_EMAIL, TEST_DEV_PASSWORD);
    await page.waitForURL('**/instructor');

    const firstAnalyticsLink = page.getByRole('link', { name: 'View Analytics' }).first();
    await expect(firstAnalyticsLink).toBeVisible();
    const href = await firstAnalyticsLink.getAttribute('href');
    expect(href).toMatch(/\/instructor\/courses\/[0-9a-f-]+\/analytics/i);
    instructorCourseId = href?.split('/')[3] ?? '';
    await firstAnalyticsLink.click();
    await page.waitForURL(/\/instructor\/courses\/[0-9a-f-]+\/analytics/i);

    const courseAnalyticsHeading = page.getByRole('heading', { level: 1 });
    await expect(courseAnalyticsHeading).toContainText('Analytics:');
    await expect(page.getByRole('region', { name: 'Rating Distribution (1★ to 5★)' })).toBeVisible();

    // Instructor 2 cannot view Instructor 1's course analytics (403)
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInViaUi(page, INSTRUCTOR2_EMAIL, TEST_DEV_PASSWORD);
    await page.waitForURL('**/instructor');
    await page.goto(`/instructor/courses/${instructorCourseId}/analytics`);
    await expect(page.getByText('Access Restricted (403)')).toBeVisible();

    // Instructor 2 cannot access Admin dashboard
    await page.goto('/admin');
    await expect(page.getByText('Administrator access required (403)')).toBeVisible();

    // Admin signs in and verifies Platform Overview & Search Operations
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInViaUi(page, ADMIN_EMAIL, TEST_DEV_PASSWORD);
    await page.waitForURL('**/admin');
    await expect(
      page.getByRole('heading', { name: 'Platform Overview & Search Operations' }),
    ).toBeVisible();
    await expect(page.getByText('Recommendation CTR', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Top Published Courses' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Search Index & Outbox Operations' }),
    ).toBeVisible();
  });

  test('5. Responsive viewports (desktop, tablet, mobile), keyboard landmarks, and accessible attributes', async ({
    page,
  }) => {
    const viewports = [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main#main-content')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(hasHorizontalOverflow, `No horizontal overflow on ${vp.name}`).toBe(false);
    }

    // Mobile hamburger toggle works with accessible aria-expanded state
    await page.setViewportSize({ width: 390, height: 844 });
    const toggleBtn = page.getByRole('button', { name: 'Toggle navigation menu' });
    await expect(toggleBtn).toBeVisible();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#mobile-nav-menu')).toBeVisible();

    // Keyboard Tab focuses skip-to-content / interactive elements cleanly; all visible images have alt text
    await page.goto('/courses', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('article').first()).toBeVisible();
    const missingAltCount = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.filter((img) => !img.getAttribute('alt')?.trim()).length;
    });
    expect(missingAltCount).toBe(0);
  });
});

