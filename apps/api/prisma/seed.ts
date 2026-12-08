import * as path from 'node:path';
import * as dotenv from 'dotenv';
import * as bcrypt from 'bcryptjs';
import {
  CourseLevel,
  CourseStatus,
  EnrollmentStatus,
  InteractionEventType,
  LessonContentType,
  PrismaClient,
  Role,
  SkillSource,
} from '@prisma/client';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const prisma = new PrismaClient();

const DEV_SEED_PASSWORD = 'DevPassword123!';

interface CourseSeedSpec {
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  category: string;
  level: CourseLevel;
  status: CourseStatus;
  tags: string[];
  estimatedMinutes: number;
  instructorIndex: number;
  skillSlugs: string[];
}

async function main(): Promise<void> {
  const passwordHash = await bcrypt.hash(DEV_SEED_PASSWORD, 10);

  // 1. Seed Users: 1 ADMIN, 2 INSTRUCTOR, 5 STUDENT
  const admin = await prisma.user.upsert({
    where: { email: 'admin@fsd2.local' },
    update: { name: 'Platform Admin', role: Role.ADMIN },
    create: {
      email: 'admin@fsd2.local',
      passwordHash,
      name: 'Platform Admin',
      role: Role.ADMIN,
      bio: 'System administrator overseeing catalog quality and analytics.',
    },
  });

  const instructorSpecs = [
    {
      email: 'instructor1@fsd2.local',
      name: 'Dr. Elena Vance',
      bio: 'Full-stack TypeScript & distributed systems architect.',
    },
    {
      email: 'instructor2@fsd2.local',
      name: 'Prof. Marcus Chen',
      bio: 'Applied machine learning & Python recommender systems engineer.',
    },
  ];

  const instructors = await Promise.all(
    instructorSpecs.map((spec) =>
      prisma.user.upsert({
        where: { email: spec.email },
        update: { name: spec.name, bio: spec.bio, role: Role.INSTRUCTOR },
        create: {
          email: spec.email,
          passwordHash,
          name: spec.name,
          role: Role.INSTRUCTOR,
          bio: spec.bio,
        },
      }),
    ),
  );

  const studentSpecs = [
    { email: 'student1@fsd2.local', name: 'Aarav Patel' },
    { email: 'student2@fsd2.local', name: 'Maya Lin' },
    { email: 'student3@fsd2.local', name: 'Liam OConnor' },
    { email: 'student4@fsd2.local', name: 'Sofia Rodriguez' },
    { email: 'student5@fsd2.local', name: 'Noah Kim' },
  ];

  const students = await Promise.all(
    studentSpecs.map((spec) =>
      prisma.user.upsert({
        where: { email: spec.email },
        update: { name: spec.name, role: Role.STUDENT },
        create: {
          email: spec.email,
          passwordHash,
          name: spec.name,
          role: Role.STUDENT,
        },
      }),
    ),
  );

  // 2. Seed Skills
  const skillSpecs = [
    { name: 'TypeScript', slug: 'typescript', category: 'Programming' },
    { name: 'Next.js', slug: 'nextjs', category: 'Frontend' },
    { name: 'React', slug: 'react', category: 'Frontend' },
    { name: 'NestJS', slug: 'nestjs', category: 'Backend' },
    { name: 'PostgreSQL', slug: 'postgresql', category: 'Databases' },
    { name: 'Prisma', slug: 'prisma', category: 'Databases' },
    { name: 'Redis', slug: 'redis', category: 'Infrastructure' },
    { name: 'Docker', slug: 'docker', category: 'DevOps' },
    { name: 'Python', slug: 'python', category: 'Programming' },
    { name: 'FastAPI', slug: 'fastapi', category: 'Backend' },
    { name: 'Machine Learning', slug: 'machine-learning', category: 'Data Science' },
    { name: 'Scikit-learn', slug: 'scikit-learn', category: 'Data Science' },
  ];

  const skillMap = new Map<string, string>();
  for (const s of skillSpecs) {
    const skill = await prisma.skill.upsert({
      where: { slug: s.slug },
      update: { name: s.name, category: s.category },
      create: s,
    });
    skillMap.set(skill.slug, skill.id);
  }

  // Assign starter skills to first two students for recommendation & skill-gap demos
  await prisma.userSkill.upsert({
    where: {
      userId_skillId: {
        userId: students[0].id,
        skillId: skillMap.get('typescript')!,
      },
    },
    update: {},
    create: {
      userId: students[0].id,
      skillId: skillMap.get('typescript')!,
      proficiencyLevel: CourseLevel.INTERMEDIATE,
      source: SkillSource.SELF_REPORTED,
    },
  });

  await prisma.userSkill.upsert({
    where: {
      userId_skillId: {
        userId: students[1].id,
        skillId: skillMap.get('python')!,
      },
    },
    update: {},
    create: {
      userId: students[1].id,
      skillId: skillMap.get('python')!,
      proficiencyLevel: CourseLevel.BEGINNER,
      source: SkillSource.SELF_REPORTED,
    },
  });

  // 3. Seed 10 Courses with Modules, Lessons, Skills, and Quizzes
  const courseSpecs: CourseSeedSpec[] = [
    {
      slug: 'typescript-fundamentals-for-web-engineers',
      title: 'TypeScript Fundamentals for Web Engineers',
      subtitle: 'Master strict typing, generics, and modern TypeScript patterns',
      description:
        'A hands-on introduction to TypeScript covering type inference, union narrowing, generics, and strict compiler configuration.',
      category: 'Web Development',
      level: CourseLevel.BEGINNER,
      status: CourseStatus.PUBLISHED,
      tags: ['typescript', 'javascript', 'web'],
      estimatedMinutes: 240,
      instructorIndex: 0,
      skillSlugs: ['typescript'],
    },
    {
      slug: 'nextjs-app-router-and-react-architecture',
      title: 'Next.js App Router & React Architecture',
      subtitle: 'Build server-first React applications with Tailwind CSS',
      description:
        'Learn App Router patterns, server/client boundaries, BFF authentication flows, and responsive UI design with Tailwind CSS.',
      category: 'Frontend Engineering',
      level: CourseLevel.INTERMEDIATE,
      status: CourseStatus.PUBLISHED,
      tags: ['nextjs', 'react', 'typescript', 'tailwind'],
      estimatedMinutes: 360,
      instructorIndex: 0,
      skillSlugs: ['nextjs', 'react', 'typescript'],
    },
    {
      slug: 'nestjs-backend-engineering-with-prisma',
      title: 'NestJS Backend Engineering with Prisma',
      subtitle: 'Design modular REST APIs backed by PostgreSQL',
      description:
        'Build production-grade NestJS services with DTO validation, RBAC guards, Prisma ORM migrations, and error handling.',
      category: 'Backend Engineering',
      level: CourseLevel.INTERMEDIATE,
      status: CourseStatus.PUBLISHED,
      tags: ['nestjs', 'prisma', 'postgresql', 'api'],
      estimatedMinutes: 420,
      instructorIndex: 0,
      skillSlugs: ['nestjs', 'prisma', 'postgresql', 'typescript'],
    },
    {
      slug: 'postgresql-data-modeling-and-indexing',
      title: 'PostgreSQL Data Modeling & Indexing',
      subtitle: 'Constraints, partial unique indexes, and query optimization',
      description:
        'Deep dive into relational schema design, B-tree and partial indexes, transactions, and query plan tuning in PostgreSQL.',
      category: 'Databases',
      level: CourseLevel.INTERMEDIATE,
      status: CourseStatus.PUBLISHED,
      tags: ['postgresql', 'sql', 'databases'],
      estimatedMinutes: 300,
      instructorIndex: 0,
      skillSlugs: ['postgresql', 'prisma'],
    },
    {
      slug: 'redis-caching-and-bullmq-queues',
      title: 'Redis Caching & BullMQ Background Jobs',
      subtitle: 'Scale Node.js backends with queues and cache-aside patterns',
      description:
        'Implement TTL caching, cache invalidation strategies, and resilient asynchronous workers using Redis and BullMQ.',
      category: 'Distributed Systems',
      level: CourseLevel.ADVANCED,
      status: CourseStatus.PUBLISHED,
      tags: ['redis', 'bullmq', 'nestjs', 'caching'],
      estimatedMinutes: 280,
      instructorIndex: 0,
      skillSlugs: ['redis', 'nestjs'],
    },
    {
      slug: 'docker-and-compose-for-fullstack-teams',
      title: 'Docker & Docker Compose for Full-Stack Teams',
      subtitle: 'Containerize multi-service platforms cleanly',
      description:
        'Package Node.js and Python microservices with multi-stage Dockerfiles, healthchecks, private networks, and Compose.',
      category: 'DevOps',
      level: CourseLevel.BEGINNER,
      status: CourseStatus.PUBLISHED,
      tags: ['docker', 'containers', 'devops'],
      estimatedMinutes: 210,
      instructorIndex: 0,
      skillSlugs: ['docker'],
    },
    {
      slug: 'python-for-data-and-backend-services',
      title: 'Python for Data & Backend Services',
      subtitle: 'Clean typed Python 3.11+ with Pandas and NumPy',
      description:
        'Write maintainable, type-annotated Python code for data pipelines, numerical computing, and API services.',
      category: 'Data Science',
      level: CourseLevel.BEGINNER,
      status: CourseStatus.PUBLISHED,
      tags: ['python', 'pandas', 'numpy'],
      estimatedMinutes: 260,
      instructorIndex: 1,
      skillSlugs: ['python'],
    },
    {
      slug: 'fastapi-microservices-in-production',
      title: 'FastAPI Microservices in Production',
      subtitle: 'Pydantic v2 contracts, async I/O, and internal API security',
      description:
        'Design high-performance Python microservices with FastAPI, Pydantic schemas, dependency injection, and pytest suites.',
      category: 'Backend Engineering',
      level: CourseLevel.INTERMEDIATE,
      status: CourseStatus.PUBLISHED,
      tags: ['fastapi', 'python', 'microservices'],
      estimatedMinutes: 320,
      instructorIndex: 1,
      skillSlugs: ['fastapi', 'python', 'docker'],
    },
    {
      slug: 'applied-recommendation-systems-with-scikit-learn',
      title: 'Applied Recommendation Systems with Scikit-learn',
      subtitle: 'Content similarity, TF-IDF, hybrid ranking, and cold-start',
      description:
        'Build practical course and product recommender engines using TF-IDF vectors, cosine similarity, and interaction matrices.',
      category: 'Machine Learning',
      level: CourseLevel.ADVANCED,
      status: CourseStatus.PUBLISHED,
      tags: ['machine-learning', 'scikit-learn', 'python', 'recommenders'],
      estimatedMinutes: 450,
      instructorIndex: 1,
      skillSlugs: ['machine-learning', 'scikit-learn', 'python', 'fastapi'],
    },
    {
      slug: 'machine-learning-system-design-capstone',
      title: 'Machine Learning System Design Capstone',
      subtitle: 'End-to-end architecture for online learning platforms',
      description:
        'Draft capstone covering telemetry pipelines, search indexing, hybrid recommenders, and evaluation metrics.',
      category: 'Machine Learning',
      level: CourseLevel.ADVANCED,
      status: CourseStatus.DRAFT,
      tags: ['machine-learning', 'system-design', 'draft'],
      estimatedMinutes: 390,
      instructorIndex: 1,
      skillSlugs: ['machine-learning', 'docker', 'redis'],
    },
  ];

  const courses: Array<{
    id: string;
    slug: string;
    firstLessonId: string;
    secondLessonId: string;
  }> = [];

  for (const spec of courseSpecs) {
    const instructor = instructors[spec.instructorIndex];
    const course = await prisma.course.upsert({
      where: { slug: spec.slug },
      update: {
        title: spec.title,
        subtitle: spec.subtitle,
        description: spec.description,
        category: spec.category,
        level: spec.level,
        status: spec.status,
        tags: spec.tags,
        estimatedMinutes: spec.estimatedMinutes,
        publishedAt:
          spec.status === CourseStatus.PUBLISHED ? new Date('2026-11-15T10:00:00Z') : null,
      },
      create: {
        instructorId: instructor.id,
        title: spec.title,
        subtitle: spec.subtitle,
        slug: spec.slug,
        description: spec.description,
        category: spec.category,
        level: spec.level,
        status: spec.status,
        tags: spec.tags,
        estimatedMinutes: spec.estimatedMinutes,
        thumbnailUrl: `https://placehold.co/800x450?text=${encodeURIComponent(spec.slug)}`,
        publishedAt:
          spec.status === CourseStatus.PUBLISHED ? new Date('2026-11-15T10:00:00Z') : null,
      },
    });

    const mod = await prisma.courseModule.upsert({
      where: { courseId_orderIndex: { courseId: course.id, orderIndex: 1 } },
      update: { title: 'Module 1: Core Foundations' },
      create: {
        courseId: course.id,
        title: 'Module 1: Core Foundations',
        description: `Core concepts and hands-on walkthroughs for ${spec.title}.`,
        orderIndex: 1,
      },
    });

    const lesson1 = await prisma.lesson.upsert({
      where: { courseId_orderIndex: { courseId: course.id, orderIndex: 1 } },
      update: {},
      create: {
        courseId: course.id,
        moduleId: mod.id,
        title: '1. Course Introduction & Architecture Overview',
        contentType: LessonContentType.VIDEO,
        videoUrl: `https://cdn.example.local/videos/${spec.slug}/lesson-1.mp4`,
        durationSeconds: 480,
        orderIndex: 1,
        isPreview: true,
      },
    });

    const lesson2 = await prisma.lesson.upsert({
      where: { courseId_orderIndex: { courseId: course.id, orderIndex: 2 } },
      update: {},
      create: {
        courseId: course.id,
        moduleId: mod.id,
        title: '2. Deep-Dive Reference Guide',
        contentType: LessonContentType.TEXT,
        textContent: `Detailed reading notes and practical examples for ${spec.title}.`,
        durationSeconds: 600,
        orderIndex: 2,
        isPreview: false,
      },
    });

    await prisma.lesson.upsert({
      where: { courseId_orderIndex: { courseId: course.id, orderIndex: 3 } },
      update: {},
      create: {
        courseId: course.id,
        moduleId: mod.id,
        title: '3. Applied Lab & Implementation Patterns',
        contentType: LessonContentType.VIDEO,
        videoUrl: `https://cdn.example.local/videos/${spec.slug}/lesson-3.mp4`,
        durationSeconds: 720,
        orderIndex: 3,
        isPreview: false,
      },
    });

    for (const skillSlug of spec.skillSlugs) {
      const skillId = skillMap.get(skillSlug);
      if (skillId) {
        await prisma.courseSkill.upsert({
          where: { courseId_skillId: { courseId: course.id, skillId } },
          update: { targetLevel: spec.level },
          create: {
            courseId: course.id,
            skillId,
            weight: 1.0,
            targetLevel: spec.level,
          },
        });
      }
    }

    const existingQuiz = await prisma.quiz.findFirst({ where: { courseId: course.id } });
    if (!existingQuiz) {
      await prisma.quiz.create({
        data: {
          courseId: course.id,
          lessonId: lesson2.id,
          title: `${spec.title} — Checkpoint Quiz`,
          description: 'Validate understanding of core module concepts.',
          passThreshold: 70,
          maxAttempts: 3,
          isRequired: true,
          questions: [
            {
              id: 'q1',
              prompt: `Which practice is central to ${spec.title}?`,
              options: [
                'Ad-hoc manual hacks',
                'Structured engineering & validation',
                'Skipping tests',
              ],
              correctOptionIndex: 1,
              points: 50,
            },
            {
              id: 'q2',
              prompt: 'What helps ensure long-term maintainability?',
              options: [
                'Consistent types & automated checks',
                'Hardcoding credentials',
                'Ignoring schemas',
              ],
              correctOptionIndex: 0,
              points: 50,
            },
          ],
        },
      });
    }

    courses.push({
      id: course.id,
      slug: course.slug,
      firstLessonId: lesson1.id,
      secondLessonId: lesson2.id,
    });
  }

  // 4. Seed Sample Enrollments, Progress, QuizAttempt, and Certificate (Idempotent)
  const ensureEnrollment = async (
    userId: string,
    courseId: string,
    status: EnrollmentStatus,
    progressPercent: number,
  ) => {
    const existing = await prisma.enrollment.findFirst({
      where: { userId, courseId },
      orderBy: { startedAt: 'desc' },
    });
    if (existing) {
      return existing;
    }
    return prisma.enrollment.create({
      data: {
        userId,
        courseId,
        status,
        progressPercent,
        completedAt:
          status === EnrollmentStatus.COMPLETED ? new Date('2026-12-01T12:00:00Z') : null,
        lastAccessedAt: new Date(),
      },
    });
  };

  // Completed enrollment for student1 on course 0 + certificate
  const completedEnrollment = await ensureEnrollment(
    students[0].id,
    courses[0].id,
    EnrollmentStatus.COMPLETED,
    100,
  );
  await prisma.progress.upsert({
    where: {
      enrollmentId_lessonId: {
        enrollmentId: completedEnrollment.id,
        lessonId: courses[0].firstLessonId,
      },
    },
    update: {},
    create: {
      enrollmentId: completedEnrollment.id,
      lessonId: courses[0].firstLessonId,
      isCompleted: true,
      secondsWatched: 480,
      lastPositionSeconds: 480,
      completedAt: new Date('2026-11-28T10:00:00Z'),
    },
  });

  await prisma.certificate.upsert({
    where: {
      userId_courseId: { userId: students[0].id, courseId: courses[0].id },
    },
    update: {},
    create: {
      enrollmentId: completedEnrollment.id,
      userId: students[0].id,
      courseId: courses[0].id,
      certificateCode: 'FSD2-CERT-2026-0001',
      verificationUrl: 'https://fsd2.local/certificates/FSD2-CERT-2026-0001',
    },
  });

  // Active enrollments for students
  const activeEnroll1 = await ensureEnrollment(
    students[0].id,
    courses[2].id,
    EnrollmentStatus.ACTIVE,
    33.3,
  );
  await prisma.progress.upsert({
    where: {
      enrollmentId_lessonId: {
        enrollmentId: activeEnroll1.id,
        lessonId: courses[2].firstLessonId,
      },
    },
    update: {},
    create: {
      enrollmentId: activeEnroll1.id,
      lessonId: courses[2].firstLessonId,
      isCompleted: true,
      secondsWatched: 480,
      lastPositionSeconds: 480,
      completedAt: new Date(),
    },
  });

  await ensureEnrollment(students[1].id, courses[6].id, EnrollmentStatus.ACTIVE, 0);
  await ensureEnrollment(students[2].id, courses[1].id, EnrollmentStatus.ACTIVE, 0);
  await ensureEnrollment(students[3].id, courses[7].id, EnrollmentStatus.ACTIVE, 0);

  // Sample QuizAttempt
  const firstQuiz = await prisma.quiz.findFirst({ where: { courseId: courses[0].id } });
  if (firstQuiz) {
    const existingAttempt = await prisma.quizAttempt.findFirst({
      where: { quizId: firstQuiz.id, userId: students[0].id },
    });
    if (!existingAttempt) {
      await prisma.quizAttempt.create({
        data: {
          quizId: firstQuiz.id,
          userId: students[0].id,
          answers: { q1: 1, q2: 0 },
          scorePercent: 100,
          passed: true,
          attemptNumber: 1,
        },
      });
    }
  }

  // 5. Seed Ratings & update Course rating aggregates
  const ratingSeeds = [
    {
      userId: students[0].id,
      courseId: courses[0].id,
      stars: 5,
      comment: 'Clear strict TypeScript examples.',
    },
    {
      userId: students[1].id,
      courseId: courses[0].id,
      stars: 4,
      comment: 'Great pacing for beginners.',
    },
    {
      userId: students[2].id,
      courseId: courses[1].id,
      stars: 5,
      comment: 'Loved the App Router BFF breakdown.',
    },
    {
      userId: students[3].id,
      courseId: courses[7].id,
      stars: 5,
      comment: 'Practical FastAPI & Pydantic coverage.',
    },
  ];

  for (const r of ratingSeeds) {
    await prisma.rating.upsert({
      where: { userId_courseId: { userId: r.userId, courseId: r.courseId } },
      update: { stars: r.stars, comment: r.comment },
      create: r,
    });
  }

  for (const c of courses.slice(0, 8)) {
    const agg = await prisma.rating.aggregate({
      where: { courseId: c.id },
      _avg: { stars: true },
      _count: { stars: true },
    });
    const enrollCount = await prisma.enrollment.count({ where: { courseId: c.id } });
    await prisma.course.update({
      where: { id: c.id },
      data: {
        averageRating: agg._avg.stars ?? 0,
        ratingsCount: agg._count.stars,
        enrollmentsCount: enrollCount,
      },
    });
  }

  // 6. Seed Wishlists
  const wishlistSeeds = [
    { userId: students[0].id, courseId: courses[4].id },
    { userId: students[1].id, courseId: courses[8].id },
    { userId: students[4].id, courseId: courses[1].id },
  ];
  for (const w of wishlistSeeds) {
    await prisma.wishlist.upsert({
      where: { userId_courseId: { userId: w.userId, courseId: w.courseId } },
      update: {},
      create: w,
    });
  }

  // 7. Seed Interactions (including anonymous view & recommendation telemetry)
  const existingInteractions = await prisma.interaction.count();
  if (existingInteractions === 0) {
    await prisma.interaction.createMany({
      data: [
        {
          userId: null,
          courseId: courses[0].id,
          eventType: InteractionEventType.COURSE_VIEW,
          source: 'public_catalog',
          metadata: { anonymousSession: 'seed-session-001' },
        },
        {
          userId: students[0].id,
          courseId: courses[0].id,
          eventType: InteractionEventType.ENROLL,
          source: 'course_detail',
        },
        {
          userId: students[0].id,
          courseId: courses[2].id,
          eventType: InteractionEventType.RECOMMENDATION_IMPRESSION,
          source: 'home_user',
          metadata: { rank: 1, strategy: 'HYBRID' },
        },
        {
          userId: students[0].id,
          courseId: courses[2].id,
          eventType: InteractionEventType.RECOMMENDATION_CLICK,
          source: 'home_user',
          metadata: { rank: 1 },
        },
        {
          userId: students[1].id,
          courseId: courses[8].id,
          eventType: InteractionEventType.COURSE_VIEW,
          source: 'similar_courses',
        },
        {
          userId: students[4].id,
          courseId: null,
          eventType: InteractionEventType.SEARCH,
          source: 'search_bar',
          metadata: { query: 'fastapi machine learning' },
        },
      ],
    });
  }

  console.log(
    `Seed complete: 1 admin (${admin.email}), ${instructors.length} instructors, ${students.length} students, ${courses.length} courses.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('Database seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
