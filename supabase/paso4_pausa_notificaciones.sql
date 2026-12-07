-- =====================================================================
--  PASO 4 — Pausar los avisos por correo desde la app (Admin)
--  Pegar completo en Supabase → SQL Editor → Run. Seguro de repetir.
--
--  En pausa, los cambios se siguen anotando en la cola pero no se envían.
--  Al reanudar, el admin elige entre:
--    · enviar lo acumulado (cada persona recibe un solo resumen), o
--    · descartar lo que se generó durante la pausa.
-- =====================================================================

alter table privado.notif_config add column if not exists pausado_desde timestamptz;

create or replace function public.admin_notif_estado(p_pass text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cfg privado.notif_config;
begin
  perform privado.verificar_admin(p_pass);
  select * into cfg from privado.notif_config where id = 1;
  return jsonb_build_object(
    'activo',        coalesce(cfg.activo, false),
    'pausado_desde', cfg.pausado_desde,
    'retenidos',     (select count(*) from privado.notificaciones where enviado_at is null),
    'en_pausa',      (select count(*) from privado.notificaciones
                       where enviado_at is null and cfg.pausado_desde is not null
                         and creado >= cfg.pausado_desde));
end $$;

create or replace function public.admin_notif_pausar(p_pass text, p_pausar boolean, p_descartar boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare desde timestamptz;
begin
  perform privado.verificar_admin(p_pass);
  if p_pausar then
    update privado.notif_config
       set activo = false, pausado_desde = coalesce(pausado_desde, now())
     where id = 1;
  else
    select pausado_desde into desde from privado.notif_config where id = 1;
    if p_descartar and desde is not null then
      update privado.notificaciones
         set enviado_at = now(), nota = 'descartado (pausa)'
       where enviado_at is null and creado >= desde;
    end if;
    update privado.notif_config set activo = true, pausado_desde = null where id = 1;
  end if;
  return public.admin_notif_estado(p_pass);
end $$;

grant execute on function public.admin_notif_estado(text),
                          public.admin_notif_pausar(text, boolean, boolean)
  to anon, authenticated;

notify pgrst, 'reload schema';
