import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { contextFromHeaders, RequestContext, runInContext } from '../context/request-context';
import { describeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { Metrics } from '../shared/metrics';
import { PROBLEM_MEDIA_TYPE, toProblem } from './problem';

type ContextualRequest = Request & { context?: RequestContext };

const UNLOGGED_ROUTES = new Set(['/health', '/metrics']);

function sendProblem(error: unknown, request: ContextualRequest, response: Response, logger: Logger): void {
  const problem = toProblem(error, request.path, request.context);
  if (problem.status >= 500) {
    const cause = (error as Error | undefined)?.cause;
    logger.error('La petición terminó con error.', {
      requestId: problem.requestId,
      error: describeError(error),
      cause: cause === undefined ? undefined : describeError(cause),
    });
  }
  response.status(problem.status).type(PROBLEM_MEDIA_TYPE).send(JSON.stringify(problem));
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    sendProblem(error, http.getRequest(), http.getResponse(), this.logger);
  }
}

export function configureHttp(application: NestExpressApplication, logger: Logger, metrics: Metrics): void {
  application.disable('x-powered-by');
  application.use((request: ContextualRequest, response: Response, next: NextFunction) => {
    const startedAt = process.hrtime.bigint();
    const context = contextFromHeaders((name) => request.get(name));
    request.context = context;
    response.setHeader('X-Request-Id', context.requestId);
    response.on('close', () => {
      const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      const route: string = request.route?.path ?? 'unmatched';
      metrics.httpRequest(request.method, route, response.statusCode, seconds);
      if (!UNLOGGED_ROUTES.has(route)) {
        runInContext(context, () =>
          logger.info('Petición atendida.', {
            method: request.method,
            route,
            status: response.statusCode,
            durationMs: Math.round(seconds * 1_000),
          }),
        );
      }
    });
    next();
  });
  application.useBodyParser('json');
  application.use((error: unknown, request: ContextualRequest, response: Response, _next: NextFunction) => {
    sendProblem(error, request, response, logger);
  });
  application.use((request: ContextualRequest, _response: Response, next: NextFunction) => {
    runInContext(request.context!, next);
  });
  application.useGlobalFilters(new ProblemFilter(logger));
}
