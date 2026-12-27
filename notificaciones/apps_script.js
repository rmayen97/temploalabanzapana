// ============================================================
//  Apps Script — Notificaciones por correo (Turnos Templo Alabanza)
//
//  Es un proyecto NUEVO y separado del Apps Script viejo de la hoja.
//  Supabase le manda los avisos agrupados por persona y este script
//  envía un correo a cada una, desde tu Gmail.
//
//  INSTALACIÓN (una sola vez):
//   1. Entra a https://script.google.com → Nuevo proyecto.
//      Ponle de nombre "Turnos · Notificaciones".
//   2. Borra lo que trae y pega TODO este archivo. Guarda.
//   3. Arriba elige la función "generarSecreto" → Ejecutar.
//      Acepta los permisos que pide. En "Registro de ejecución" verás
//      el SECRETO: cópialo.
//   4. Elige la función "probar" → Ejecutar. Te llegan dos correos de
//      ejemplo (uno de colaborador y uno de admin).
//   5. Implementar → Nueva implementación → tipo "Aplicación web".
//      Ejecutar como: Yo · Quién tiene acceso: Cualquier persona.
//      Copia la URL que termina en /exec.
//   6. En Supabase → SQL Editor corre:
//        update privado.notif_config
//           set webhook_url = 'URL_/exec', secreto = 'SECRETO'
//         where id = 1;
//
//  Los avisos de admin llegan a la cuenta dueña de este script.
//  Para agregar más correos de admin: Configuración del proyecto →
//  Propiedades del script → ADMIN_EMAILS = "a@x.com,b@y.com"
// ============================================================

var REMITENTE = 'Turnos · Templo Alabanza';
var APP_URL_DEFAULT = 'https://temploalabanzapana.vercel.app/';

function doPost(e) {
  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: 'json inválido' });
  }
  var secreto = PropertiesService.getScriptProperties().getProperty('SECRETO');
  if (!secreto || data.secreto !== secreto) {
    return json_({ error: 'no autorizado' });
  }
  var app = data.app || APP_URL_DEFAULT;
  var enviados = 0, errores = [];
  (data.mensajes || []).forEach(function (m) {
    try {
      if (enviarMensaje_(m, app)) enviados++;
    } catch (err) {
      errores.push(String(err));
      console.error(err);
    }
  });
  return json_({ ok: true, enviados: enviados, errores: errores });
}

// Crea (o muestra) el secreto que comparte con Supabase.
function generarSecreto() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('SECRETO');
  if (!s) {
    s = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('SECRETO', s);
  }
  // Forzar el permiso de correo en la primera ejecución
  MailApp.getRemainingDailyQuota();
  Logger.log('SECRETO: ' + s);
  Logger.log('Correos que aún puedes enviar hoy: ' + MailApp.getRemainingDailyQuota());
}

// Envía dos correos de ejemplo a la cuenta dueña del script.
function probar() {
  var yo = Session.getEffectiveUser().getEmail();
  var hoy = new Date();
  var dom = new Date(hoy.getTime() + ((7 - hoy.getDay()) % 7 || 7) * 864e5);
  var f = Utilities.formatDate(dom, 'America/Guatemala', 'yyyy-MM-dd');
  enviarMensaje_({
    para: yo, nombre: 'Prueba',
    items: [
      { tipo: 'turno_asignado', turno_id: 1, fecha: f, turno: 'AM', rol: 'Guitarra' },
      { tipo: 'turno_cambiado', turno_id: 2, fecha: f, turno: 'PM', rol: 'Voz de apoyo',
        antes: { fecha: f, turno: 'AM', rol: 'Voz de apoyo' } },
      { tipo: 'ausencia_resuelta', fecha: f, turno: 'Ambos', estado: 'Aprobada', motivo: 'Viaje' },
      { tipo: 'recordatorio', fecha: f, turnos: [{ turno: 'AM', rol: 'Guitarra',
        equipo: ['Persona 1 — Voz lead', 'Persona 2 — Bajo'] }] }
    ]
  }, APP_URL_DEFAULT);
  enviarMensaje_({
    para: 'admin', nombre: 'Administrador',
    items: [{ tipo: 'ausencia_solicitada', nombre: 'Persona de prueba', fecha: f, turno: 'AM', motivo: 'Prueba' }]
  }, APP_URL_DEFAULT);
  enviarMensaje_({
    para: yo, nombre: 'Prueba',
    items: [{ tipo: 'bienvenida', proximos: [{ fecha: f, turno: 'AM', rol: 'Guitarra' }] }]
  }, APP_URL_DEFAULT);
  Logger.log('Listo: revisa tu correo (' + yo + ').');
}

