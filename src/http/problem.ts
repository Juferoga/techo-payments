import type { RequestContext } from '../context/request-context';
import { DomainError, FieldError } from '../shared/errors';

export const PROBLEM_MEDIA_TYPE = 'application/problem+json';

const TITLES: Record<number, string> = {
  400: 'Solicitud incorrecta',
  404: 'No encontrado',
  409: 'Conflicto',
  413: 'Contenido demasiado grande',
  415: 'Tipo de contenido no admitido',
  422: 'Contenido no procesable',
  500: 'Error interno del servidor',
  502: 'Puerta de enlace incorrecta',
  503: 'Servicio no disponible',
};

const CLIENT_ERRORS: Record<number, { code: string; detail: string }> = {
  400: { code: 'VALIDATION_ERROR', detail: 'No pudimos leer la petición. Revisa el formato.' },
  404: { code: 'NOT_FOUND', detail: 'No existe la ruta que pediste.' },
  413: { code: 'PAYLOAD_TOO_LARGE', detail: 'La petición es demasiado grande.' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', detail: 'Envía el cuerpo como JSON en UTF-8.' },
};

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  requestId?: string;
  errors: FieldError[];
}

function statusOf(error: unknown): number {
  const candidate = error as { getStatus?: () => number; status?: unknown };
  const status = typeof candidate?.getStatus === 'function' ? candidate.getStatus() : candidate?.status;
  return typeof status === 'number' && status in CLIENT_ERRORS ? status : 500;
}

export function toProblem(error: unknown, instance: string, context?: RequestContext): Problem {
  let status: number;
  let code: string;
  let detail: string;
  let errors: FieldError[] = [];
  if (error instanceof DomainError) {
    ({ status, code, detail, errors } = error);
  } else {
    status = statusOf(error);
    ({ code, detail } = CLIENT_ERRORS[status] ?? {
      code: 'INTERNAL_ERROR',
      detail: 'Algo falló de nuestro lado. Intenta de nuevo más tarde.',
    });
  }
  return {
    type: 'about:blank',
    title: TITLES[status],
    status,
    detail,
    instance,
    code,
    requestId: context?.requestId,
    errors,
  };
}
