-- =====================================================================
--  Turnos: domingos 27 dic 2026, 3, 10 y 17 ene 2027 (siempre AM y PM)
--  Pegar completo en Supabase → SQL Editor → Run.
--
--  * No borra nada. Si un servicio (fecha + AM/PM) ya tiene a alguien
--    asignado, ese servicio se omite; por eso es seguro repetirlo.
--  * Rotación normal: Raquel PM (27 dic y 10 ene), Herdy PM (3 y 17 ene).
--  * Yonatan (3) cubre toda la percusión, como en diciembre, porque
--    Angely (10) sigue marcada como indisponible temporalmente.
--  * Al correrlo, cada persona recibe un correo con sus turnos nuevos
--    (si los avisos no están en pausa).
-- =====================================================================

insert into public.turnos (fecha, turno, colaborador_id, rol, notas)
select v.fecha::date, v.turno, v.colaborador_id, v.rol, ''
from (values
  -- ===== Domingo 27 dic (Raquel PM) =====
  ('2026-12-27','AM',1,'Voz Bilingüe, Guitarra'),  -- Will
  ('2026-12-27','AM',5,'Voz de Apoyo'),            -- Herdy
  ('2026-12-27','AM',4,'Bajo'),                    -- Sam
  ('2026-12-27','AM',3,'Percusión'),               -- Yonatan
  ('2026-12-27','PM',9,'Voz Lead'),                -- Raquel
  ('2026-12-27','PM',2,'Voz de Apoyo'),            -- Sherly
  ('2026-12-27','PM',8,'Guitarra'),                -- Daniel
  ('2026-12-27','PM',4,'Bajo'),                    -- Sam
  ('2026-12-27','PM',3,'Percusión'),               -- Yonatan

  -- ===== Domingo 3 ene (Herdy PM) =====
  ('2027-01-03','AM',1,'Voz Bilingüe, Guitarra'),  -- Will
  ('2027-01-03','AM',2,'Voz de Apoyo'),            -- Sherly
  ('2027-01-03','AM',8,'Bajo'),                    -- Daniel
  ('2027-01-03','AM',3,'Percusión'),               -- Yonatan
  ('2027-01-03','PM',5,'Voz Lead'),                -- Herdy
  ('2027-01-03','PM',6,'Voz de Apoyo'),            -- Pablo
  ('2027-01-03','PM',7,'Guitarra'),                -- Rodrigo
  ('2027-01-03','PM',8,'Bajo'),                    -- Daniel
  ('2027-01-03','PM',3,'Percusión'),               -- Yonatan

  -- ===== Domingo 10 ene (Raquel PM) =====
  ('2027-01-10','AM',1,'Voz Bilingüe, Guitarra'),  -- Will
  ('2027-01-10','AM',5,'Voz de Apoyo'),            -- Herdy
  ('2027-01-10','AM',4,'Bajo'),                    -- Sam
  ('2027-01-10','AM',3,'Percusión'),               -- Yonatan
  ('2027-01-10','PM',9,'Voz Lead'),                -- Raquel
  ('2027-01-10','PM',2,'Voz de Apoyo'),            -- Sherly
  ('2027-01-10','PM',8,'Guitarra'),                -- Daniel
  ('2027-01-10','PM',4,'Bajo'),                    -- Sam
  ('2027-01-10','PM',3,'Percusión'),               -- Yonatan

  -- ===== Domingo 17 ene (Herdy PM) =====
  ('2027-01-17','AM',1,'Voz Bilingüe, Guitarra'),  -- Will
  ('2027-01-17','AM',2,'Voz de Apoyo'),            -- Sherly
  ('2027-01-17','AM',8,'Bajo'),                    -- Daniel
  ('2027-01-17','AM',3,'Percusión'),               -- Yonatan
  ('2027-01-17','PM',5,'Voz Lead'),                -- Herdy
  ('2027-01-17','PM',6,'Voz de Apoyo'),            -- Pablo
  ('2027-01-17','PM',7,'Guitarra'),                -- Rodrigo
  ('2027-01-17','PM',8,'Bajo'),                    -- Daniel
  ('2027-01-17','PM',3,'Percusión')                -- Yonatan
) as v(fecha, turno, colaborador_id, rol)
where not exists (
  select 1 from public.turnos t
   where t.fecha = v.fecha::date and t.turno = v.turno
);

-- Comprobación: deben salir 8 filas (4 domingos, AM con 4 y PM con 5 personas)
select fecha, turno, count(*) as personas
  from public.turnos
 where fecha in ('2026-12-27','2027-01-03','2027-01-10','2027-01-17')
 group by fecha, turno
 order by fecha, turno;
