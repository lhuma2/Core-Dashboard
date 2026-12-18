-- Residential windows add-on can be "ad hoc": priced on the quote, but only charged when the client asks for it.
-- hub_accept_home_quote copies the quote's windows freq onto the home, so the home has to allow it too.
alter table public.homes drop constraint if exists homes_windows_freq_check;
alter table public.homes add constraint homes_windows_freq_check
  check (windows_freq is null or windows_freq in ('each', 'monthly', 'quarterly', 'once', 'adhoc'));

-- The accept function's history note words each windows frequency; add ad hoc, otherwise the note comes out null
-- and the accept fails. Changes only that one line of whatever definition is live.
do $$
declare
  fn  regprocedure := 'public.hub_accept_home_quote(text,text,text,text,date,jsonb)'::regprocedure;
  def text := pg_get_functiondef(fn);
  old text := '"once":"once only, on the first clean"}';
  new text := '"once":"once only, on the first clean","adhoc":"ad hoc, only when asked"}';
begin
  if position(new in def) > 0 then return; end if;  -- already done
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then
    raise exception 'hub_accept_home_quote: windows words not found exactly once, not changed';
  end if;
  execute replace(def, old, new);
end $$;
