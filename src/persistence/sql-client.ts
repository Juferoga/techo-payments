export interface SqlResult {
  rows: any[];
  rowCount: number | null;
}

export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<SqlResult>;
}

export interface SqlConnection extends SqlClient {
  release(error?: Error | boolean): void;
}

export interface SqlPool {
  connect(): Promise<SqlConnection>;
}

export const placeholders = (count: number) =>
  Array.from({ length: count }, (_, index) => `$${index + 1}`).join(', ');
