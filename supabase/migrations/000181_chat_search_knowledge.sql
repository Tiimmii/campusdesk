-- Landing-bot retrieval (AD-7): rank knowledge chunks for a natural-language
-- question. Words are OR-ed so a long question still matches, and a minimum
-- rank returns nothing rather than a weak guess.
create or replace function public.chat_search_knowledge(
  p_query text,
  p_limit integer default 3,
  p_min_rank real default 0.02
)
returns table (slug text, title text, body text, rank real)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  words text[];
  tsq tsquery;
begin
  select array_agg(distinct w)
    into words
  from regexp_split_to_table(lower(coalesce(p_query, '')), '[^a-z0-9]+') as w
  where length(w) > 2;

  if words is null or array_length(words, 1) is null then
    return;
  end if;

  tsq := to_tsquery('english', array_to_string(words, ' | '));
  if tsq is null or numnode(tsq) = 0 then
    return;
  end if;

  return query
  select c.slug, c.title, c.body, ts_rank(c.tsv, tsq)::real as rank
  from public.chat_knowledge_chunks c
  where c.tsv @@ tsq and ts_rank(c.tsv, tsq) >= p_min_rank
  order by rank desc
  limit greatest(least(p_limit, 5), 1);
end;
$$;

revoke all on function public.chat_search_knowledge(text, integer, real) from public, anon, authenticated;
grant execute on function public.chat_search_knowledge(text, integer, real) to service_role;
