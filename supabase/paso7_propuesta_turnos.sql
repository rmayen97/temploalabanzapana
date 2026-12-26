-- =====================================================================
--  PASO 7 — Propuesta automática de turnos
--  Pegar completo en Supabase → SQL Editor → Run. Seguro de repetir.
--  Requiere los pasos 2, 3 y 6.
--
--  Prepara los próximos domingos (AM y PM) siguiendo la rotación. NO carga
--  nada sola: el admin la revisa en la app (Admin) y la aprueba.
--  El correo de los lunes ("el calendario se está acabando") la incluye.
--
--  Reglas:
--   * Semanas alternadas: una con Raquel de voz lead en PM, otra con Herdy.
--   * AM siempre con voz lead bilingüe: Will; si no está, Raquel o Herdy
--     (de preferencia quien no lidera el PM de ese día) y se suma guitarra.
--   * No propone a quien tenga ausencia aprobada o pendiente: busca suplente,
--     de preferencia alguien que no sirva ya ese mismo día.
--   * Nadie aparece dos veces en el mismo servicio.
--   * Si no hay suplente, el puesto sale "sin asignar".
-- =====================================================================

create table if not exists privado.rotacion_base (
  semana         text not null check (semana in ('Raquel', 'Herdy')),  -- quién lidera el PM
  turno          text not null check (turno in ('AM', 'PM')),
  orden          int  not null,
  funcion        text not null,
  rol            text not null,
  colaborador_id bigint not null,
  primary key (semana, turno, orden)
);
create table if not exists privado.rotacion_suplentes (
  funcion        text not null,
  colaborador_id bigint not null,
  prioridad      int  not null,
  primary key (funcion, colaborador_id)
);

-- Solo se llenan la primera vez, para no pisar ajustes posteriores.
insert into privado.rotacion_base
select * from (values
  ('Raquel','AM',1,'bilingue','Voz Bilingüe, Guitarra',1::bigint), -- Will
  ('Raquel','AM',2,'apoyo','Voz de Apoyo',5),       -- Herdy
  ('Raquel','AM',4,'bajo','Bajo',4),                -- Sam
  ('Raquel','AM',5,'percusion','Percusión',3),      -- Yonatan
  ('Raquel','PM',1,'lead','Voz Lead',9),            -- Raquel
  ('Raquel','PM',2,'apoyo','Voz de Apoyo',2),       -- Sherly
  ('Raquel','PM',3,'guitarra','Guitarra',8),        -- Daniel
  ('Raquel','PM',4,'bajo','Bajo',4),                -- Sam
  ('Raquel','PM',5,'percusion','Percusión',3),      -- Yonatan
  ('Herdy','AM',1,'bilingue','Voz Bilingüe, Guitarra',1),
  ('Herdy','AM',2,'apoyo','Voz de Apoyo',2),
  ('Herdy','AM',4,'bajo','Bajo',8),
  ('Herdy','AM',5,'percusion','Percusión',3),
  ('Herdy','PM',1,'lead','Voz Lead',5),
  ('Herdy','PM',2,'apoyo','Voz de Apoyo',6),        -- Pablo
  ('Herdy','PM',3,'guitarra','Guitarra',7),         -- Rodrigo
  ('Herdy','PM',4,'bajo','Bajo',8),
  ('Herdy','PM',5,'percusion','Percusión',3)
) v where not exists (select 1 from privado.rotacion_base);

-- Angely (10) no está mientras siga fuera temporalmente. Cuando regrese:
--   insert into privado.rotacion_suplentes values ('percusion', 10, 1);
insert into privado.rotacion_suplentes
select * from (values
  ('bilingue',9::bigint,1), ('bilingue',5,2),
  ('lead',9,1), ('lead',5,2),
  ('apoyo',2,1), ('apoyo',6,2), ('apoyo',5,3), ('apoyo',8,4),
  ('guitarra',7,1), ('guitarra',8,2), ('guitarra',4,3),
  ('bajo',4,1), ('bajo',8,2), ('bajo',7,3),
  ('percusion',3,1), ('percusion',12,2)             -- Jairo, solo si falta Yonatan
) v where not exists (select 1 from privado.rotacion_suplentes);

