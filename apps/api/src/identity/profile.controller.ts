/**
 * The student's own profile (02 I13), with the app's calls (APP user/pages/about/about.ts editProfile and
 * changeProfilePicture): the Moodle user's names, city, country and address through
 * local_mediafish_odoo_update_own_profile; the picture through webservice/upload.php → core_user_update_picture, then
 * mirrored into Odoo by update_profile_image (best effort, as the app). The Moodle user is the session's, never the
 * browser's; an expired Moodle token ends the web session.
 */
import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { MoodleClient, MoodleError, MoodleTransportError } from '../moodle/moodle-client.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import { type ExamSession, SessionService } from '../session/session.service.js';
import { IdentityService, limits } from './identity.service.js';

/** Moodle's user columns: firstname, lastname 100, city 120, address 255, country 2 (MDL public/lib/db/install.xml) */
const ProfileBody = z.strictObject({
  firstname: z.string().trim().min(1).max(100),
  lastname: z.string().trim().min(1).max(100),
  city: z.string().trim().max(120),
  country: z.union([z.literal(''), z.string().regex(/^[A-Z]{2}$/)]),
  address: z.string().trim().max(255),
});
/** the SPA sends a 512 px square JPEG (a few hundred kB at most) */
const MAX_PICTURE = 512 * 1024;
const PictureBody = z.strictObject({ image_base64: z.string().max(Math.ceil(MAX_PICTURE / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/) });

interface MoodleUser {
  username?: string;
  firstname?: string;
  lastname?: string;
  city?: string;
  country?: string;
  address?: string;
  profileimageurl?: string;
}

/** Moodle's picture URL as a files-proxy path; a student without a picture gets the theme's default image: null. */
export function picturePath(url: string | undefined): string | null {
  const at = url?.indexOf('/pluginfile.php/') ?? -1;
  return url && at >= 0 ? `/api/files/${url.slice(at + '/pluginfile.php/'.length)}` : null;
}

@Controller('api/account')
@UseGuards(LoggedInGuard)
export class ProfileController {
  private readonly log = new Logger('profile');

  constructor(
    private readonly id: IdentityService,
    private readonly moodle: MoodleClient,
    private readonly sessions: SessionService,
  ) {}

  @Get('profile')
  async profile(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession) {
    const [u] = await this.ws(req, res, s, (t) => this.moodle.call<MoodleUser[]>(t, 'core_user_get_users_by_field', { field: 'id', values: [s.moodleUserId!] }));
    if (!u) throw apiError(404, 'not_found');
    return {
      account_number: u.username ?? '', firstname: u.firstname ?? '', lastname: u.lastname ?? '', city: u.city ?? '',
      country: u.country ?? '', address: u.address ?? '', picture: picturePath(u.profileimageurl),
    };
  }

  @Post('profile')
  @HttpCode(200)
  async save(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession, @Body(new ZodPipe(ProfileBody)) b: z.infer<typeof ProfileBody>) {
    this.id.take(limits.profile(s.moodleUserId!));
    const r = await this.ws(req, res, s, (t) => this.moodle.call<{ success?: boolean; fullname?: string }>(t, 'local_mediafish_odoo_update_own_profile', b));
    if (!r.success) throw apiError(502, 'upstream_error');
    const fullname = r.fullname || `${b.firstname} ${b.lastname}`;
    await this.id.patchFlow(s, { fullname }); // the name the header shows (/api/auth/me)
    return { ok: true, user: { id: s.moodleUserId, fullname } };
  }

  @Post('picture')
  @HttpCode(200)
  async picture(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession, @Body(new ZodPipe(PictureBody)) b: z.infer<typeof PictureBody>) {
    this.id.take(limits.profile(s.moodleUserId!));
    const bytes = Buffer.from(b.image_base64, 'base64');
    if (bytes.length > MAX_PICTURE || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw apiError(422, 'not_a_jpeg');
    const draft = await this.ws(req, res, s, (t) => this.moodle.upload(t, 'profile.jpg', bytes, 'image/jpeg'));
    const r = await this.ws(req, res, s, (t) =>
      this.moodle.call<{ success?: boolean; profileimageurl?: string }>(t, 'core_user_update_picture', { draftitemid: draft, delete: false, userid: s.moodleUserId! }),
    );
    if (!r.success) throw apiError(502, 'upstream_error');
    // Odoo keeps a copy on mf.lms.account; the Moodle picture has changed already, so a failure here is only logged
    try {
      const o = await this.id.call('update_profile_image', { moodle_user_id: s.moodleUserId, image_base64: b.image_base64 }, this.id.ctx(s));
      if (!o.ok) this.log.warn({ msg: 'update_profile_image refused', code: o.code, reason: o.errorKey });
    } catch {
      this.log.warn({ msg: 'update_profile_image unreachable' });
    }
    return { picture: picturePath(r.profileimageurl) };
  }

  /** A Moodle call with the session's token. invalidtoken ends the web session (the app's token is never revoked). */
  private async ws<T>(req: Request, res: Response, s: ExamSession, work: (token: string) => Promise<T>): Promise<T> {
    const token = s.moodleToken();
    if (!token) throw apiError(401, 'login_required');
    try {
      return await work(token);
    } catch (e) {
      if (e instanceof MoodleError) {
        if (!e.invalidToken) throw apiError(400, 'rejected', { reason: e.errorcode });
        await this.sessions.destroy(req, res);
        throw apiError(401, 'login_required');
      }
      if (e instanceof MoodleTransportError) throw apiError(502, 'upstream_unavailable');
      throw e;
    }
  }
}
