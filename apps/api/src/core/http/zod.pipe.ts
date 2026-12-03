// Copied from ECMS Pro apps/api/src/core/http/zod.pipe.ts (commit 22554e87), unchanged.
import { type PipeTransform, UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';

/** Validate a body/query with a zod schema: `@Body(new ZodPipe(Schema)) body: z.infer<typeof Schema>`. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value);
    if (r.success) return r.data;
    throw new UnprocessableEntityException({
      code: 'validation',
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.message })),
    });
  }
}