create or replace function privado.esta_disponible(p_id bigint, p_fecha date, p_turno text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.ausencias a
     where a.colaborador_id = p_id and a.fecha = p_fecha
       and coalesce(a.turno, 'Ambos') in ('Ambos', p_turno)
       and coalesce(trim(a.estado), 'Pendiente') not in ('Rechazada', 'Rechazado'));
$$;

create or replace function privado.proponer_turnos(p_semanas int default 4)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  hoy      date := (now() at time zone 'America/Guatemala')::date;
  ultima   date;
  lider    bigint;
  v_sem    text;
  f        date;
  v_turno  text;
  puestos  jsonb;
  p        jsonb;
  elegido  bigint;
  usados   bigint[];   -- ya puestos en este servicio
  del_dia  bigint[];   -- ya puestos en el otro servicio del día
  v_rol    text;
  salida   jsonb := '[]';
begin
  select max(fecha) into ultima from public.turnos
   where colaborador_id <> 11 and extract(dow from fecha) = 0;

  -- Sigue la alternancia desde el último PM con voz lead de Raquel o Herdy
  select colaborador_id into lider from public.turnos
   where turno = 'PM' and rol ilike 'Voz Lead%' and colaborador_id in (5, 9)
     and extract(dow from fecha) = 0
   order by fecha desc limit 1;
  v_sem := case when lider = 9 then 'Herdy' else 'Raquel' end;

  -- Primer domingo sin turnos, de hoy en adelante
  f := greatest(coalesce(ultima + 7, hoy), hoy + ((7 - extract(dow from hoy)::int) % 7));

  for i in 1 .. least(greatest(coalesce(p_semanas, 4), 1), 12) loop
    del_dia := '{}';
    foreach v_turno in array array['PM', 'AM'] loop   -- PM primero: define quién lidera
      usados := '{}';
      select jsonb_agg(to_jsonb(r) order by r.orden) into puestos
        from privado.rotacion_base r where r.semana = v_sem and r.turno = v_turno;

      -- AM sin Will: lidera otra persona bilingüe y hace falta guitarrista
      if v_turno = 'AM' and not exists (
           select 1 from jsonb_array_elements(puestos) x
            where x->>'funcion' = 'bilingue'
              and privado.esta_disponible((x->>'colaborador_id')::bigint, f, 'AM')) then
        puestos := puestos || jsonb_build_array(jsonb_build_object(
          'orden', 3, 'funcion', 'guitarra', 'rol', 'Guitarra', 'colaborador_id', null));
      end if;

      for p in select x from jsonb_array_elements(puestos) x order by (x->>'orden')::int loop
        elegido := (p->>'colaborador_id')::bigint;
        v_rol   := p->>'rol';
        if elegido is null or elegido = any(usados)
           or not privado.esta_disponible(elegido, f, v_turno) then
          select s.colaborador_id into elegido
            from privado.rotacion_suplentes s
           where s.funcion = p->>'funcion'
             and s.colaborador_id <> all(usados)
             and privado.esta_disponible(s.colaborador_id, f, v_turno)
           order by
             -- no quitarle a otro puesto del mismo servicio a su titular
             (p->>'funcion' not in ('bilingue', 'lead') and exists (
                select 1 from jsonb_array_elements(puestos) o
                 where (o->>'colaborador_id')::bigint = s.colaborador_id
                   and (o->>'orden')::int > (p->>'orden')::int)),
             s.colaborador_id = any(del_dia),
             s.prioridad
           limit 1;
          if p->>'funcion' = 'bilingue' then v_rol := 'Voz Bilingüe'; end if;
        end if;

        if elegido is not null then usados := usados || elegido; end if;
        salida := salida || jsonb_build_object(
          'fecha', f, 'turno', v_turno, 'orden', (p->>'orden')::int, 'rol', v_rol,
          'colaborador_id', elegido,
          'nombre', (select c.nombre from public.colaboradores c where c.id = elegido),
          'cubre_a', (select c.nombre from public.colaboradores c
                       where c.id = (p->>'colaborador_id')::bigint
                         and c.id is distinct from elegido));
      end loop;
      del_dia := del_dia || usados;
    end loop;
    f := f + 7;
    v_sem := case v_sem when 'Raquel' then 'Herdy' else 'Raquel' end;
  end loop;

  return (select coalesce(jsonb_agg(x order by x->>'fecha', x->>'turno', (x->>'orden')::int), '[]')
            from jsonb_array_elements(salida) x);
