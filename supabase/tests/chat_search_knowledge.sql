begin;

select plan(6);

delete from public.chat_knowledge_chunks;
insert into public.chat_knowledge_chunks (slug, title, body) values
  ('t-fees', 'Fees and balances', 'Schools set up fee structures and record payments, including online payments through Paystack.'),
  ('t-exams', 'Taking an exam', 'Students take timed exams in the browser and answers autosave as they go.');

select is(
  (select slug from public.chat_search_knowledge('does it support online payments', 3, 0.0) limit 1),
  't-fees',
  'a natural-language question finds the matching chunk'
);
select is(
  (select slug from public.chat_search_knowledge('what happens if a student loses internet during an exam', 3, 0.0) limit 1),
  't-exams',
  'words are OR-ed so a long question still matches'
);
select is(
  (select count(*)::int from public.chat_search_knowledge('what is the weather in lagos', 3, 0.15)),
  0,
  'an unrelated question returns nothing above the minimum rank'
);
select is(
  (select count(*)::int from public.chat_search_knowledge('   ', 3, 0.0)),
  0,
  'an empty query returns nothing'
);
select ok(
  not has_function_privilege('anon', 'public.chat_search_knowledge(text,integer,real)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.chat_search_knowledge(text,integer,real)', 'EXECUTE'),
  'search is not callable by anon or authenticated'
);
select ok(
  has_function_privilege('service_role', 'public.chat_search_knowledge(text,integer,real)', 'EXECUTE'),
  'search is callable by the service role'
);

select * from finish();
rollback;
