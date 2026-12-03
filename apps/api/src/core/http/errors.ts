import { HttpException } from '@nestjs/common';

/**
 * A structured API error: `throw apiError(409, 'cart_busy')`. The SPA maps `code` to its own ar/en text, so no
 * upstream message (Odoo or Moodle) ever reaches the browser as-is.
 */
export function apiError(status: number, code: string, details?: Record<string, unknown>): HttpException {
  return new HttpException({ statusCode: status, code, details }, status);
}
