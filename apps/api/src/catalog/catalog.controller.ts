/**
 * The course offer (03 D4). Public: `GET /api/catalog`, what the website shows before login (the courses and, S6, their
 * category tree). Admin (admin.exam.tadreb.live, AdminGuard): see Odoo's sellable courses next to the chosen ones,
 * choose, edit, remove, reorder. Every admin write is audited.
 */
import { Body, Controller, Delete, Get, HttpCode, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../admin/accounts.js';
import { AdminGuard, CurrentAdmin } from '../admin/admin.guard.js';
import type { CurrentAdminInfo } from '../admin/admin-session.service.js';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { langSchema } from '../identity/register.controller.js';
import { CatalogService, fromPrice } from './catalog.service.js';

const LangQuery = z.object({ lang: langSchema });
const MoodleId = z.coerce.number().int().positive().max(2 ** 31 - 1);
const text = (max: number) => z.object({ ar: z.string().trim().max(max), en: z.string().trim().max(max) }).strict();
const ChoiceBody = z.strictObject({
  published: z.boolean(),
  // latin, lowercase, hyphens: the course page's address, exam.tadreb.live/courses/<slug>
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  title: text(200),
  summary: text(2000),
});
const OrderBody = z.strictObject({ ids: z.array(MoodleId).max(1000) });

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('api/catalog')
  async list(@Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    return this.catalog.publicCatalog(q.lang);
  }

  /** Odoo's sellable courses now (never the 60 s cache) and the chosen ones in order, flagged when Odoo dropped them. */
  @Get('api/admin/courses')
  @UseGuards(AdminGuard)
  async adminList(@Query(new ZodPipe(LangQuery)) q: z.infer<typeof LangQuery>) {
    const [rows, odoo] = await Promise.all([this.catalog.choices(), this.catalog.odooCatalog(q.lang, 0)]);
    const offered = new Set(odoo.courses.map((c) => c.moodle_id));
    return {
      chosen: rows.map((r) => ({
        moodle_id: r.moodleCourseId, published: r.published, slug: r.slug, title: r.title, summary: r.summary,
        missing: !offered.has(r.moodleCourseId),
      })),
      available: odoo.courses.map((c) => ({ ...c, from: fromPrice(c) })),
      truncated: odoo.truncated,
      stale: odoo.stale,
    };
  }

  /** Choose a course Odoo sells, or change a chosen one (also when Odoo dropped it: it can still be unpublished). */
  @Put('api/admin/courses/:moodleId')
  @UseGuards(AdminGuard)
  async save(
    @Req() req: Request,
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('moodleId', new ZodPipe(MoodleId)) id: number,
    @Body(new ZodPipe(ChoiceBody)) b: z.infer<typeof ChoiceBody>,
  ) {
    if (!(await this.catalog.choice(id))) {
      const odoo = await this.catalog.odooCatalog('ar', 0);
      if (!odoo.courses.some((c) => c.moodle_id === id)) throw apiError(404, 'course_not_offered');
    }
    const row = await this.catalog.save(id, b, admin.id);
    await audit('course_saved', admin.id, { moodle_id: id, published: b.published, slug: b.slug }, req);
    return { moodle_id: row.moodleCourseId, published: row.published, slug: row.slug, title: row.title, summary: row.summary };
  }

  @Delete('api/admin/courses/:moodleId')
  @UseGuards(AdminGuard)
  @HttpCode(200)
  async remove(@Req() req: Request, @CurrentAdmin() admin: CurrentAdminInfo, @Param('moodleId', new ZodPipe(MoodleId)) id: number) {
    if (!(await this.catalog.remove(id))) throw apiError(404, 'not_found');
    await audit('course_removed', admin.id, { moodle_id: id }, req);
    return { ok: true };
  }

  @Put('api/admin/course-order')
  @UseGuards(AdminGuard)
  async reorder(@Req() req: Request, @CurrentAdmin() admin: CurrentAdminInfo, @Body(new ZodPipe(OrderBody)) b: z.infer<typeof OrderBody>) {
    await this.catalog.reorder(b.ids);
    await audit('course_order', admin.id, { ids: b.ids }, req);
    return { ok: true };
  }
}
