const db = require('../db/db');
const registrarAuditoria = require('./auditoria');
const manejarErrorDB = require('./dbError');
const XLSX = require('xlsx');
const { dialog } = require('electron');
const fs = require('fs');
const path = require('path');

/* =========================
   LISTAR
========================= */
async function listar(buscar = '') {
  try {
    const area = global.areaActual;

    let sql = `
      SELECT
        e.id AS estudiante_id,
        e.nombre_completo AS estudiante,

        r.id AS recepcion_id,
        r.tema,
        r.objetivo,
        r.observaciones,
        r.fecha_recepcion,
        r.estado,
        r.docente_id,
        r.programa_id,

        p.nombre AS programa,
        d.nombre_completo AS tutor

      FROM estudiantes e

      INNER JOIN estudiante_area ea 
        ON ea.estudiante_id = e.id

      LEFT JOIN recepciones r 
        ON r.id = (
          SELECT r2.id
          FROM recepciones r2
          WHERE r2.estudiante_id = e.id
          AND r2.area = ?
          ORDER BY r2.id DESC
          LIMIT 1
        )

      LEFT JOIN programas p 
        ON p.id = r.programa_id

      LEFT JOIN docentes d
        ON d.id = r.docente_id

      WHERE ea.area = ?
      AND ea.estado = 'Activo'

      AND (
        r.id IS NULL
        OR r.estado = 'Recepcionado'
        OR r.estado = 'Finalizado'
        OR r.estado = 'Rechazado'
      )
    `;

    let params = [area, area];

    if (buscar) {
      sql += `
        AND (
          e.nombre_completo LIKE ?
          OR p.nombre LIKE ?
          OR r.tema LIKE ?
          OR d.nombre_completo LIKE ?
        )
      `;

      const filtro = `%${buscar}%`;
      params.push(filtro, filtro, filtro, filtro);
    }

    sql += ` ORDER BY e.nombre_completo ASC`;

    const [rows] = await db.query(sql, params);

    return rows;
  } catch (error) {
    console.error(error);
    throw new Error(manejarErrorDB(error));
  }
}

/* =========================
   CREAR
========================= */
async function crear(data, usuario_id) {
  try {
    const area = global.areaActual;

    const {
      estudiante_id,
      docente_id,
      programa_id,
      tema,
      objetivo,
      observaciones,
      fecha_recepcion,
    } = data;

    // 🔥 VALIDAR QUE EL ESTUDIANTE PERTENECE AL AREA
    const [[existe]] = await db.query(
      `
  SELECT id 
  FROM estudiante_area
  WHERE estudiante_id = ?
    AND area = ?
    AND estado = 'Activo'
  `,
      [estudiante_id, area],
    );

    if (!existe) {
      throw new Error('El estudiante no pertenece a esta área');
    }

    // ====================================
    // 🚫 VALIDAR RECEPCIÓN ACTIVA
    // ====================================

    const [[recepcionActiva]] = await db.query(
      `
  SELECT
    id,
    estado,
    tema
  FROM recepciones
  WHERE estudiante_id = ?
    AND area = ?
    AND estado NOT IN ('Finalizado', 'Rechazado')
  ORDER BY id DESC
  LIMIT 1
  `,
      [estudiante_id, area],
    );

    if (recepcionActiva) {
      throw new Error(
        `El estudiante ya tiene una recepción activa (ID: ${recepcionActiva.id}) con estado "${recepcionActiva.estado}". Debe finalizar o rechazar la recepción actual antes de registrar una nueva.`,
      );
    }

    // ====================================
    // REGISTRAR RECEPCIÓN
    // ====================================

    const [result] = await db.query(
      `
      INSERT INTO recepciones
      (estudiante_id,programa_id,docente_id,tema,objetivo,observaciones,fecha_recepcion,estado, area)
      VALUES (?,?,?,?,?,?,?,'Recepcionado',?)
    `,
      [
        estudiante_id,
        programa_id,
        docente_id || null,
        tema,
        objetivo,
        observaciones,
        fecha_recepcion,
        area,
      ],
    );

    await registrarAuditoria(
      'recepciones',
      result.insertId,
      'INSERT',
      `Se registró recepción de tema "${tema}"`,
      usuario_id,
    );

    return { id: result.insertId };
  } catch (error) {
    console.error(error);
    throw error; // 🔥 IMPORTANTE
  }
}

