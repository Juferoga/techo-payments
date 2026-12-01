import { describe, expect, it } from 'vitest';
import { loadConfiguration } from '../../src/config/configuration';
import { environment as example } from './environment.fixture';

describe('configuración', () => {
  it('lee el entorno local y trata los vacíos como ausentes', () => {
    const configuration = loadConfiguration({ ...example, SQS_ENDPOINT: '', CONTRACTS_URL: 'http://contracts:8201/' });

    expect(configuration).toMatchObject({
      port: 8202,
      sqsEndpoint: undefined,
      contractsUrl: 'http://contracts:8201',
      database: { host: 'postgres', port: 5432, schema: 'payments' },
      publisher: { kind: 'sqs-routes' },
    });
  });

  it('con sns exige el tema y no las colas de salida', () => {
    const environment = { ...example, EVENT_PUBLISHER: 'sns', QUEUE_NOTIFICATIONS_URL: '' };

    expect(() => loadConfiguration(environment)).toThrow('SNS_TOPIC_ARN');
    expect(loadConfiguration({ ...environment, SNS_TOPIC_ARN: 'arn:x' }).publisher).toEqual({
      kind: 'sns',
      topicArn: 'arn:x',
    });
  });

  it('nombra todo lo que falta y rechaza valores no válidos', () => {
    expect(() => loadConfiguration({})).toThrow(/EVENT_PUBLISHER.*DB_HOST.*CONTRACTS_URL.*S3_BUCKET/);
    expect(() => loadConfiguration({ ...example, EVENT_PUBLISHER: 'kafka' })).toThrow('EVENT_PUBLISHER');
    expect(() => loadConfiguration({ ...example, DB_PORT: 'abc' })).toThrow('DB_PORT');
    expect(() => loadConfiguration({ ...example, DB_SCHEMA: 'a b' })).toThrow('DB_SCHEMA');
  });
});

describe("demo mora rota", () => {
  it("falla a proposito para la demo", () => {
    expect(1).toBe(2);
  });
});
