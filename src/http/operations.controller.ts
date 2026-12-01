import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Metrics } from '../shared/metrics';

@Controller()
export class OperationsController {
  constructor(@Inject(Metrics) private readonly metrics: Metrics) {}

  @Get('health')
  @Header('Cache-Control', 'no-store')
  health() {
    return { status: 'UP' };
  }

  @Get('metrics')
  async scrape(@Res() response: Response): Promise<void> {
    response.setHeader('Content-Type', this.metrics.contentType);
    response.end(await this.metrics.render());
  }
}