/* =========================
   EDITAR
========================= */
async function editar(id, data, usuario_id) {
  try {
    const area = global.areaActual;
    await db.query(
      `
      UPDATE recepciones SET
        programa_id=?,
        docente_id=?,
        tema=?,
        objetivo=?,
        observaciones=?,
        fecha_recepcion=?
      WHERE id=? AND area=?
    `,
      [
        data.programa_id,
        data.docente_id || null,
        data.tema,
        data.objetivo,
        data.observaciones,
        data.fecha_recepcion,
        id,
        area,
      ],
    );

    await registrarAuditoria(
      'recepciones',
      id,
      'UPDATE',
      `Se editó recepción "${data.tema}"`,
      usuario_id,
    );

    return { ok: true };
  } catch (error) {
    console.error(error);
    throw new Error(manejarErrorDB(error));
  }
}

/* =========================
   CAMBIAR ESTADO + FECHA FINAL
========================= */
async function cambiarEstado(id, estado, usuario_id) {
  try {
    const area = global.areaActual;
    if (estado === 'Finalizado' || estado === 'Rechazado') {
      await db.query(
        `
        UPDATE recepciones
        SET estado=?, fecha_finalizacion=NOW()
        WHERE id=? AND area=?
      `,
        [estado, id, area],
      );
    } else {
      await db.query(
        `
        UPDATE recepciones
        SET estado=?
        WHERE id=? AND area=?
      `,
        [estado, id, area],
      );
    }

    await registrarAuditoria(
      'recepciones',
      id,
      'UPDATE',
      `Se cambió estado de recepción a ${estado}`,
      usuario_id,
    );

    return { ok: true };
  } catch (error) {
    console.error(error);
    throw new Error(manejarErrorDB(error));
  }
}

/* =========================
   HISTORIAL RECEPCIONES
========================= */
async function historial(estudiante_id) {
  try {
    const area = global.areaActual;

    const [rows] = await db.query(
      `
  SELECT
    r.id,
    r.tema,
    r.objetivo,
    r.observaciones,
    r.fecha_recepcion,
    r.fecha_finalizacion,
    r.estado,
    d.nombre_completo AS tutor

  FROM recepciones r

  LEFT JOIN docentes d 
    ON d.id = r.docente_id

  WHERE r.estudiante_id = ?
  AND r.area = ?

  ORDER BY r.id DESC
  `,
      [estudiante_id, area],
    );

    return rows;
  } catch (error) {
    console.error(error);
    throw new Error(manejarErrorDB(error));
  }
}

function excelDateToMySQL(value) {
  if (!value) return null;

  // Fecha Excel (46183, etc.)
  if (typeof value === 'number') {
    const fecha = XLSX.SSF.parse_date_code(value);

    return `${fecha.y}-${String(fecha.m).padStart(2, '0')}-${String(
      fecha.d,
    ).padStart(2, '0')}`;
  }

  // Texto
  if (typeof value === 'string') {
    const txt = value.trim();

    // YYYY/MM/DD o YYYY-MM-DD
    if (/^\d{4}[\/-]\d{2}[\/-]\d{2}$/.test(txt)) {
      return txt.replace(/\//g, '-');
    }

    // DD/MM/YYYY o DD-MM-YYYY
    if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(txt)) {
      const [d, m, y] = txt.split(/[\/-]/);

      return `${y}-${m}-${d}`;
    }
  }

  return null;
}

function formatearFecha(fecha) {
  if (!fecha) return '';

  const d = new Date(fecha);

  if (isNaN(d)) return '';

  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const anio = d.getFullYear();

  return `${dia}/${mes}/${anio}`;
}

