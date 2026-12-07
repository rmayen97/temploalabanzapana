-- =====================================================================
--  PASO 5 — Correo de bienvenida a los avisos (Templo Alabanza · Turnos)
--  Pegar completo en Supabase → SQL Editor → Run. Seguro de repetir.
--  Esto NO envía nada todavía (ver "ENVIAR" al final).
-- =====================================================================

-- Encola la bienvenida para una persona (p_id) o para todo el equipo (null).
-- Incluye sus próximos 3 turnos. Omite ENSAYO GENERAL y a quien no tiene correo.
create or replace function privado.encolar_bienvenida(p_id bigint default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  hoy date := (now() at time zone 'America/Guatemala')::date;
  n   int;
begin
  insert into privado.notificaciones (destinatario_id, tipo, datos)
  select c.id, 'bienvenida',
         jsonb_build_object('proximos', coalesce((
           select jsonb_agg(jsonb_build_object('fecha', x.fecha, 'turno', x.turno, 'rol', x.rol) order by x.fecha, x.turno)
             from (select t.fecha, t.turno, t.rol from public.turnos t
                    where t.colaborador_id = c.id and t.fecha >= hoy
                    order by t.fecha, t.turno limit 3) x), '[]'::jsonb))
    from public.colaboradores c
   where c.id <> 11
     and coalesce(c.email, '') <> ''
     and (p_id is null or c.id = p_id);
  get diagnostics n = row_count;
  return n;
end $$;

-- Quien llena su correo por primera vez (popup de perfil) recibe la bienvenida solo.
create or replace function privado.tg_colaboradores_bienvenida()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.email, '') <> ''
     and (tg_op = 'INSERT' or coalesce(old.email, '') = '') then
    perform privado.encolar_bienvenida(new.id);
  end if;
  return null;
end $$;

drop trigger if exists colaboradores_bienvenida on public.colaboradores;
create trigger colaboradores_bienvenida
  after insert or update of email on public.colaboradores
  for each row execute function privado.tg_colaboradores_bienvenida();

revoke all on function privado.encolar_bienvenida(bigint), privado.tg_colaboradores_bienvenida()
  from public, anon, authenticated;

-- =====================================================================
--  ENVIAR (corre UNA de estas, aparte, cuando quieras):
--
--   1) Prueba solo a ti (Rodrigo Mayén, id 7):
--        select privado.encolar_bienvenida(7);
--
--   2) A todo el equipo con correo:
--        select privado.encolar_bienvenida();
--
--  Los correos salen en los siguientes 5–10 minutos.
-- =====================================================================
