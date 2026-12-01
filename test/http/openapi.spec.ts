import { readFileSync } from 'node:fs';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CONTROLLERS } from '../../src/application';

function implementedOperations(): string[] {
  return CONTROLLERS.flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
      const handler = (controller.prototype as unknown as Record<string, object>)[name];
      const method: RequestMethod | undefined = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) {
        return [];
      }
      const path = [Reflect.getMetadata(PATH_METADATA, controller), Reflect.getMetadata(PATH_METADATA, handler)]
        .flatMap((part: string) => part.split('/'))
        .filter(Boolean)
        .map((part) => part.replace(/^:(\w+)$/, '{$1}'))
        .join('/');
      return [`${RequestMethod[method]} /${path}`];
    }),
  ).sort();
}

describe('OpenAPI', () => {
  it('describe exactamente las rutas que implementa el servicio', () => {
    const document = parse(readFileSync('openapi/openapi.yaml', 'utf8'));
    const documented = Object.entries(document.paths as Record<string, object>)
      .flatMap(([path, item]) =>
        Object.keys(item)
          .filter((key) => ['get', 'post', 'put', 'delete'].includes(key))
          .map((key) => `${key.toUpperCase()} ${path}`),
      )
      .sort();

    expect(document.openapi).toBe('3.0.3');
    expect(documented).toEqual(implementedOperations());
  });
});
