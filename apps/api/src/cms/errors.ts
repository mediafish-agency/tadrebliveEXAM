// Copied from ECMS Pro apps/api/src/cms/errors.ts (commit 22554e87), changed: cmsError() builds this BFF's apiError().
/** The CMS's API errors (@exam/shared CMS_ERROR_CODES) with their status and bilingual message (the admin SPA shows its own text per code). */
import type { CmsErrorCode, L } from '@exam/shared';
import { apiError } from '../core/http/errors.js';

export type CmsApiErrorCode = CmsErrorCode;

export const CMS_ERRORS: Readonly<Record<CmsApiErrorCode, { status: number; message: L }>> = {
  cms_stale_draft: { status: 409, message: { ar: 'عدّل شخص آخر هذا المحتوى. أعد التحميل.', en: 'Someone else changed this content. Reload it.' } },
  cms_if_match_required: { status: 428, message: { ar: 'تعذّر الحفظ. أعد تحميل الصفحة ثم حاول مرة أخرى.', en: 'Could not save. Reload and try again.' } },
  cms_invalid_section: { status: 422, message: { ar: 'بعض بيانات الأقسام غير صحيحة', en: 'Some section data is invalid' } },
  cms_unknown_block: { status: 422, message: { ar: 'نوع القسم غير معروف', en: 'Unknown block type' } },
  cms_doc_too_large: { status: 413, message: { ar: 'حجم الصفحة أكبر من المسموح به', en: 'The page is too large' } },
  cms_slug_taken: { status: 409, message: { ar: 'هذا الرابط مستخدم في صفحة أخرى', en: 'This address is already in use' } },
  cms_slug_invalid: { status: 422, message: { ar: 'الرابط غير صحيح أو محجوز', en: 'Invalid or reserved address' } },
  cms_publish_invalid: { status: 422, message: { ar: 'راجع الملاحظات قبل النشر', en: 'Fix the listed issues before publishing' } },
  cms_not_found: { status: 404, message: { ar: 'العنصر غير موجود', en: 'Not found' } },
  cms_media_invalid: { status: 422, message: { ar: 'الصورة غير صالحة. استخدم PNG أو JPEG أو WebP.', en: 'Invalid image. Use PNG, JPEG or WebP.' } },
  cms_media_too_large: { status: 413, message: { ar: 'حجم الصورة أكبر من 2 ميجابايت', en: 'The image is larger than 2 MB' } },
  cms_media_in_use: { status: 409, message: { ar: 'لا يمكن حذف هذه الصورة لأنها مستخدمة في المحتوى', en: 'This image is in use and cannot be deleted' } },
  cms_preview_invalid: { status: 404, message: { ar: 'رابط المعاينة غير صحيح أو انتهت صلاحيته', en: 'The preview link is invalid or has expired' } },
  cms_key_missing: { status: 503, message: { ar: 'المعاينة غير مهيأة على الخادم', en: 'Preview is not configured on this server' } },
  cms_poster_unavailable: {
    status: 502,
    message: { ar: 'تعذّر جلب صورة الفيديو من يوتيوب. ارفع صورة غلاف بدلًا من ذلك.', en: 'Could not fetch the video thumbnail. Upload a poster instead.' },
  },
};

export const cmsError = (code: CmsApiErrorCode, details?: Record<string, unknown>) => apiError(CMS_ERRORS[code].status, code, details);
