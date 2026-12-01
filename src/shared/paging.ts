import { FieldReader, integerText } from './validation';

export interface PageRequest {
  page: number;
  size: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export interface Slice<T> {
  items: T[];
  total: number;
}

export function readPageRequest(reader: FieldReader): PageRequest {
  return {
    page: reader.optional('page', integerText(0, 1_000_000)) ?? 0,
    size: reader.optional('size', integerText(1, 100)) ?? 20,
  };
}

export function toPage<T, V>(slice: Slice<T>, request: PageRequest, view: (item: T) => V): Page<V> {
  return { items: slice.items.map(view), page: request.page, size: request.size, total: slice.total };
}
