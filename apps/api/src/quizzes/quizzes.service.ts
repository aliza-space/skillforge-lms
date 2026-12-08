import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EnrollmentStatus, InteractionEventType, Prisma, Quiz, Role } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/auth.types';
import { CoursesService } from '../courses/courses.service';
import { CompletionService } from '../enrollments/completion.service';
import { PrismaService } from '../prisma/prisma.service';
import { RecoRefreshService } from '../queue/reco-refresh.service';
import { CreateQuizDto, QuizQuestionDto, UpdateQuizDto } from './dto/create-quiz.dto';
import { SubmitQuizAttemptDto } from './dto/submit-quiz-attempt.dto';

export interface StoredQuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctOptionIndex: number;
  points: number;
}

export interface SanitizedQuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  points: number;
}

@Injectable()
export class QuizzesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coursesService: CoursesService,
    private readonly completionService: CompletionService,
    @Optional() private readonly recoRefresh?: RecoRefreshService,
  ) {}

  /**
   * Creates a quiz attached to a course (and optionally a lesson) after checking ownership.
   */
  async create(dto: CreateQuizDto, currentUser: AuthenticatedUser): Promise<Quiz> {
    await this.coursesService.findCourseAndAssertOwnership(dto.courseId, currentUser);

    if (dto.lessonId) {
      const lesson = await this.prisma.lesson.findUnique({
        where: { id: dto.lessonId },
        select: { courseId: true },
      });
      if (!lesson || lesson.courseId !== dto.courseId) {
        throw new BadRequestException({
          message: 'lessonId does not belong to the specified course',
          code: 'INVALID_LESSON',
        });
      }
    }

    const normalizedQuestions = this.validateAndNormalizeQuestions(dto.questions);

    return this.prisma.quiz.create({
      data: {
        courseId: dto.courseId,
        lessonId: dto.lessonId ?? null,
        title: dto.title.trim(),
        description: dto.description?.trim() ?? null,
        questions: normalizedQuestions as unknown as Prisma.InputJsonValue,
        passThreshold: dto.passThreshold,
        maxAttempts: dto.maxAttempts ?? null,
        isRequired: dto.isRequired,
      },
    });
  }

  /**
   * Lists quizzes for a course; strips answer keys for students / non-owners.
   */
  async findByCourse(courseId: string, currentUser: AuthenticatedUser) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, instructorId: true },
    });

    if (!course) {
      throw new NotFoundException({ message: 'Course not found', code: 'COURSE_NOT_FOUND' });
    }

    const isOwnerOrAdmin =
      currentUser.role === Role.ADMIN || course.instructorId === currentUser.id;
    await this.assertCourseAccess(courseId, isOwnerOrAdmin, currentUser.id);

    const quizzes = await this.prisma.quiz.findMany({
      where: { courseId },
      orderBy: { createdAt: 'asc' },
    });

    return quizzes.map((quiz) => this.formatQuizForViewer(quiz, isOwnerOrAdmin));
  }

  /**
   * Fetches a single quiz; strips answer keys for students / non-owners.
   */
  async findOne(id: string, currentUser: AuthenticatedUser) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id },
      include: {
        course: { select: { id: true, instructorId: true } },
      },
    });

    if (!quiz) {
      throw new NotFoundException({ message: 'Quiz not found', code: 'QUIZ_NOT_FOUND' });
    }

    const isOwnerOrAdmin =
      currentUser.role === Role.ADMIN || quiz.course.instructorId === currentUser.id;
    await this.assertCourseAccess(quiz.courseId, isOwnerOrAdmin, currentUser.id);

    const { course: _course, ...quizRecord } = quiz;
    void _course;
    return this.formatQuizForViewer(quizRecord, isOwnerOrAdmin);
  }

  /**
   * Updates quiz settings or questions after verifying parent course ownership.
   */
  async update(id: string, dto: UpdateQuizDto, currentUser: AuthenticatedUser): Promise<Quiz> {
    const existing = await this.findQuizAndAssertOwnership(id, currentUser);

    if (dto.lessonId) {
      const lesson = await this.prisma.lesson.findUnique({
        where: { id: dto.lessonId },
        select: { courseId: true },
      });
      if (!lesson || lesson.courseId !== existing.courseId) {
        throw new BadRequestException({
          message: 'lessonId does not belong to the parent course',
          code: 'INVALID_LESSON',
        });
      }
    }

    const normalizedQuestions = dto.questions
      ? this.validateAndNormalizeQuestions(dto.questions)
      : undefined;

    return this.prisma.quiz.update({
      where: { id },
      data: {
        lessonId: dto.lessonId !== undefined ? dto.lessonId : undefined,
        title: dto.title !== undefined ? dto.title.trim() : undefined,
        description: dto.description !== undefined ? (dto.description?.trim() ?? null) : undefined,
        questions:
          normalizedQuestions !== undefined
            ? (normalizedQuestions as unknown as Prisma.InputJsonValue)
            : undefined,
        passThreshold: dto.passThreshold,
        maxAttempts: dto.maxAttempts !== undefined ? dto.maxAttempts : undefined,
        isRequired: dto.isRequired,
      },
    });
  }

  /**
   * Deletes a quiz if no QuizAttempt records exist (preserves historical attempt records).
   */
  async remove(id: string, currentUser: AuthenticatedUser): Promise<{ deleted: true; id: string }> {
    await this.findQuizAndAssertOwnership(id, currentUser);

    const attemptsCount = await this.prisma.quizAttempt.count({
      where: { quizId: id },
    });

    if (attemptsCount > 0) {
      throw new ConflictException({
        message: 'Cannot delete a quiz that already has student attempt records',
        code: 'QUIZ_HAS_ATTEMPTS',
      });
    }

    await this.prisma.quiz.delete({ where: { id } });
    return { deleted: true, id };
  }

  /**
   * Submits quiz answers for an enrolled user, scores server-side, persists QuizAttempt,
   * and evaluates course completion / certificate issuance.
   */
  async submitAttempt(quizId: string, dto: SubmitQuizAttemptDto, currentUser: AuthenticatedUser) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
    });

    if (!quiz) {
      throw new NotFoundException({ message: 'Quiz not found', code: 'QUIZ_NOT_FOUND' });
    }

    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        userId: currentUser.id,
        courseId: quiz.courseId,
        status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
      },
      select: { id: true },
    });

    if (!enrollment) {
      throw new ForbiddenException({
        message: 'You must be enrolled in this course to submit quiz attempts',
        code: 'ENROLLMENT_REQUIRED',
      });
    }

    const questions = quiz.questions as unknown as StoredQuizQuestion[];
    this.validateSubmittedAnswers(dto.answers, questions);

    const txResult = await this.prisma.$transaction(async (tx) => {
      const priorAttempts = await tx.quizAttempt.count({
        where: { quizId, userId: currentUser.id },
      });

      if (quiz.maxAttempts !== null && priorAttempts >= quiz.maxAttempts) {
        throw new ConflictException({
          message: `Maximum quiz attempts (${quiz.maxAttempts}) reached`,
          code: 'MAX_ATTEMPTS_REACHED',
        });
      }

      let totalPoints = 0;
      let earnedPoints = 0;

      for (const q of questions) {
        const pts = q.points ?? 1;
        totalPoints += pts;
        const selected = dto.answers[q.id];
        if (selected === q.correctOptionIndex) {
          earnedPoints += pts;
        }
      }

      const scorePercent =
        totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 10000) / 100 : 0;
      const passed = scorePercent >= quiz.passThreshold;
      const attemptNumber = priorAttempts + 1;

      const attempt = await tx.quizAttempt.create({
        data: {
          quizId,
          userId: currentUser.id,
          answers: dto.answers,
          scorePercent,
          passed,
          attemptNumber,
        },
      });

      await tx.interaction.create({
        data: {
          userId: currentUser.id,
          courseId: quiz.courseId,
          eventType: InteractionEventType.QUIZ_SUBMIT,
          source: 'quiz_runner',
          metadata: { quizId, scorePercent, passed, attemptNumber },
        },
      });

      const evaluation = await this.completionService.evaluateEnrollment(tx, enrollment.id);

      return {
        attempt,
        passThreshold: quiz.passThreshold,
        courseCompleted: evaluation.isCompleted,
        newlyCompleted: evaluation.newlyCompleted,
        certificate: evaluation.certificate,
      };
    });

    if (txResult.newlyCompleted && this.recoRefresh) {
      await this.recoRefresh.enqueueRefresh({
        reason: 'enrollment_completed',
        scope: 'user',
        courseId: quiz.courseId,
        userId: currentUser.id,
      });
    }

    const { newlyCompleted: _ignored, ...response } = txResult;
    void _ignored;
    return response;
  }

  /**
   * Lists the authenticated user's past attempts for a quiz.
   */
  async findMyAttempts(quizId: string, currentUser: AuthenticatedUser) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      select: { id: true },
    });

    if (!quiz) {
      throw new NotFoundException({ message: 'Quiz not found', code: 'QUIZ_NOT_FOUND' });
    }

    return this.prisma.quizAttempt.findMany({
      where: { quizId, userId: currentUser.id },
      orderBy: [{ attemptNumber: 'desc' }],
    });
  }

  private async findQuizAndAssertOwnership(quizId: string, currentUser: AuthenticatedUser) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      include: { course: { select: { id: true, instructorId: true } } },
    });

    if (!quiz) {
      throw new NotFoundException({ message: 'Quiz not found', code: 'QUIZ_NOT_FOUND' });
    }

    if (currentUser.role !== Role.ADMIN && quiz.course.instructorId !== currentUser.id) {
      throw new ForbiddenException({
        message: 'You do not have permission to modify this quiz',
        code: 'COURSE_OWNERSHIP_REQUIRED',
      });
    }

    return quiz;
  }

  private async assertCourseAccess(
    courseId: string,
    isOwnerOrAdmin: boolean,
    userId: string,
  ): Promise<void> {
    if (isOwnerOrAdmin) {
      return;
    }
    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        userId,
        courseId,
        status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED] },
      },
      select: { id: true },
    });
    if (!enrollment) {
      throw new ForbiddenException({
        message: 'Enrollment required to access course quizzes',
        code: 'ENROLLMENT_REQUIRED',
      });
    }
  }

  private validateAndNormalizeQuestions(questions: QuizQuestionDto[]): StoredQuizQuestion[] {
    const seenIds = new Set<string>();
    return questions.map((q) => {
      const qId = q.id.trim();
      if (seenIds.has(qId)) {
        throw new BadRequestException({
          message: `Duplicate question id '${qId}'`,
          code: 'INVALID_QUIZ_QUESTIONS',
        });
      }
      seenIds.add(qId);

      if (q.correctOptionIndex < 0 || q.correctOptionIndex >= q.options.length) {
        throw new BadRequestException({
          message: `Question '${qId}' has out-of-range correctOptionIndex`,
          code: 'INVALID_QUIZ_QUESTIONS',
        });
      }

      return {
        id: qId,
        prompt: q.prompt.trim(),
        options: q.options.map((opt) => opt.trim()),
        correctOptionIndex: q.correctOptionIndex,
        points: q.points ?? 1,
      };
    });
  }

  private validateSubmittedAnswers(
    answers: Record<string, number>,
    questions: StoredQuizQuestion[],
  ): void {
    const questionMap = new Map(questions.map((q) => [q.id, q]));
    for (const [qId, choice] of Object.entries(answers)) {
      const q = questionMap.get(qId);
      if (!q) {
        throw new BadRequestException({
          message: `Unknown question id '${qId}' in answers`,
          code: 'INVALID_QUIZ_ANSWERS',
        });
      }
      if (!Number.isInteger(choice) || choice < 0 || choice >= q.options.length) {
        throw new BadRequestException({
          message: `Invalid option index for question '${qId}'`,
          code: 'INVALID_QUIZ_ANSWERS',
        });
      }
    }
  }

  private formatQuizForViewer(quiz: Quiz, includeAnswerKeys: boolean) {
    if (includeAnswerKeys) {
      return quiz;
    }

    const stored = quiz.questions as unknown as StoredQuizQuestion[];
    const sanitized: SanitizedQuizQuestion[] = stored.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      points: q.points ?? 1,
    }));

    return {
      ...quiz,
      questions: sanitized,
    };
  }
}
