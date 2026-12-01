export interface ProcessedEventRepository {
  claim(eventId: string, processedAt: Date): Promise<boolean>;
}