async function exportarExcel(programaId = null) {
  const conn = await db.getConnection();

  try {
    const area = global.areaActual;

    let sql = `
SELECT

e.nombre_completo AS alumno,
e.ci,
e.correo,
e.celular,

c.nombre AS carrera,
c.id AS carrera_id,

r.tema,
r.fecha_recepcion,

p.nombre AS programa,
p.id AS programa_id,

tutor.nombre_completo AS tutor,
tutor.id AS docente_id,

presidente.nombre_completo AS presidente,
tp.docente_id AS presidente_id,

secretario.nombre_completo AS secretario,
ts.docente_id AS secretario_id,

vocal.nombre_completo AS vocal,
tv.docente_id AS vocal_id,

d.fecha,

cal.nota_entrada,
cal.nota_defensa

FROM recepciones r

INNER JOIN estudiantes e
ON e.id=r.estudiante_id

LEFT JOIN carreras c
ON c.id=e.carrera_id

LEFT JOIN programas p
ON p.id=r.programa_id

LEFT JOIN docentes tutor
ON tutor.id=r.docente_id

LEFT JOIN defensas d
ON d.recepcion_id=r.id

LEFT JOIN calificaciones cal
ON cal.recepcion_id=r.id
AND cal.instancia=1

LEFT JOIN tribunales tp
ON tp.recepcion_id=r.id
AND tp.rol='PRESIDENTE'

LEFT JOIN docentes presidente
ON presidente.id=tp.docente_id

LEFT JOIN tribunales ts
ON ts.recepcion_id=r.id
AND ts.rol='SECRETARIO'

LEFT JOIN docentes secretario
ON secretario.id=ts.docente_id

LEFT JOIN tribunales tv
ON tv.recepcion_id=r.id
AND tv.rol='VOCAL'

LEFT JOIN docentes vocal
ON vocal.id=tv.docente_id

WHERE r.area=?
`;

    const params = [area];

    if (programaId) {
      sql += `
AND r.programa_id=?
`;

      params.push(programaId);
    }

    sql += `
ORDER BY
p.nombre,
e.nombre_completo,
r.fecha_recepcion
`;

    const [rows] = await conn.query(sql, params);
    if (rows.length === 0) {
      throw new Error(
        programaId
          ? 'No existen recepciones para el programa seleccionado.'
          : 'No existen recepciones para exportar.',
      );
    }
    const datos = [];

    rows.forEach((r, index) => {
      datos.push({
        'N°': index + 1,
        'Nombre del Alumno': r.alumno,
        'Carnet de Identidad': r.ci || '',
        'Correo Electronico': r.correo || '',
        Telefono: r.celular || '',
        Carrera: r.carrera || '',
        carrera_id: r.carrera_id || '',
        Tema: r.tema || '',
        'Fecha Recepción': formatearFecha(r.fecha_recepcion),
        Programa: r.programa || '',
        programa_id: r.programa_id || '',
        Tutor: r.tutor || '',
        docente_id: r.docente_id || '',
        'Tribunal (Presidente)': r.presidente || '',
        'docente_id (PRESIDENTE)': r.presidente_id || '',
        'Tribunal (Secretario)': r.secretario || '',
        'docente_id (SECRETARIO)': r.secretario_id || '',
        'Tribunal (Vocal)': r.vocal || '',
        'docente_id (VOCAL)': r.vocal_id || '',
        'Fecha de Defensa': formatearFecha(r.fecha),
        'Nota de Entrada': r.nota_entrada ?? '',
        'Nota de Defensa': r.nota_defensa ?? '',
      });
    });

    const workbook = XLSX.utils.book_new();

    const worksheet = XLSX.utils.json_to_sheet(datos);

    worksheet['!cols'] = [
      { wch: 5 }, // N°
      { wch: 35 }, // Alumno
      { hidden: true }, // CI
      { wch: 35 }, // Correo
      { wch: 18 }, // Teléfono
      { wch: 30 }, // Carrera
      { hidden: true }, // carrera_id
      { wch: 50 }, // Tema
      { wch: 15 }, // Fecha recepción
      { wch: 35 }, // Programa
      { hidden: true }, // programa_id
      { wch: 35 }, // Tutor
      { hidden: true }, // docente_id
      { wch: 35 }, // Presidente
      { hidden: true }, // presidente_id
      { wch: 35 }, // Secretario
      { hidden: true }, // secretario_id
      { wch: 35 }, // Vocal
      { hidden: true }, // vocal_id
      { wch: 18 }, // Fecha defensa
      { wch: 15 }, // Nota entrada
      { wch: 15 }, // Nota defensa
    ];

    XLSX.utils.book_append_sheet(workbook, worksheet, 'Recepciones');
    let nombreArchivo = `Recepciones_${new Date().toISOString().slice(0, 10)}.xlsx`;

    if (programaId) {
      const [[programa]] = await conn.query(
        `
    SELECT nombre
    FROM programas
    WHERE id = ?
    `,
        [programaId],
      );

      if (programa) {
        const nombreLimpio = programa.nombre
          .replace(/[\\/:*?"<>|]/g, '')
          .replace(/\s+/g, '_');

        nombreArchivo = `Recepciones_${nombreLimpio}_${new Date()
          .toISOString()
          .slice(0, 10)}.xlsx`;
      }
    }
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Guardar Excel',
      defaultPath: nombreArchivo,
      filters: [
        {
          name: 'Excel',
          extensions: ['xlsx'],
        },
      ],
    });

    if (canceled || !filePath) {
      return {
        cancelado: true,
      };
    }

    XLSX.writeFile(workbook, filePath);

    return {
      ok: true,
      ruta: filePath,
    };
  } catch (error) {
    console.error(error);

    // Errores controlados
    if (!(error.code || error.errno || error.sqlMessage)) {
      throw error;
    }

    // Errores de MySQL
    throw new Error(manejarErrorDB(error));
  } finally {
    conn.release();
  }
}

