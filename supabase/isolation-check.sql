-- Checks that agencies cannot read or change each other's book, people,
-- names, day photos or deposit photos, that nothing opens without a session,
-- and that a removed agency no longer opens for its own people.
-- Run it in the SQL editor after agencies.sql, close-ledger.sql,
-- day-photos.sql, deposit-photos.sql, cash-photos.sql, expense-photos.sql, personal-agencies.sql,
-- lottery-ledgers.sql, multi-agency.sql, full-access.sql and branches.sql, and again after any change to a policy.
-- Everything runs inside one transaction that is rolled back: the test
-- users, agencies, books and photos never stay. A leak stops the run with
-- an error that starts with FUGA. The last line says it passed.

begin;

-- Test data, written as the database owner.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000a001', 'aislamiento-a@example.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'aislamiento-b@example.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'aislamiento-c@example.invalid');

insert into public.agencies (agency_id, name) values
  ('aislamiento-a', 'Prueba A'),
  ('aislamiento-b', 'Prueba B'),
  ('aislamiento-c', 'Prueba C');

insert into public.agencies (agency_id, name, personal_user_id) values
  ('aislamiento-propia', 'Propia', '00000000-0000-4000-8000-00000000a001');

insert into public.profiles (user_id, agency_id, role, display_name, email) values
  ('00000000-0000-4000-8000-00000000a001', 'aislamiento-a', 'owner', 'Prueba A', 'aislamiento-a@example.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'aislamiento-b', 'owner', 'Prueba B', 'aislamiento-b@example.invalid');

insert into public.ledgers (agency_id, snapshot) values
  ('aislamiento-a', '{"agencyId":"aislamiento-a","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}'),
  ('aislamiento-b', '{"agencyId":"aislamiento-b","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}'),
  ('aislamiento-propia', '{"agencyId":"aislamiento-propia","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}');

insert into storage.objects (bucket_id, name) values
  ('day-photos', 'aislamiento-a/dia'),
  ('day-photos', 'aislamiento-b/dia'),
  ('deposit-photos', 'aislamiento-a/deposito'),
  ('deposit-photos', 'aislamiento-b/deposito'),
  ('day-photos', 'aislamiento-propia/dia'),
  ('deposit-photos', 'aislamiento-propia/deposito'),
  ('cash-photos', 'aislamiento-a/gasto'),
  ('cash-photos', 'aislamiento-b/gasto'),
  ('cash-photos', 'aislamiento-propia/gasto'),
  ('expense-photos', 'aislamiento-a/gasto'),
  ('expense-photos', 'aislamiento-b/gasto'),
  ('expense-photos', 'aislamiento-propia/gasto');

-- A profile or a book cannot point to an agency that does not exist.
do $$
begin
  begin
    insert into public.profiles (user_id, agency_id, role)
    values ('00000000-0000-4000-8000-00000000a003', 'aislamiento-inexistente', 'owner');
    raise exception 'FUGA: se guardó un perfil de una agencia que no existe';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.ledgers (agency_id, snapshot) values ('aislamiento-inexistente', '{}');
    raise exception 'FUGA: se guardó un libro de una agencia que no existe';
  exception when foreign_key_violation then null;
  end;
end;
$$;

-- Without a session.
set local role anon;

do $$
declare
  n integer;
begin
  begin
    select count(*) into n from public.ledgers;
    if n <> 0 then
      raise exception 'FUGA: sin sesión se leen % libros', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.profiles;
    if n <> 0 then
      raise exception 'FUGA: sin sesión se leen % perfiles', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.agencies;
    if n <> 0 then
      raise exception 'FUGA: sin sesión se leen % agencias', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'day-photos';
    if n <> 0 then
      raise exception 'FUGA: sin sesión se ven % imágenes', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'deposit-photos';
    if n <> 0 then
      raise exception 'FUGA: sin sesión se ven % imágenes de depósitos', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'cash-photos';
    if n <> 0 then
      raise exception 'FUGA: sin sesión se ven % imágenes de caja', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'expense-photos';
    if n <> 0 then
      raise exception 'FUGA: sin sesión se ven % imágenes de gastos', n;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ledgers set version = version + 1;
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: sin sesión se modifican % libros', n;
    end if;
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Each test owner, signed in, against the other agency.
set local role authenticated;

do $$
declare
  pair record;
  n integer;
begin
  for pair in
    select * from (values
      ('00000000-0000-4000-8000-00000000a001'::uuid, 'aislamiento-a', 'aislamiento-b'),
      ('00000000-0000-4000-8000-00000000a002'::uuid, 'aislamiento-b', 'aislamiento-a')
    ) as people (me, mine, other)
  loop
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', pair.me, 'role', 'authenticated')::text,
      true
    );

    -- Its own agency works, so the checks below are not passing by accident.
    select count(*) into n from public.ledgers where agency_id = pair.mine;
    if n <> 1 then
      raise exception 'La prueba no anda: % no ve su propio libro', pair.mine;
    end if;
    update public.ledgers set version = version + 1 where agency_id = pair.mine;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'La prueba no anda: % no puede guardar su libro', pair.mine;
    end if;

    -- Books.
    select count(*) into n from public.ledgers as book
    where book.agency_id <> pair.mine
      and not exists (
        select 1 from public.agencies as agency
        where agency.agency_id = book.agency_id
          and agency.personal_user_id = pair.me
      );
    if n <> 0 then
      raise exception 'FUGA: % lee % libros de otras agencias', pair.mine, n;
    end if;
    update public.ledgers set version = version + 1 where agency_id = pair.other;
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: % modifica el libro de %', pair.mine, pair.other;
    end if;
    begin
      insert into public.ledgers (agency_id, snapshot) values ('aislamiento-c', '{}');
      raise exception 'FUGA: % crea el libro de otra agencia', pair.mine;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.ledgers set agency_id = 'aislamiento-c' where agency_id = pair.mine;
      raise exception 'FUGA: % pasa su libro a otra agencia', pair.mine;
    exception when insufficient_privilege then null;
    end;

    -- People.
    select count(*) into n from public.profiles where agency_id <> pair.mine;
    if n <> 0 then
      raise exception 'FUGA: % lee % perfiles de otras agencias', pair.mine, n;
    end if;
    begin
      update public.profiles set agency_id = pair.other where user_id = pair.me;
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'FUGA: % se cambia de agencia', pair.mine;
      end if;
    exception when insufficient_privilege then null;
    end;
    begin
      update public.profiles set can_create_agencies = true where user_id = pair.me;
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'FUGA: % se da permiso para crear agencias', pair.mine;
      end if;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.profiles (user_id, agency_id, role)
      values ('00000000-0000-4000-8000-00000000a003', pair.other, 'owner');
      raise exception 'FUGA: % mete una persona en %', pair.mine, pair.other;
    exception when insufficient_privilege then null;
    end;

    -- Agency names.
    select count(*) into n from public.agencies as agency
    where agency.agency_id <> pair.mine
      and agency.personal_user_id is distinct from pair.me;
    if n <> 0 then
      raise exception 'FUGA: % lee % agencias ajenas', pair.mine, n;
    end if;
    begin
      update public.agencies set name = 'Cambiada' where agency_id = pair.other;
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'FUGA: % cambia el nombre de %', pair.mine, pair.other;
      end if;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.agencies (agency_id, name) values ('aislamiento-nueva', 'Nueva');
      raise exception 'FUGA: % crea una agencia sin la función', pair.mine;
    exception when insufficient_privilege then null;
    end;

    -- Day photos.
    select count(*) into n from storage.objects
    where bucket_id = 'day-photos' and name = pair.mine || '/dia';
    if n <> 1 then
      raise exception 'La prueba no anda: % no ve su propia imagen', pair.mine;
    end if;
    select count(*) into n from storage.objects as photo
    where photo.bucket_id = 'day-photos'
      and (storage.foldername(photo.name))[1] is distinct from pair.mine
      and not exists (
        select 1 from public.agencies as agency
        where agency.agency_id = (storage.foldername(photo.name))[1]
          and agency.personal_user_id = pair.me
      );
    if n <> 0 then
      raise exception 'FUGA: % ve % imágenes de otras agencias', pair.mine, n;
    end if;
    begin
      insert into storage.objects (bucket_id, name) values ('day-photos', pair.other || '/intruso');
      raise exception 'FUGA: % sube una imagen en la carpeta de %', pair.mine, pair.other;
    exception when insufficient_privilege then null;
    end;
    update storage.objects set name = pair.mine || '/robada'
    where bucket_id = 'day-photos' and name = pair.other || '/dia';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: % se lleva la imagen de %', pair.mine, pair.other;
    end if;

    -- Deposit photos.
    select count(*) into n from storage.objects
    where bucket_id = 'deposit-photos' and name = pair.mine || '/deposito';
    if n <> 1 then
      raise exception 'La prueba no anda: % no ve su propia imagen de depósito', pair.mine;
    end if;
    select count(*) into n from storage.objects as photo
    where photo.bucket_id = 'deposit-photos'
      and (storage.foldername(photo.name))[1] is distinct from pair.mine
      and not exists (
        select 1 from public.agencies as agency
        where agency.agency_id = (storage.foldername(photo.name))[1]
          and agency.personal_user_id = pair.me
      );
    if n <> 0 then
      raise exception 'FUGA: % ve % imágenes de depósito de otras agencias', pair.mine, n;
    end if;
    begin
      insert into storage.objects (bucket_id, name) values ('deposit-photos', pair.other || '/intruso');
      raise exception 'FUGA: % sube una imagen de depósito en la carpeta de %', pair.mine, pair.other;
    exception when insufficient_privilege then null;
    end;
    update storage.objects set name = pair.mine || '/robada-deposito'
    where bucket_id = 'deposit-photos' and name = pair.other || '/deposito';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: % se lleva la imagen de depósito de %', pair.mine, pair.other;
    end if;

    -- Cash photos.
    select count(*) into n from storage.objects
    where bucket_id = 'cash-photos' and name = pair.mine || '/gasto';
    if n <> 1 then
      raise exception 'La prueba no anda: % no ve su propia imagen de caja', pair.mine;
    end if;
    select count(*) into n from storage.objects as photo
    where photo.bucket_id = 'cash-photos'
      and (storage.foldername(photo.name))[1] is distinct from pair.mine
      and not exists (
        select 1 from public.agencies as agency
        where agency.agency_id = (storage.foldername(photo.name))[1]
          and agency.personal_user_id = pair.me
      );
    if n <> 0 then
      raise exception 'FUGA: % ve % imágenes de caja de otras agencias', pair.mine, n;
    end if;
    begin
      insert into storage.objects (bucket_id, name) values ('cash-photos', pair.other || '/intruso');
      raise exception 'FUGA: % sube una imagen de caja en la carpeta de %', pair.mine, pair.other;
    exception when insufficient_privilege then null;
    end;
    update storage.objects set name = pair.mine || '/robada-caja'
    where bucket_id = 'cash-photos' and name = pair.other || '/gasto';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: % se lleva la imagen de caja de %', pair.mine, pair.other;
    end if;

    -- Expense photos.
    select count(*) into n from storage.objects
    where bucket_id = 'expense-photos' and name = pair.mine || '/gasto';
    if n <> 1 then
      raise exception 'La prueba no anda: % no ve su propia imagen de gasto', pair.mine;
    end if;
    select count(*) into n from storage.objects as photo
    where photo.bucket_id = 'expense-photos'
      and (storage.foldername(photo.name))[1] is distinct from pair.mine
      and not exists (
        select 1 from public.agencies as agency
        where agency.agency_id = (storage.foldername(photo.name))[1]
          and agency.personal_user_id = pair.me
      );
    if n <> 0 then
      raise exception 'FUGA: % ve % imágenes de gastos de otras agencias', pair.mine, n;
    end if;
    begin
      insert into storage.objects (bucket_id, name) values ('expense-photos', pair.other || '/intruso');
      raise exception 'FUGA: % sube una imagen de gasto en la carpeta de %', pair.mine, pair.other;
    exception when insufficient_privilege then null;
    end;
    update storage.objects set name = pair.mine || '/robada-gasto'
    where bucket_id = 'expense-photos' and name = pair.other || '/gasto';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: % se lleva la imagen de gasto de %', pair.mine, pair.other;
    end if;
  end loop;