end $$;

-- ---------------------------------------------------------------------
-- Lo que usa la app (con contraseña de admin)
-- ---------------------------------------------------------------------
create or replace function public.admin_propuesta_turnos(p_pass text, p_semanas int default 4)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform privado.verificar_admin(p_pass);
  return privado.proponer_turnos(p_semanas);
end $$;

-- Carga exactamente lo que el admin vio. Omite servicios que ya tengan a alguien.
create or replace function public.admin_aplicar_propuesta(p_pass text, p_items jsonb)
returns setof public.turnos language plpgsql security definer set search_path = '' as $$
begin
  perform privado.verificar_admin(p_pass);
  perform pg_advisory_xact_lock(hashtext('admin_aplicar_propuesta'));
  return query
    insert into public.turnos (fecha, turno, colaborador_id, rol, notas)
    select i.fecha, i.turno, i.colaborador_id, i.rol, ''
      from jsonb_to_recordset(p_items) as i(fecha date, turno text, colaborador_id bigint, rol text)
     where i.colaborador_id is not null and i.turno in ('AM', 'PM')
       and not exists (select 1 from public.turnos t where t.fecha = i.fecha and t.turno = i.turno)
    returning *;
end $$;

-- ---------------------------------------------------------------------
-- El aviso de los lunes ahora lleva la propuesta
-- ---------------------------------------------------------------------
create or replace function privado.revisar_calendario(p_forzar boolean default false)
returns int language plpgsql security definer set search_path = '' as $$
declare
  hoy     date := (now() at time zone 'America/Guatemala')::date;
  limite  int;
  ultima  date;
  quedan  int;
begin
  select aviso_calendario_dias into limite from privado.notif_config where id = 1;

  select max(fecha) into ultima from public.turnos
   where colaborador_id <> 11 and extract(dow from fecha) = 0;

  if not p_forzar and ultima is not null and ultima - hoy > coalesce(limite, 21) then
    return 0;
  end if;

  select count(distinct fecha) into quedan from public.turnos
   where colaborador_id <> 11 and extract(dow from fecha) = 0 and fecha >= hoy;

  insert into privado.notificaciones (destinatario_id, tipo, datos)
  values (null, 'calendario_por_acabar',
          jsonb_build_object('ultima_fecha', ultima,
                             'dias_restantes', ultima - hoy,
                             'domingos_restantes', quedan,
                             'propuesta', privado.proponer_turnos(4)));
  return 1;
end $$;

revoke all on all functions in schema privado from public, anon, authenticated;
revoke all on function public.admin_propuesta_turnos(text, int),
                       public.admin_aplicar_propuesta(text, jsonb) from public;
grant execute on function public.admin_propuesta_turnos(text, int),
                          public.admin_aplicar_propuesta(text, jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';

-- =====================================================================
--  Útiles:
--   select * from jsonb_to_recordset(privado.proponer_turnos(4))
--     as x(fecha date, turno text, rol text, nombre text, cubre_a text);  -- verla
--   select privado.revisar_calendario(true);                              -- mandarte el correo YA
-- =====================================================================
