import type { Request, Response } from 'express';
import { apiError } from '../core/http/errors.js';
import type { ExamSession, SessionService } from '../session/session.service.js';
import { MoodleError, MoodleTransportError } from './moodle-client.js';

/**
 * Moodle calls with the session's token, the one the app also uses (never revoked here). invalidtoken ends the web
 * session: 401 login_required. Another Moodle error is 400 rejected; Moodle unreachable is 502.
 */
export async function asStudent<T>(sessions: SessionService, req: Request, res: Response, s: ExamSession, work: (token: string) => Promise<T>): Promise<T> {
  const token = s.moodleToken();
  if (!token) throw apiError(401, 'login_required');
  try {
    return await work(token);
  } catch (e) {
    if (e instanceof MoodleError) {
      if (!e.invalidToken) throw apiError(400, 'rejected', { reason: e.errorcode });
      await sessions.destroy(req, res);
      throw apiError(401, 'login_required');
    }
    if (e instanceof MoodleTransportError) throw apiError(502, 'upstream_unavailable');
    throw e;
  }
}