end;
$$;

-- The personal agency belongs to A. A can use it. B cannot. A still cannot see B.
do $$
declare
  n integer;
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a001', 'role', 'authenticated')::text,
    true
  );

  select count(*) into n from public.ledgers where agency_id = 'aislamiento-propia';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve su agencia de prueba';
  end if;
  update public.ledgers set version = version + 1 where agency_id = 'aislamiento-propia';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no puede guardar su agencia de prueba';
  end if;
  select count(*) into n from public.agencies where agency_id = 'aislamiento-propia';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve el nombre de su agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'day-photos' and name = 'aislamiento-propia/dia';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve la imagen de su agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'deposit-photos' and name = 'aislamiento-propia/deposito';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve la imagen de depósito de su agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'cash-photos' and name = 'aislamiento-propia/gasto';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve la imagen de caja de su agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'expense-photos' and name = 'aislamiento-propia/gasto';
  if n <> 1 then
    raise exception 'La prueba no anda: el dueño no ve la imagen de gasto de su agencia de prueba';
  end if;
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-b';
  if n <> 0 then
    raise exception 'FUGA: el dueño de una prueba lee el libro de otra agencia';
  end if;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a002', 'role', 'authenticated')::text,
    true
  );

  select count(*) into n from public.ledgers where agency_id = 'aislamiento-propia';
  if n <> 0 then
    raise exception 'FUGA: otra persona lee la agencia de prueba';
  end if;
  update public.ledgers set version = version + 1 where agency_id = 'aislamiento-propia';
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'FUGA: otra persona modifica la agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'day-photos' and name = 'aislamiento-propia/dia';
  if n <> 0 then
    raise exception 'FUGA: otra persona ve la imagen de la agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'deposit-photos' and name = 'aislamiento-propia/deposito';
  if n <> 0 then
    raise exception 'FUGA: otra persona ve la imagen de depósito de la agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'cash-photos' and name = 'aislamiento-propia/gasto';
  if n <> 0 then
    raise exception 'FUGA: otra persona ve la imagen de caja de la agencia de prueba';
  end if;
  select count(*) into n from storage.objects
  where bucket_id = 'expense-photos' and name = 'aislamiento-propia/gasto';
  if n <> 0 then
    raise exception 'FUGA: otra persona ve la imagen de gasto de la agencia de prueba';
  end if;
  begin
    insert into storage.objects (bucket_id, name) values ('day-photos', 'aislamiento-propia/intruso');
    raise exception 'FUGA: otra persona sube una imagen en la agencia de prueba';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('deposit-photos', 'aislamiento-propia/intruso');
    raise exception 'FUGA: otra persona sube una imagen de depósito en la agencia de prueba';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('cash-photos', 'aislamiento-propia/intruso');
    raise exception 'FUGA: otra persona sube una imagen de caja en la agencia de prueba';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('expense-photos', 'aislamiento-propia/intruso');
    raise exception 'FUGA: otra persona sube una imagen de gasto en la agencia de prueba';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- One account in two agencies (multi-agency.sql): A is owner of A and operator of C.
