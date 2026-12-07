-- =====================================================================
--  PASO 6 — Aviso al admin cuando se acaba el calendario de turnos
--  Pegar completo en Supabase → SQL Editor → Run. Seguro de repetir.
--
--  Cada lunes a las 9:00 am (Guatemala) revisa hasta cuándo hay turnos.
--  Si al calendario le quedan 21 días o menos, te manda un correo.
--  Se repite cada lunes hasta que cargues más turnos.
-- =====================================================================

alter table privado.notif_config
  add column if not exists aviso_calendario_dias int not null default 21;

create or replace function privado.revisar_calendario(p_forzar boolean default false)
returns int language plpgsql security definer set search_path = '' as $$
declare
  hoy     date := (now() at time zone 'America/Guatemala')::date;
  limite  int;
  ultima  date;
  quedan  int;
begin
  select aviso_calendario_dias into limite from privado.notif_config where id = 1;

  -- Último domingo con turnos de personas (sin contar ensayos)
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
                             'domingos_restantes', quedan));
  return 1;
end $$;

revoke all on function privado.revisar_calendario(boolean) from public, anon, authenticated;

select cron.schedule('notif-calendario', '0 15 * * 1', $$select privado.revisar_calendario()$$); -- lunes 9:00 GT

-- =====================================================================
--  Útiles:
--   select privado.revisar_calendario(true);   -- mandarte el aviso YA (prueba)
--   update privado.notif_config set aviso_calendario_dias = 28 where id = 1;  -- avisar con 4 semanas
-- =====================================================================
