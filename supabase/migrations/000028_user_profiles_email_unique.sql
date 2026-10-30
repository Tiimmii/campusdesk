-- user_profiles.email had no uniqueness guarantee at all - only
-- auth_user_id was unique. In practice two profiles can't share an email
-- today because Supabase Auth itself won't allow two auth.users rows with
-- the same email, and the invitation-claim RPCs (claim_staff_invitation_
-- attempt / claim_student_invitation_attempt) already find-or-create by
-- email before inserting - but neither of those is a database-level
-- guarantee, and both rely on every code path remembering to check first.
--
-- Case-insensitive (index on lower(email)), not a plain unique constraint,
-- so "John@x.com" and "john@x.com" are correctly treated as the same
-- address - the mismatch this was meant to prevent would otherwise still
-- be possible with mixed casing.
--
-- Partial (where deleted_at is null): a soft-deleted/archived profile's
-- email should not permanently block a new profile from reusing that
-- address later. Multiple NULL emails are already unrestricted under a
-- unique index by default, so no separate "email is not null" clause is
-- needed.
--
-- Verified before writing this migration: 18 active profiles, zero
-- case-insensitive duplicates today, so this applies cleanly with no data
-- cleanup required.

create unique index user_profiles_email_unique_active
on public.user_profiles (lower(email))
where deleted_at is null;
