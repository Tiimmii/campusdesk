-- User-requested restructure: tenant-side analytics moved from its own
-- standalone page (/{tenantSlug}/analytics, gated on
-- analytics.institutional.read) into the School Administrator dashboard
-- itself (000114). The dashboard branch is already role-gated
-- (roleTemplateSlug === 'school_administrator', the only role that ever
-- reached the old permission's locked=true grant), so the permission check
-- became pure dead weight - nothing in the codebase reads
-- analytics.institutional.read anymore. Removed outright rather than left
-- as orphaned schema a future reader would have to puzzle over.
delete from public.role_template_permissions
where permission_id = (
  select id from public.permissions where code = 'analytics.institutional.read'
);

delete from public.permissions
where code = 'analytics.institutional.read';
