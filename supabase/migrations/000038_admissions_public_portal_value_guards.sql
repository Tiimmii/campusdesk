-- S8-2 follow-up: code-review fix, added after 000037 had already been
-- applied locally and pushed to the linked remote project. Mirrors
-- 000015/000016's and 000035/000036's own precedent (fix a prior
-- migration's gap with a new migration, never by rewriting an
-- already-applied one).
--
-- admissions_application_answers.value had only an app-layer Zod guard
-- (`.min(1)` for required rows, `.max(5000)` for question answers) with no
-- equivalent DB-level constraint - any future service-role script or admin
-- tool writing directly to this table would bypass the one place non-blank,
-- bounded-length values were actually enforced.

alter table public.admissions_application_answers
  add constraint admissions_application_answers_value_not_blank
  check (length(trim(value)) > 0);

alter table public.admissions_application_answers
  add constraint admissions_application_answers_value_max_length
  check (char_length(value) <= 5000);