async function importarExcel(filePath) {
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const workbook = XLSX.readFile(path.resolve(filePath));

    const sheet = workbook.Sheets[workbook.SheetNames[0]];

    const rows = XLSX.utils.sheet_to_json(sheet, {
      defval: null,
      raw: true,
    });

    let importados = 0;
    let reutilizados = 0;
    let duplicados = 0;

    const errores = [];
    const detallesDuplicados = [];
    function obtenerValor(fila, nombre) {
      const key = Object.keys(fila).find(
        (k) => k.trim().toUpperCase() === nombre.trim().toUpperCase(),
      );

      return key ? fila[key] : null;
    }
    for (let i = 0; i < rows.length; i++) {
      try {
        const fila = rows[i];

        const nombre = obtenerValor(fila, 'Nombre del Alumno');

        if (!nombre) {
          errores.push(`Fila ${i + 2}: nombre vacío`);
          continue;
        }

        const ci =
          obtenerValor(fila, 'Carnet de Identidad')?.toString().trim() || null;
        const correo = obtenerValor(fila, 'Correo Electronico');
        const telefono = obtenerValor(fila, 'Telefono');

        let estudianteId = null;

        // ====================================
        // BUSCAR ESTUDIANTE POR CI
        // ====================================

        if (ci) {
          const [[existente]] = await conn.query(
            `
            SELECT id
            FROM estudiantes
            WHERE ci = ?
            LIMIT 1
          `,
            [ci],
          );

          if (existente) {
            estudianteId = existente.id;
            reutilizados++;
          }
        }

        // ====================================
        // CREAR ESTUDIANTE
        // ====================================

        if (!estudianteId) {
          const [est] = await conn.query(
            `
            INSERT INTO estudiantes
            (
              nombre_completo,
              ci,
              correo,
              celular,
              carrera_id,
              estado
            )
            VALUES
            (?,?,?,?,?,'Activo')
          `,
            [
              nombre,
              ci,
              fila['Correo Electronico'] || null,
              fila['Telefono'] || null,
              fila['carrera_id'] || null,
            ],
          );

          estudianteId = est.insertId;
        }

        const programaId = fila['programa_id'] || null;

        let area = 'DIPLOMADOS';

        // ====================================
        // OBTENER AREA DESDE PROGRAMA
        // ====================================

        if (programaId) {
          const [[programa]] = await conn.query(
            `
            SELECT area
            FROM programas
            WHERE id = ?
          `,
            [programaId],
          );

          if (programa?.area) {
            area = programa.area.toUpperCase();
          }
        }

        // ====================================
        // ESTUDIANTE_AREA
        // ====================================

        const [[ea]] = await conn.query(
          `
          SELECT id
          FROM estudiante_area
          WHERE estudiante_id = ?
          AND area = ?
        `,
          [estudianteId, area],
        );

        if (!ea) {
          await conn.query(
            `
            INSERT INTO estudiante_area
            (
              estudiante_id,
              area,
              estado
            )
            VALUES
            (?,?,'Activo')
          `,
            [estudianteId, area],
          );
        }

        const tema = obtenerValor(fila, 'Tema');

        // ====================================
        // VALIDAR DUPLICADO
        // ====================================

        const temaNormalizado = (tema || '')
          .trim()
          .replace(/\s+/g, ' ')
          .toUpperCase();

        const [[recepcionExistente]] = await conn.query(
          `
          SELECT id
          FROM recepciones
          WHERE estudiante_id = ?
            AND programa_id <=> ?
            AND UPPER(TRIM(tema)) = ?
          LIMIT 1
        `,
          [estudianteId, programaId, temaNormalizado],
        );

        if (recepcionExistente) {
          duplicados++;

          detallesDuplicados.push(`Fila ${i + 2}: ${nombre} - ${tema}`);

          continue;
        }

        // ====================================
        // ESTADO
        // ====================================

        const fechaRecepcion = excelDateToMySQL(fila['Fecha Recepción']);

        const fechaDefensa = excelDateToMySQL(fila['Fecha de Defensa']);

        const notaEntrada = fila['Nota de Entrada'];

        const notaDefensa = fila['Nota de Defensa'];

        const tieneTribunales =
          fila['docente_id (PRESIDENTE)'] ||
          fila['docente_id (SECRETARIO)'] ||
          fila['docente_id (VOCAL)'];

        let estado = 'Recepcionado';

        if (notaEntrada != null && notaDefensa != null) {
          estado = 'Finalizado';
        } else if (fechaDefensa) {
          estado = 'Programada';
        } else if (tieneTribunales) {
          estado = 'En revision';
        }

        // ====================================
        // RECEPCION
        // ====================================

        const [recepcion] = await conn.query(
          `
          INSERT INTO recepciones
          (
            estudiante_id,
            tema,
            fecha_recepcion,
            estado,
            fecha_finalizacion,
            programa_id,
            area,
            docente_id
          )
          VALUES
          (?,?,?,?,?,?,?,?)
        `,
          [
            estudianteId,
            tema,
            fechaRecepcion,
            estado,
            fechaDefensa,
            programaId,
            area,
            fila['docente_id'] || null,
          ],
        );

        const recepcionId = recepcion.insertId;

        // ====================================
        // TRIBUNALES
        // ====================================

        const presidente = fila['docente_id (PRESIDENTE)'];

        const secretario = fila['docente_id (SECRETARIO)'];

        const vocal = fila['docente_id (VOCAL)'];

        if (presidente) {
          await conn.query(
            `
            INSERT INTO tribunales
            (
              recepcion_id,
              docente_id,
              rol
            )
            VALUES
            (?,?,?)
          `,
            [recepcionId, presidente, 'PRESIDENTE'],
          );
        }

        if (secretario) {
          await conn.query(
            `
            INSERT INTO tribunales
            (
              recepcion_id,
              docente_id,
              rol
            )
            VALUES
            (?,?,?)
          `,
            [recepcionId, secretario, 'SECRETARIO'],
          );
        }

        if (vocal) {
          await conn.query(
            `
            INSERT INTO tribunales
            (
              recepcion_id,
              docente_id,
              rol
            )
            VALUES
            (?,?,?)
          `,
            [recepcionId, vocal, 'VOCAL'],
          );
        }

        // ====================================
        // DEFENSA
        // ====================================

        if (fechaDefensa) {
          await conn.query(
            `
            INSERT INTO defensas
            (
              recepcion_id,
              fecha
            )
            VALUES
            (?,?)
          `,
            [recepcionId, fechaDefensa],
          );
        }

        // ====================================
        // CALIFICACION
        // ====================================

        if (notaEntrada != null && notaDefensa != null) {
          const suma = Number(notaEntrada) + Number(notaDefensa);

          await conn.query(
            `
            INSERT INTO calificaciones
            (
              recepcion_id,
              nota_entrada,
              nota_defensa,
              suma,
              estado,
              tipo,
              instancia
            )
            VALUES
            (?,?,?,?,?,?,1)
          `,
            [
              recepcionId,
              notaEntrada,
              notaDefensa,
              suma,
              suma >= 51 ? 'APROBADO' : 'REPROBADO',
              area === 'MAESTRIAS' ? 'MAESTRIA' : 'DIPLOMADO',
            ],
          );
        }

        importados++;
      } catch (error) {
        console.error(error);

        errores.push(`Fila ${i + 2}: ${error.message}`);
      }
    }

    await conn.commit();

    return {
      ok: true,
      importados,
      duplicados,
      reutilizados,
      errores: errores.length,
      detallesErrores: errores,
      detallesDuplicados,
    };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  listar,
  crear,
  editar,
  cambiarEstado,
  historial,
  importarExcel,
  exportarExcel,
};