// ------------------------------------------------------------
//  Armado del correo
// ------------------------------------------------------------
function enviarMensaje_(m, app) {
  var esAdmin = m.para === 'admin';
  var para = esAdmin ? adminEmails_() : m.para;
  if (!para) return false;

  var todos = m.items || [];
  var bienv = todos.filter(function (i) { return i.tipo === 'bienvenida'; });
  var resto = todos.filter(function (i) { return i.tipo !== 'bienvenida'; });
  if (bienv.length && !esAdmin) {
    var b = correoBienvenida_(m.nombre, bienv[bienv.length - 1], app);
    MailApp.sendEmail({ to: para, subject: b.asunto, htmlBody: b.html, body: b.texto, name: REMITENTE });
    if (!resto.length) return true;
  }

  var items = consolidar_(resto);
  if (!items.length) return bienv.length > 0;

  var c = esAdmin ? correoAdmin_(items, app) : correoPersona_(m.nombre, items, app);
  MailApp.sendEmail({ to: para, subject: c.asunto, htmlBody: c.html, body: c.texto, name: REMITENTE });
  return true;
}

function adminEmails_() {
  var extra = PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS');
  return extra || Session.getEffectiveUser().getEmail();
}

// Junta varios cambios del mismo turno: asignar y luego quitar = nada, etc.
function consolidar_(items) {
  var porTurno = {}, orden = [], otros = [];
  items.forEach(function (it) {
    if (String(it.tipo).indexOf('turno_') !== 0) { otros.push(it); return; }
    var k = String(it.turno_id);
    if (!(k in porTurno)) { orden.push(k); porTurno[k] = it; return; }
    var prev = porTurno[k];
    if (!prev) { porTurno[k] = it; return; }
    if (prev.tipo === 'turno_asignado' && it.tipo === 'turno_quitado') { porTurno[k] = null; return; }
    if (prev.tipo === 'turno_asignado' && it.tipo === 'turno_cambiado') {
      it.tipo = 'turno_asignado'; delete it.antes; porTurno[k] = it; return;
    }
    if (prev.tipo === 'turno_quitado' && it.tipo === 'turno_asignado') {
      porTurno[k] = mismo_(prev, it) ? null : conAntes_(it, prev); return;
    }
    if (prev.tipo === 'turno_cambiado' && it.tipo === 'turno_cambiado') {
      porTurno[k] = mismo_(prev.antes, it) ? null : conAntes_(it, prev.antes); return;
    }
    porTurno[k] = it;
  });
  var turnos = orden.map(function (k) { return porTurno[k]; }).filter(Boolean);
  turnos.sort(function (a, b) { return (a.fecha + a.turno).localeCompare(b.fecha + b.turno); });
  return turnos.concat(otros);
}
function mismo_(a, b) { return a && b && a.fecha === b.fecha && a.turno === b.turno && a.rol === b.rol; }
function conAntes_(it, antes) {
  return { tipo: 'turno_cambiado', turno_id: it.turno_id, fecha: it.fecha, turno: it.turno, rol: it.rol,
           antes: { fecha: antes.fecha, turno: antes.turno, rol: antes.rol } };
}

