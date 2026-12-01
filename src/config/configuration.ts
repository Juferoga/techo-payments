export interface DatabaseSettings {
  host: string;
  port: number;
  name: string;
  schema: string;
  user: string;
  password: string;
}

export type PublisherSettings =
  | { kind: 'sqs-routes'; routesFile: string; queueUrls: string[] }
  | { kind: 'sns'; topicArn: string };

export interface StorageSettings {
  bucket: string;
  publicEndpoint?: string;
  accessKey?: string;
  secretKey?: string;
}

export interface Configuration {
  port: number;
  database: DatabaseSettings;
  contractsUrl: string;
  awsRegion: string;
  sqsEndpoint?: string;
  receiptResultsQueueUrl: string;
  publisher: PublisherSettings;
  storage: StorageSettings;
}

export type Environment = Record<string, string | undefined>;

export function loadConfiguration(environment: Environment): Configuration {
  const missing: string[] = [];
  const optional = (name: string) => environment[name]?.trim() || undefined;
  const required = (name: string) => {
    const value = optional(name);
    if (!value) {
      missing.push(name);
    }
    return value ?? '';
  };
  const port = (name: string, value: string) => {
    const parsed = Number(value);
    if (value && !(Number.isInteger(parsed) && parsed > 0 && parsed < 65536)) {
      throw new Error(`La variable ${name} no es un puerto válido.`);
    }
    return parsed;
  };

  const publisherKind = required('EVENT_PUBLISHER');
  if (publisherKind && publisherKind !== 'sqs-routes' && publisherKind !== 'sns') {
    throw new Error('La variable EVENT_PUBLISHER debe ser sqs-routes o sns.');
  }
  const publisher: PublisherSettings =
    publisherKind === 'sns'
      ? { kind: 'sns', topicArn: required('SNS_TOPIC_ARN') }
      : {
          kind: 'sqs-routes',
          routesFile: required('EVENT_ROUTES_FILE'),
          queueUrls: [required('QUEUE_NOTIFICATIONS_URL'), required('QUEUE_RECEIPT_REQUESTS_URL')],
        };

  const configuration: Configuration = {
    port: port('PORT', optional('PORT') ?? '8202'),
    database: {
      host: required('DB_HOST'),
      port: port('DB_PORT', required('DB_PORT')),
      name: required('DB_NAME'),
      schema: required('DB_SCHEMA'),
      user: required('DB_USER'),
      password: required('DB_PASSWORD'),
    },
    contractsUrl: required('CONTRACTS_URL').replace(/\/+$/, ''),
    awsRegion: required('AWS_REGION'),
    sqsEndpoint: optional('SQS_ENDPOINT'),
    receiptResultsQueueUrl: required('QUEUE_RECEIPT_RESULTS_URL'),
    publisher,
    storage: {
      bucket: required('S3_BUCKET'),
      publicEndpoint: optional('S3_PUBLIC_ENDPOINT'),
      accessKey: optional('S3_ACCESS_KEY'),
      secretKey: optional('S3_SECRET_KEY'),
    },
  };

  if (missing.length > 0) {
    throw new Error(`Faltan variables de entorno: ${missing.join(', ')}.`);
  }
  if (!/^[a-z_][a-z0-9_]*$/.test(configuration.database.schema)) {
    throw new Error('La variable DB_SCHEMA no es un nombre de esquema válido.');
  }
  return configuration;
}
