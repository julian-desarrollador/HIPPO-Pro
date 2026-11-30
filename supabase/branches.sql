-- Branches: an owner opens another agency from their account (open-branch).
-- Run once in the SQL editor, after multi-agency.sql. Safe to run again.
-- Then run isolation-check.sql: it must end without FUGA.
--
-- A branch is an agency like any other: its own books, people and photos,
-- under the same rules. branch_of points to the main agency of the group;
-- groups stay flat. created_by is who opened it: it counts toward the limit
-- of branches per account, and tells Julián whom to bill. Only the functions
-- write them, with the service role.

alter table public.agencies
  add column if not exists branch_of text references public.agencies (agency_id);

alter table public.agencies
  add column if not exists created_by uuid references auth.users (id);

create index if not exists agencies_branch_of_idx on public.agencies (branch_of);
create index if not exists agencies_created_by_idx on public.agencies (created_by);