function correoPersona_(nombre, items, app) {
  var de = function (t) { return items.filter(function (i) { return i.tipo === t; }); };
  var asig = de('turno_asignado'), camb = de('turno_cambiado'), quit = de('turno_quitado');
  var rec = de('recordatorio'), recib = de('ausencia_recibida'), resu = de('ausencia_resuelta');
  var primerNombre = String(nombre || '').split(' ')[0];
  var bloques = [], texto = [];

  rec.forEach(function (r) {
    var filas = (r.turnos || []).map(function (t) {
      var eq = (t.equipo || []).length ? '<div style="color:#52525B;font-size:13px;margin-top:4px">Con: ' +
        t.equipo.map(esc_).join(' · ') + '</div>' : '';
      return fila_('<div style="font-size:16px;font-weight:700">' + esc_(turnoNombre_(t.turno)) + '</div>' +
        '<div style="margin-top:2px">' + chip_(t.turno) + ' ' + esc_(t.rol || 'Rol por definir') + '</div>' + eq,
        enlace_(app, r.fecha, t.turno));
    }).join('');
    bloques.push(seccion_('Este domingo sirves en ' + turnosTexto_(r.turnos), fechaLarga_(r.fecha), filas));
    texto.push('Recordatorio: el ' + fechaLarga_(r.fecha) + ' sirves en ' +
      (r.turnos || []).map(function (t) { return turnoNombre_(t.turno) + ' (' + (t.rol || '') + ')'; }).join(' y ') + '.');
  });
  if (asig.length) {
    bloques.push(seccion_(asig.length === 1 ? 'Nuevo turno' : 'Nuevos turnos', '', asig.map(function (t) {
      return fila_(chip_(t.turno) + ' <b>' + esc_(fechaLarga_(t.fecha)) + '</b><div style="color:#52525B;font-size:13px">' +
        esc_(t.rol || 'Rol por definir') + (t.notas ? ' · ' + esc_(t.notas) : '') + '</div>', enlace_(app, t.fecha, t.turno));
    }).join('')));
    asig.forEach(function (t) { texto.push('Nuevo turno: ' + fechaLarga_(t.fecha) + ' ' + t.turno + ' — ' + (t.rol || '')); });
  }
  if (camb.length) {
    bloques.push(seccion_('Cambios en tus turnos', '', camb.map(function (t) {
      var a = t.antes || {};
      return fila_(chip_(t.turno) + ' <b>' + esc_(fechaLarga_(t.fecha)) + '</b> · ' + esc_(t.rol || '') +
        '<div style="color:#A1A1AA;font-size:13px;text-decoration:line-through">Antes: ' +
        esc_(fechaLarga_(a.fecha)) + ' ' + esc_(a.turno || '') + ' · ' + esc_(a.rol || '') + '</div>', enlace_(app, t.fecha, t.turno));
    }).join('')));
    camb.forEach(function (t) { texto.push('Turno cambiado: ahora ' + fechaLarga_(t.fecha) + ' ' + t.turno + ' — ' + (t.rol || '')); });
  }
  if (quit.length) {
    bloques.push(seccion_('Ya no estás en', '', quit.map(function (t) {
      return fila_(chip_(t.turno, true) + ' <span style="color:#52525B">' + esc_(fechaLarga_(t.fecha)) + ' · ' + esc_(t.rol || '') + '</span>');
    }).join('')));
    quit.forEach(function (t) { texto.push('Ya no estás en: ' + fechaLarga_(t.fecha) + ' ' + t.turno); });
  }
  resu.forEach(function (a) {
    var ok = a.estado === 'Aprobada';
    bloques.push(seccion_(ok ? 'Ausencia aprobada ✅' : 'Ausencia no aprobada', '',
      fila_('<b>' + esc_(fechaLarga_(a.fecha)) + '</b> · ' + esc_(turnoTexto_(a.turno)) +
        (ok ? '' : '<div style="color:#52525B;font-size:13px">Habla con el líder para coordinar.</div>'))));
    texto.push('Tu ausencia del ' + fechaLarga_(a.fecha) + ' fue ' + (ok ? 'aprobada' : 'rechazada') + '.');
  });
  recib.forEach(function (a) {
    bloques.push(seccion_('Recibimos tu solicitud de ausencia', '',
      fila_('<b>' + esc_(fechaLarga_(a.fecha)) + '</b> · ' + esc_(turnoTexto_(a.turno)) +
        '<div style="color:#52525B;font-size:13px">Queda pendiente de aprobación. Te avisaremos.</div>')));
    texto.push('Recibimos tu solicitud de ausencia para el ' + fechaLarga_(a.fecha) + '. Queda pendiente.');
  });

  var asunto;
  var tipos = items.map(function (i) { return i.tipo; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
  if (tipos.length === 1 && rec.length) asunto = '⏰ ' + turnosTexto_(rec[0].turnos) + ' · este domingo ' + fechaCorta_(rec[0].fecha) + rolAsunto_(rec[0].turnos);
  else if (tipos.length === 1 && resu.length === 1) asunto = 'Tu ausencia del ' + fechaCorta_(resu[0].fecha) + ' fue ' + (resu[0].estado === 'Aprobada' ? 'aprobada' : 'rechazada');
  else if (tipos.length === 1 && recib.length) asunto = 'Recibimos tu solicitud de ausencia';
  else if (tipos.length === 1 && asig.length) asunto = asig.length === 1 ? 'Nuevo turno: ' + fechaCorta_(asig[0].fecha) + ' ' + asig[0].turno : 'Tienes ' + asig.length + ' turnos nuevos';
  else asunto = 'Novedades en tus turnos';

  return {
    asunto: asunto,
    html: plantilla_('Hola' + (primerNombre ? ', ' + esc_(primerNombre) : '') + ' 👋', bloques.join(''), app),
    texto: 'Hola ' + primerNombre + ',\n\n' + texto.join('\n') + '\n\nVer en la app: ' + app
  };
}

function correoAdmin_(items, app) {
  var sol = items.filter(function (i) { return i.tipo === 'ausencia_solicitada'; });
  var cal = items.filter(function (i) { return i.tipo === 'calendario_por_acabar'; }).pop();
  var bloques = [], texto = [];
  var conProp = !!(cal && (cal.propuesta || []).length);

  if (cal) {
    var vacio = !cal.ultima_fecha;
    var dias = Number(cal.dias_restantes);
    var cuando = vacio ? 'No hay turnos programados a futuro.'
      : dias < 0 ? 'El último domingo programado ya pasó: ' + fechaLarga_(cal.ultima_fecha) + '.'
      : 'El último domingo con turnos es el ' + fechaLarga_(cal.ultima_fecha) +
        (dias === 0 ? ' (hoy).' : ' (en ' + dias + (dias === 1 ? ' día).' : ' días).'));
    var quedan = Number(cal.domingos_restantes || 0);
    bloques.push(seccion_('El calendario se está acabando', '',
      fila_('<div style="font-size:15px"><b>' + esc_(cuando) + '</b></div>' +
        '<div style="color:#52525B;font-size:13px;margin-top:4px">' +
        (quedan ? 'Quedan ' + quedan + (quedan === 1 ? ' domingo programado.' : ' domingos programados.') : 'No quedan domingos programados.') +
        ' Carga el siguiente calendario para que el equipo reciba sus turnos.</div>') +
      '<div style="color:#71717A;font-size:12.5px;margin-top:6px">Al cargarlo, cada persona recibe un solo correo con sus turnos nuevos. ' +
      'Si prefieres que no, pausa los avisos en Admin antes de cargar.</div>'));
    if ((cal.propuesta || []).length) {
      bloques.push(propuesta_(cal.propuesta));
      texto.push(propuestaTexto_(cal.propuesta));
    }
    texto.push('Calendario por acabar: ' + cuando + ' Quedan ' + quedan + ' domingos programados.');
  }

  if (sol.length) {
    bloques.push(seccion_('Ausencias pendientes de aprobar', 'Apruébalas o recházalas en Ausencias → Admin.', sol.map(function (a) {
      return fila_('<b>' + esc_(a.nombre || 'Alguien') + '</b> · ' + esc_(fechaLarga_(a.fecha)) + ' · ' + esc_(turnoTexto_(a.turno)) +
        '<div style="color:#52525B;font-size:13px">Motivo: ' + esc_(a.motivo || 'No especificado') + '</div>');
    }).join('')));
    sol.forEach(function (a) {
      texto.push((a.nombre || '') + ' — ' + fechaLarga_(a.fecha) + ' ' + turnoTexto_(a.turno) + ' — ' + (a.motivo || ''));
    });
  }

  var asunto;
  if (cal && !sol.length) {
    asunto = cal.ultima_fecha ? '📅 El calendario de turnos termina el ' + fechaCorta_(cal.ultima_fecha) + ' — carga el siguiente'
                              : '📅 No hay turnos programados — carga el calendario';
  } else if (!cal) {
    asunto = sol.length === 1 ? 'Nueva ausencia: ' + (sol[0].nombre || '') + ' — ' + fechaCorta_(sol[0].fecha)
                              : sol.length + ' nuevas solicitudes de ausencia';
  } else {
    asunto = 'Avisos de administración: calendario y ausencias';
  }
  return {
    asunto: asunto,
    html: plantilla_(cal && !sol.length ? 'Hora de cargar turnos 📅' : 'Avisos de administración', bloques.join(''),
      conProp ? app + (app.indexOf('?') < 0 ? '?' : '&') + 'admin=propuesta' : app, conProp ? 'Revisar propuesta' : ''),
    texto: texto.join('\n') + '\n\n' + (conProp ? 'Revisar propuesta: ' + app + (app.indexOf('?') < 0 ? '?' : '&') + 'admin=propuesta' : 'Abrir la app: ' + app)
  };
}

// Propuesta de los próximos domingos (supabase/paso7_propuesta_turnos.sql)
function propuestaPorFecha_(items) {
  var orden = [], por = {};
  items.forEach(function (i) {
    if (!por[i.fecha]) { por[i.fecha] = { AM: [], PM: [] }; orden.push(i.fecha); }
    por[i.fecha][i.turno].push(i);
  });
  return orden.map(function (f) { return { fecha: f, AM: por[f].AM, PM: por[f].PM }; });
}
function propuesta_(items) {
  var linea = function (i) {
    return '<div style="font-size:13px;margin-top:2px">' + esc_(i.rol) + ': ' +
      (i.nombre ? '<b>' + esc_(i.nombre) + '</b>' : '<b style="color:#B91C1C">sin asignar</b>') +
      (i.nombre && i.cubre_a ? ' <span style="color:#B45309">(cubre a ' + esc_(i.cubre_a) + ')</span>' : '') + '</div>';
  };
  return seccion_('Propuesta para los próximos domingos', 'Todavía no está cargada. Toca “Revisar propuesta” para cambiar lo que necesites y aprobarla.',
    propuestaPorFecha_(items).map(function (d) {
      return fila_('<b>' + esc_(fechaLarga_(d.fecha)) + '</b>' +
        '<div style="margin-top:8px">' + chip_('AM') + '</div>' + d.AM.map(linea).join('') +
        '<div style="margin-top:8px">' + chip_('PM') + '</div>' + d.PM.map(linea).join(''));
    }).join(''));
}
function propuestaTexto_(items) {
  return 'Propuesta (sin cargar todavía):\n' + propuestaPorFecha_(items).map(function (d) {
    return fechaLarga_(d.fecha) + '\n' + ['AM', 'PM'].map(function (t) {
      return '  ' + t + ': ' + d[t].map(function (i) { return (i.nombre || 'sin asignar') + ' (' + i.rol + ')'; }).join(', ');
    }).join('\n');
  }).join('\n');
}

function correoBienvenida_(nombre, b, app) {
  var primerNombre = String(nombre || '').split(' ')[0];
  var tipos = [
    ['📅', 'Turno nuevo o cambio', 'Cuando te asignen, te cambien o te quiten de un turno. Si hay varios cambios seguidos, te llega un solo resumen.'],
    ['⏰', 'Recordatorio "Turno AM" o "Turno PM"', 'Cada jueves por la tarde, si sirves ese domingo: tu turno, tu rol y con quién sirves.'],
    ['🙋', 'Tus ausencias', 'Confirmación cuando pidas una ausencia en la app, y otro correo cuando sea aprobada o no.']
  ];
  var lista = tipos.map(function (t) {
    return '<tr><td style="width:40px;vertical-align:top;padding:10px 0;font-size:22px">' + t[0] + '</td>' +
      '<td style="padding:10px 0;border-bottom:1px solid #F4F4F5"><div style="font-weight:700;font-size:14px">' + esc_(t[1]) + '</div>' +
      '<div style="color:#52525B;font-size:13px;margin-top:2px">' + esc_(t[2]) + '</div></td></tr>';
  }).join('');
  var prox = (b.proximos || []);
  var proxHtml = prox.length ? seccion_('Tus próximos turnos', '', prox.map(function (t) {
    return fila_(chip_(t.turno) + ' <b>' + esc_(fechaLarga_(t.fecha)) + '</b><div style="color:#52525B;font-size:13px">' +
      esc_(t.rol || 'Rol por definir') + '</div>', enlace_(app, t.fecha, t.turno));
  }).join('')) : '';
  var cuerpo =
    '<p style="font-size:15px;line-height:1.55;margin:18px 0 0">Desde ahora la app de turnos del equipo de alabanza te va a avisar <b>por correo</b> de todo lo que tenga que ver con tus turnos. Así no se te pasa nada y no hace falta estar revisando la app a cada rato.</p>' +
    seccion_('¿Qué correos vas a recibir?', '', '<table style="width:100%;border-collapse:collapse">' + lista + '</table>') +
    proxHtml +
    seccion_('Para que todo funcione bien', '',
      '<ul style="margin:0;padding-left:18px;color:#3F3F46;font-size:13.5px;line-height:1.7">' +
      '<li>Guarda este correo en tus contactos para que los avisos no se vayan a spam.</li>' +
      '<li>Si no puedes servir algún domingo, pide tu ausencia en la app (pestaña <b>Ausencias</b>) con tiempo.</li>' +
      '<li>Desde cada aviso puedes tocar <b>Ver ›</b> para abrir ese servicio en la app.</li>' +
      '</ul>') +
    '<p style="font-size:14px;color:#52525B;margin:20px 0 0">Gracias por servir con tu tiempo y tus dones. 🙌</p>';
  return {
    asunto: 'Te damos la bienvenida a Turnos · Templo Alabanza 🎶',
    html: plantilla_('¡Hola' + (primerNombre ? ', ' + esc_(primerNombre) : '') + '! 🎶', cuerpo, app),
    texto: 'Hola ' + primerNombre + ',\n\nDesde ahora la app de turnos te avisará por correo:\n' +
      '- Cuando te asignen, cambien o quiten de un turno (en un solo resumen).\n' +
      '- Cada jueves, un recordatorio "Turno AM" o "Turno PM" si sirves ese domingo.\n' +
      '- Confirmación y respuesta de tus solicitudes de ausencia.\n\n' +
      (prox.length ? 'Tus próximos turnos:\n' + prox.map(function (t) { return '- ' + fechaLarga_(t.fecha) + ' ' + turnoNombre_(t.turno) + ' — ' + (t.rol || ''); }).join('\n') + '\n\n' : '') +
      'Guarda este correo en tus contactos para que no se vaya a spam.\n\nAbrir la app: ' + app
  };
}

// ------------------------------------------------------------
//  Piezas HTML (estilos en línea para que se vean en Gmail)
// ------------------------------------------------------------
function plantilla_(titulo, cuerpo, app, boton) {
  return '<div style="background:#F4F4F5;padding:24px 12px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181B">' +
    '<div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:20px;overflow:hidden;box-shadow:0 10px 30px -12px rgba(0,0,0,.18)">' +
      '<div style="background:#059669;background-image:linear-gradient(135deg,#34D399 0%,#059669 45%,#4F46E5 100%);padding:28px 24px;color:#FFFFFF">' +
        '<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">Templo Alabanza · Panajachel</div>' +
        '<div style="font-size:22px;font-weight:700;margin-top:6px">' + titulo + '</div>' +
      '</div>' +
      '<div style="padding:8px 24px 24px">' + cuerpo +
        '<div style="text-align:center;margin-top:24px">' +
          '<a href="' + esc_(app) + '" style="display:inline-block;background:#059669;background-image:linear-gradient(180deg,#34D399,#059669);color:#FFFFFF;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:12px">' + esc_(boton || 'Abrir la app de turnos') + '</a>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div style="text-align:center;color:#A1A1AA;font-size:12px;margin-top:14px">Aviso automático del equipo de alabanza.</div>' +
  '</div>';
}
function seccion_(titulo, sub, filas) {
  return '<div style="margin-top:20px"><div style="font-size:15px;font-weight:700">' + esc_(titulo) + '</div>' +
    (sub ? '<div style="color:#71717A;font-size:13px;margin-top:2px">' + esc_(sub) + '</div>' : '') +
    '<div style="margin-top:10px">' + filas + '</div></div>';
}
function fila_(html, link) {
  var ver = link ? '<a href="' + esc_(link) + '" style="float:right;color:#059669;font-size:13px;font-weight:600;text-decoration:none">Ver ›</a>' : '';
  return '<div style="border:1px solid #E4E4E7;border-radius:14px;padding:12px 14px;margin-bottom:8px">' + ver + html + '</div>';
}
function chip_(turno, apagado) {
  var am = String(turno).toUpperCase() === 'AM';
  var bg = apagado ? '#F4F4F5' : (am ? '#FEF3C7' : '#E0E7FF');
  var fg = apagado ? '#71717A' : (am ? '#B45309' : '#4338CA');
  return '<span style="display:inline-block;background:' + bg + ';color:' + fg + ';font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px">' + esc_(turno || '') + '</span>';
}
function enlace_(app, fecha, turno) {
  return app + (app.indexOf('?') < 0 ? '?' : '&') + 'fecha=' + encodeURIComponent(fecha) + '&turno=' + encodeURIComponent(turno);
}

// ------------------------------------------------------------
//  Utilidades
// ------------------------------------------------------------
var MESES_ = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
var DIAS_ = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
function partes_(f) {
  var p = String(f || '').split('-').map(Number);
  if (p.length < 3 || !p[0]) return null;
  return { d: new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), dia: p[2], mes: p[1] - 1 };
}
function fechaLarga_(f) {
  var p = partes_(f);
  if (!p) return String(f || '');
  return DIAS_[p.d.getUTCDay()] + ' ' + p.dia + ' de ' + MESES_[p.mes];
}
function fechaCorta_(f) {
  var p = partes_(f);
  return p ? p.dia + ' de ' + MESES_[p.mes].slice(0, 3) : String(f || '');
}
function turnoNombre_(t) {
  var u = String(t || '').toUpperCase();
  return u === 'AM' ? 'Turno AM' : u === 'PM' ? 'Turno PM' : 'Turno ' + (t || '');
}
function turnosTexto_(turnos) {
  var ts = (turnos || []).map(function (t) { return String(t.turno).toUpperCase(); });
  return ts.length > 1 ? 'Turnos ' + ts.join(' y ') : turnoNombre_(ts[0]);
}
function rolAsunto_(turnos) {
  return (turnos || []).length === 1 && turnos[0].rol ? ' · ' + turnos[0].rol : '';
}
function turnoTexto_(t) { return t === 'Ambos' ? 'AM y PM' : (t || ''); }
function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
