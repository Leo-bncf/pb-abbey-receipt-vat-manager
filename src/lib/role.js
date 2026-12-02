// Roles come from the account's app_metadata (set server-side, users can't change it).
// 'notary' = the notaire handling the Carnas sale: sees and corrects Carnas payments only,
// cannot add or delete documents. The database enforces the same rule (RLS: public.is_notary()).
export const isNotary = (user) => user?.app_metadata?.role === 'notary';
export const NOTARY_PATHS = ['/carnas/Dashboard', '/carnas/Review', '/carnas/Reports'];
