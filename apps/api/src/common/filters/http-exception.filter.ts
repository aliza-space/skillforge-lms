import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

interface ErrorPayloadObject {
  message?: string | string[];
  error?: string;
  code?: string;
}

/**
 * Normalizes all HTTP and unhandled exceptions into the canonical API error envelope.
 */
@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let code = 'INTERNAL_SERVER_ERROR';
    let message: string | string[] = 'An unexpected error occurred';

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (typeof rawResponse === 'string') {
        message = rawResponse;
        error = HttpStatus[statusCode] ?? exception.name;
        code = this.statusToDefaultCode(statusCode);
      } else if (typeof rawResponse === 'object' && rawResponse !== null) {
        const obj = rawResponse as ErrorPayloadObject;
        message = obj.message ?? exception.message;
        error = obj.error ?? exception.name;
        code = obj.code ?? this.statusToDefaultCode(statusCode);
      }
    } else if (exception instanceof Error) {
      this.logger.error(`Unhandled error on ${request.method} ${request.url}`, exception.stack);
    }

    response.status(statusCode).json({
      statusCode,
      error,
      code,
      message,
      path: request.url,
      timestamp: new Date().toISOString(),
    });
  }

  private statusToDefaultCode(status: number): string {
    switch (status) {
      case 400:
        return 'VALIDATION_ERROR';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 429:
        return 'TOO_MANY_REQUESTS';
      case 503:
        return 'SERVICE_UNAVAILABLE';
      default:
        return 'HTTP_ERROR';
    }
  }
}
