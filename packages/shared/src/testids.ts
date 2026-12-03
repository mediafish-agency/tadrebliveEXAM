// Copied from ECMS Pro packages/shared/src/testids.ts (commit 22554e87), changed: the CMS ids of exam's screens only (the page editor and the globals screens).
/** data-testid values of the admin site's editor (apps/web/projects/admin). */
export const TID = {
  cms: {
    pageRow: (id: number) => `cms-page-${id}`, newPage: 'cms-new-page',
    outline: 'cms-outline', section: (id: string) => `cms-section-${id}`, addSection: 'cms-add-section', blockOption: (type: string) => `cms-block-${type}`,
    sectionHide: (id: string) => `cms-section-hide-${id}`, sectionDuplicate: (id: string) => `cms-section-duplicate-${id}`, sectionDelete: (id: string) => `cms-section-delete-${id}`,
    preview: 'cms-preview', device: (w: number) => `cms-device-${w}`, previewLang: (lang: string) => `cms-preview-${lang}`,
    inspector: 'cms-inspector', field: (path: string) => `cms-field-${path}`, copyArabic: (path: string) => `cms-copy-ar-${path}`,
    status: 'cms-status', saved: 'cms-saved', publish: 'cms-publish', publishNow: 'cms-publish-now',
    history: 'cms-history', restore: (versionNo: number) => `cms-restore-${versionNo}`, shareLink: 'cms-share-link', stale: 'cms-stale',
    mediaUpload: 'cms-media-upload', mediaItem: (id: number) => `cms-media-${id}`, mediaAlt: 'cms-media-alt',
    nav: (key: string) => `cms-nav-${key}`, globalPublish: 'cms-global-publish', createSystemPage: (kind: string) => `cms-create-${kind}`,
  },
} as const;
