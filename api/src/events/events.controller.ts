import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { fromZodError } from 'zod-validation-error';
import {
  EventSchema,
  AddIncrementSchema,
  BatchEventsSchema,
  RecordDailySchema,
} from './dto';
import { EventsService } from './events.service';

// Validation failures are client errors: answer 400, not a 500.
function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException(fromZodError(parsed.error).message);
  }
  return parsed.data;
}

@Controller()
export class EventsController {
  constructor(private svc: EventsService) {}

  @Post('events')
  async postEvent(
    @Body() body: any,
    @Headers('idempotency-key') idem?: string,
  ) {
    const data = parse(EventSchema, body);
    return this.svc.insertEvent({ ...data, idempotencyKey: idem });
  }

  // Backfills: per-item idempotencyKey; the idempotency-key header is ignored.
  @Post('events/batch')
  async postEventBatch(@Body() body: any) {
    const data = parse(BatchEventsSchema, body);
    return this.svc.insertBatch(data.events);
  }

  @Post('commands/record-daily-total')
  async recordDaily(
    @Body() body: any,
    @Headers('idempotency-key') idem?: string,
  ) {
    const data = parse(RecordDailySchema, body);
    return this.svc.recordDailyTotal({ ...data, idempotencyKey: idem });
  }

  @Get('metrics/:key/series')
  async series(
    @Param('key') key: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.series(key, from, to);
  }

  @Post('commands/add-daily-increment')
  async addIncrement(
    @Body() body: any,
    @Headers('idempotency-key') idem?: string,
  ) {
    const data = parse(AddIncrementSchema, body);
    return this.svc.addDailyIncrement({ ...data, idempotencyKey: idem });
  }
}