-- It opens both books, never a third, and as an operator it does not see C's people.
reset role;
insert into public.profiles (user_id, agency_id, role, display_name, email) values
  ('00000000-0000-4000-8000-00000000a001', 'aislamiento-c', 'operator', 'Prueba A', 'aislamiento-a@example.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'aislamiento-c', 'owner', 'Prueba C', 'aislamiento-c@example.invalid');
insert into public.ledgers (agency_id, snapshot) values
  ('aislamiento-c', '{"agencyId":"aislamiento-c","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}');
set local role authenticated;

do $$
declare
  n integer;
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a001', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id in ('aislamiento-a', 'aislamiento-c');
  if n <> 2 then
    raise exception 'La prueba no anda: una cuenta en dos agencias lee % de sus dos libros', n;
  end if;
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-b';
  if n <> 0 then
    raise exception 'FUGA: una cuenta en dos agencias lee el libro de una tercera';
  end if;
  select count(*) into n from public.profiles
  where agency_id = 'aislamiento-c' and user_id <> '00000000-0000-4000-8000-00000000a001';
  if n <> 0 then
    raise exception 'FUGA: el operador de C, que es dueño de A, ve % personas de C', n;
  end if;
  begin
    insert into public.lottery_ledgers (agency_id, snapshot)
    values ('aislamiento-c', '{"agencyId":"aislamiento-c"}');
    raise exception 'FUGA: el operador de C, que es dueño de A, abre la lotería de C';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.user_id_for_email('aislamiento-b@example.invalid');
    raise exception 'FUGA: una sesión busca cuentas por correo';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
delete from public.profiles where agency_id = 'aislamiento-c';
delete from public.ledgers where agency_id = 'aislamiento-c';

-- Full access (full-access.sql): A gets the mark. It uses B, a real agency it is
-- not in, as owner. It never opens B's test agency nor a removed agency.
insert into public.agencies (agency_id, name, personal_user_id) values
  ('aislamiento-propia-b', 'Propia B', '00000000-0000-4000-8000-00000000a002');
insert into public.ledgers (agency_id, snapshot) values
  ('aislamiento-propia-b', '{"agencyId":"aislamiento-propia-b","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}'),
  ('aislamiento-c', '{"agencyId":"aislamiento-c","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}');
update public.agencies set archived_at = now() where agency_id = 'aislamiento-c';
update public.profiles set can_access_all_agencies = true
where user_id = '00000000-0000-4000-8000-00000000a001';
set local role authenticated;

do $$
declare
  n integer;
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a001', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-b';
  if n <> 1 then
    raise exception 'La prueba no anda: con acceso total no se lee el libro de B';
  end if;
  update public.ledgers set version = version + 1 where agency_id = 'aislamiento-b';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'La prueba no anda: con acceso total no se guarda el libro de B';
  end if;
  select count(*) into n from public.profiles where agency_id = 'aislamiento-b';
  if n <> 1 then
    raise exception 'La prueba no anda: con acceso total no se ve la gente de B';
  end if;
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-propia-b';
  if n <> 0 then
    raise exception 'FUGA: con acceso total se lee la agencia de prueba de otra persona';
  end if;
  select count(*) into n from storage.objects where name like 'aislamiento-propia-b/%';
  if n <> 0 then
    raise exception 'FUGA: con acceso total se ven imágenes de la agencia de prueba de otra persona';
  end if;
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-c';
  if n <> 0 then
    raise exception 'FUGA: con acceso total se lee una agencia quitada';
  end if;

  -- Without the mark, B still cannot see A.
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a002', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-a';
  if n <> 0 then
    raise exception 'FUGA: sin acceso total, B lee el libro de A';
  end if;
  begin
    update public.profiles set can_access_all_agencies = true
    where user_id = '00000000-0000-4000-8000-00000000a002';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: B se da acceso total';
    end if;
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
update public.profiles set can_access_all_agencies = false
where user_id = '00000000-0000-4000-8000-00000000a001';
update public.agencies set archived_at = null where agency_id = 'aislamiento-c';
delete from public.ledgers where agency_id in ('aislamiento-c', 'aislamiento-propia-b');
delete from public.agencies where agency_id = 'aislamiento-propia-b';

-- A branch is another agency. B does not see A's branch, and someone who is
-- only in the branch does not see the main agency.
reset role;
insert into public.agencies (agency_id, name, branch_of, created_by) values
  ('aislamiento-a-centro', 'Prueba A Centro', 'aislamiento-a', '00000000-0000-4000-8000-00000000a001');
insert into public.profiles (user_id, agency_id, role, display_name, email) values
  ('00000000-0000-4000-8000-00000000a001', 'aislamiento-a-centro', 'owner', 'Prueba A', 'aislamiento-a@example.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'aislamiento-a-centro', 'operator', 'Prueba C', 'aislamiento-c@example.invalid');
insert into public.ledgers (agency_id, snapshot) values
  ('aislamiento-a-centro', '{"agencyId":"aislamiento-a-centro","month":"2026-10","days":[],"deposits":[],"expenses":[],"openingBalances":[]}');
set local role authenticated;

do $$
declare
  n integer;
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a002', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-a-centro';
  if n <> 0 then
    raise exception 'FUGA: B lee el libro de la sucursal de A';
  end if;
  select count(*) into n from public.agencies where agency_id = 'aislamiento-a-centro';
  if n <> 0 then
    raise exception 'FUGA: B lee el nombre de la sucursal de A';
  end if;
  select count(*) into n from public.profiles where agency_id = 'aislamiento-a-centro';
  if n <> 0 then
    raise exception 'FUGA: B lee las personas de la sucursal de A';
  end if;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a003', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-a';
  if n <> 0 then
    raise exception 'FUGA: un operador de la sucursal lee el libro de la principal';
  end if;
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-a-centro';
  if n <> 1 then
    raise exception 'La prueba no anda: el operador de la sucursal no lee su libro';
  end if;
  begin
    update public.agencies set branch_of = null where agency_id = 'aislamiento-a-centro';
    get diagnostics n = row_count;
    if n <> 0 then
      raise exception 'FUGA: un operador cambia de qué agencia es la sucursal';
    end if;
  exception when insufficient_privilege then null;
  end;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a001', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id in ('aislamiento-a', 'aislamiento-a-centro');
  if n <> 2 then
    raise exception 'La prueba no anda: el dueño no lee la principal y la sucursal';
  end if;
  begin
    insert into public.agencies (agency_id, name, branch_of, created_by)
    values ('aislamiento-a-otra', 'Prueba A Otra', 'aislamiento-a', '00000000-0000-4000-8000-00000000a001');
    raise exception 'FUGA: un dueño abre una sucursal sin la función';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
delete from public.ledgers where agency_id = 'aislamiento-a-centro';
delete from public.profiles where agency_id = 'aislamiento-a-centro';
delete from public.agencies where agency_id = 'aislamiento-a-centro';

-- A removed agency keeps its rows, but its own people no longer open them.
reset role;
update public.agencies set archived_at = now() where agency_id = 'aislamiento-a';
set local role authenticated;

do $$
declare
  n integer;
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a001', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-a';
  if n <> 0 then
    raise exception 'FUGA: una agencia quitada todavía lee su libro';
  end if;
  update public.ledgers set version = version + 1 where agency_id = 'aislamiento-a';
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'FUGA: una agencia quitada todavía guarda su libro';
  end if;
  select count(*) into n from public.agencies where agency_id = 'aislamiento-a';
  if n <> 0 then
    raise exception 'FUGA: una agencia quitada todavía lee su nombre';
  end if;
  select count(*) into n from storage.objects where name like 'aislamiento-a/%';
  if n <> 0 then
    raise exception 'FUGA: una agencia quitada todavía ve % imágenes', n;
  end if;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-00000000a002', 'role', 'authenticated')::text,
    true
  );
  select count(*) into n from public.ledgers where agency_id = 'aislamiento-b';
  if n <> 1 then
    raise exception 'La prueba no anda: quitar una agencia le cerró el libro a otra';
  end if;
end;
$$;

reset role;
do $$
begin
  if not exists (select 1 from public.ledgers where agency_id = 'aislamiento-a') then
    raise exception 'La prueba no anda: quitar la agencia borró su libro';
  end if;
end;
$$;

rollback;

select 'Aislamiento correcto: ninguna agencia lee ni toca lo de otra, y sin sesión no se ve nada.' as resultado;
