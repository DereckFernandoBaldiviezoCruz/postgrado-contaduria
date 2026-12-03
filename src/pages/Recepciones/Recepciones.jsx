import { useEffect, useState } from 'react';
import ModalRecepcion from '../../components/ModalRecepcion';
import { listarRecepciones } from '../../api/recepciones';
import ModalHistorialRecepciones from '../../components/ModalHistorialRecepciones';
import ModalImprimirTutor from '../../components/ModalImprimirTutor';
import {
  importarRecepcionesExcel,
  exportarRecepcionesExcel,
} from '../../api/recepciones';
import { listarProgramas } from '../../api/programas';
import Swal from 'sweetalert2';

export default function Recepciones() {
  const [busqueda, setBusqueda] = useState('');
  const [data, setData] = useState([]);
  const [modalImprimir, setModalImprimir] = useState(false);
  const [recepcionSeleccionada, setRecepcionSeleccionada] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [estudianteSeleccionado, setEstudianteSeleccionado] = useState(null);
  const [modalHistorial, setModalHistorial] = useState(false);
  const [estudianteHistorial, setEstudianteHistorial] = useState(null);
  const [ultimoCount, setUltimoCount] = useState(0);
  const [modalImportar, setModalImportar] = useState(false);
  const [archivo, setArchivo] = useState(null);
  const [importando, setImportando] = useState(false);
  const [modalExportar, setModalExportar] = useState(false);

  const [programas, setProgramas] = useState([]);

  const [programaExportar, setProgramaExportar] = useState('');
  const usuario = JSON.parse(localStorage.getItem('usuario'));
  const rol = usuario?.rol;

  const cargar = async (forzar = false) => {
    try {
      const resp = await listarRecepciones(busqueda);

      const hayModalAbierto = modalOpen || modalHistorial || modalImprimir;

      // 🚫 No recargar si hay modal abierto
      if (hayModalAbierto && !forzar) return;

      // 🔥 Solo actualizar si cambió algo
      if (forzar || resp.length !== ultimoCount) {
        setData(resp || []);
        setUltimoCount(resp.length);
      }
    } catch (error) {
      console.error(error);
    }
  };

  useEffect(() => {
    cargar(true); // primera carga

    const interval = setInterval(() => {
      cargar(); // automático
    }, 5000);

    return () => clearInterval(interval);
  }, [busqueda, modalOpen, modalHistorial, modalImprimir]);

  useEffect(() => {
    async function cargarProgramas() {
      try {
        const datos = await listarProgramas();

        setProgramas(datos);
      } catch (err) {
        console.error(err);
      }
    }

    cargarProgramas();
  }, []);

  const abrirModal = (row) => {
    // 🔥 Si terminó o fue rechazado → nueva recepción limpia
    if (row.estado === 'Finalizado' || row.estado === 'Rechazado') {
      setEstudianteSeleccionado({
        estudiante_id: row.estudiante_id,
        estudiante: row.estudiante,
      });
    } else {
      // 🔥 edición normal
      setEstudianteSeleccionado(row);
    }

    setModalOpen(true);
  };

  const verHistorial = (row) => {
    setEstudianteHistorial(row);
    setModalHistorial(true);
  };
  const abrirModalImprimir = (row) => {
    setRecepcionSeleccionada(row);
    setModalImprimir(true);
  };

  const importarExcel = async () => {
    try {
      if (!archivo) {
        Swal.fire({
          icon: 'warning',
          title: 'Archivo requerido',
          text: 'Seleccione un archivo Excel.',
        });
        return;
      }

      const confirmacion = await Swal.fire({
        icon: 'question',
        title: '¿Importar recepciones históricas?',
        text: 'Se registrarán estudiantes, recepciones, tribunales, defensas y calificaciones.',
        showCancelButton: true,
        confirmButtonText: 'Importar',
        cancelButtonText: 'Cancelar',
      });

      if (!confirmacion.isConfirmed) return;

      setImportando(true);

      Swal.fire({
        title: 'Importando...',
        text: 'Esto puede tardar unos segundos',
        allowOutsideClick: false,
        didOpen: () => {
          Swal.showLoading();
        },
      });

      const resultado = await importarRecepcionesExcel(archivo.path);

      Swal.close();

      setImportando(false);

      let html = `
      <div style="text-align:left">
        <b>Recepciones importadas:</b> ${resultado.importados}<br>
        <b>Recepciones duplicadas:</b> ${resultado.duplicados}<br>
        <b>Errores:</b> ${resultado.errores}
      </div>
    `;

      if (resultado.detallesErrores?.length) {
        html += `
        <hr>
        <div style="max-height:200px;overflow:auto;text-align:left">
          <b>Detalle de errores:</b><br><br>
          ${resultado.detallesErrores.join('<br>')}
        </div>
      `;
      }
      if (resultado.detallesDuplicados?.length) {
        html += `
    <hr>
    <b>Recepciones duplicadas:</b><br>
    ${resultado.detallesDuplicados.join('<br>')}
  `;
      }

      await Swal.fire({
        icon: resultado.errores > 0 ? 'warning' : 'success',
        title: 'Importación finalizada',
        html,
        width: 700,
      });

      setModalImportar(false);
      setArchivo(null);

      cargar(true);
    } catch (error) {
      setImportando(false);

      Swal.close();

      console.error(error);

      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: error.message,
      });
    }
  };

  const exportarExcel = async () => {
    try {
      setModalExportar(false);

      Swal.fire({
        title: 'Exportando...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading(),
      });

      const resultado = await exportarRecepcionesExcel(
        programaExportar || null,
      );

      Swal.close();

      if (resultado.cancelado) return;

      Swal.fire({
        icon: 'success',
        title: 'Excel generado',
        text: 'El archivo se exportó correctamente.',
      });
    } catch (err) {
      Swal.close();

      const mensaje = err.message.replace(
        /^Error invoking remote method '.*?': Error:\s*/,
        '',
      );

      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: mensaje,
      });
    }
  };

  const estadoClass = (estado) => {
    switch (estado) {
      case 'En revision':
        return 'estado revision';
      case 'Aceptado':
        return 'estado aceptado';
      case 'Recepcionado':
        return 'estado recepcionado';
      case 'Programada':
        return 'estado programada';
      case 'Finalizado':
        return 'estado finalizado';
      case 'Rechazado':
        return 'estado rechazado';
      default:
        return 'estado pendiente';
    }
  };
  const area = localStorage.getItem('area');

  return (
    <div>
      <h2 className="tituloEstudiantes">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="lucide lucide-clipboard-check Defensas_titleIcon__p7qtl"
          aria-hidden="true"
        >
          <rect width="8" height="4" x="8" y="2" rx="1" ry="1"></rect>
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
          <path d="m9 14 2 2 4-4"></path>
        </svg>
        Recepciones
      </h2>
      <div className="acciones">
        {rol === 'Administrador' && (
          <>
            <button
              style={{ justifyContent: 'center' }}
              className="btn-agregar"
              onClick={() => setModalImportar(true)}
            >
              Importar Históricos
            </button>

            <button
              style={{ justifyContent: 'center' }}
              className="btn-editar"
              onClick={() => setModalExportar(true)}
            >
              Exportar Excel
            </button>
          </>
        )}
      </div>
      <div className="filtros">
        <input
          placeholder="🔎 Buscar estudiante, tema o tutor..."
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
      </div>

      <table className="tablaDocentes">
        <thead>
          <tr>
            <th>#</th>
            <th>Estudiante</th>
            <th>Programa</th>
            <th>Tema</th>
            <th>Tutor</th>
            <th>Fecha</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr>
        </thead>

        <tbody>
          {data.length === 0 && (
            <tr>
              <td
                colSpan="8"
                style={{
                  textAlign: 'center',
                  padding: '30px',
                  color: '#777',
                  fontStyle: 'italic',
                }}
              >
                🔍 No se encontraron resultados
              </td>
            </tr>
          )}

          {data.map((r, i) => (
            <tr key={i}>
              <td>{i + 1}</td>

              <td>{r.estudiante}</td>

              <td>{r.programa || '-'}</td>

              <td>{r.tema || '-'}</td>

              <td>{r.tutor || '-'}</td>

              <td>
                {r.fecha_recepcion
                  ? new Date(r.fecha_recepcion).toISOString().split('T')[0]
                  : '-'}
              </td>

              <td>
                <span className={estadoClass(r.estado)}>
                  {r.estado || 'Pendiente'}
                </span>
              </td>

              <td>
                <div style={{ display: 'flex', gap: 5 }}>
                  {(!r.recepcion_id ||
                    r.estado === 'Finalizado' ||
                    r.estado === 'Rechazado') && (
                    <button
                      style={{ justifyContent: 'center' }}
                      className="btn-agregar"
                      onClick={() => abrirModal(r)}
                    >
                      {r.estado === 'Finalizado' || r.estado === 'Rechazado'
                        ? 'Nueva Recepción'
                        : 'Recepcionar'}
                    </button>
                  )}

                  {r.recepcion_id &&
                    r.estado !== 'Finalizado' &&
                    r.estado !== 'Rechazado' && (
                      <button
                        className="btn-editar"
                        onClick={() => abrirModal(r)}
                      >
                        Editar
                      </button>
                    )}
                  {area === 'Maestrias' && r.recepcion_id && r.tutor && (
                    <button
                      className="btn-editar"
                      onClick={() => abrirModalImprimir(r)}
                    >
                      Imprimir
                    </button>
                  )}

                  <button
                    className="btn-editar"
                    onClick={() => verHistorial(r)}
                  >
                    Historial
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ModalRecepcion
        abierto={modalOpen}
        cerrar={() => {
          setModalOpen(false);
          setEstudianteSeleccionado(null);
          cargar(true); // 🔥 IMPORTANTE
        }}
        estudiante={estudianteSeleccionado}
        recargar={() => cargar(true)}
        esEdicion={
          !!estudianteSeleccionado?.recepcion_id &&
          estudianteSeleccionado?.estado !== 'Finalizado' &&
          estudianteSeleccionado?.estado !== 'Rechazado'
        }
      />
      <ModalHistorialRecepciones
        abierto={modalHistorial}
        cerrar={() => {
          setModalHistorial(false);
          cargar(true); // 🔥 opcional pero recomendado
        }}
        estudiante={estudianteHistorial}
      />
      {modalImprimir && (
        <ModalImprimirTutor
          data={recepcionSeleccionada}
          cerrar={() => {
            setModalImprimir(false);
            cargar(true); // 🔥 importante
          }}
        />
      )}
      {modalImportar && (
        <div className="modal-overlay">
          <div
            className="modal"
            style={{
              width: '500px',
              maxWidth: '95%',
            }}
          >
            <h3>Importar Recepciones Históricas</h3>

            <p style={{ marginBottom: 15 }}>
              Seleccione el archivo Excel con las recepciones históricas.
            </p>

            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => setArchivo(e.target.files?.[0] || null)}
            />

            {archivo && (
              <p style={{ marginTop: 10 }}>
                📄 <b>{archivo.name}</b>
              </p>
            )}

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 20,
              }}
            >
              <button
                className="btn-eliminar"
                onClick={() => {
                  setModalImportar(false);
                  setArchivo(null);
                }}
                disabled={importando}
              >
                Cancelar
              </button>

              <button
                className="btn-agregar"
                onClick={importarExcel}
                disabled={!archivo || importando}
              >
                {importando ? 'Importando...' : 'Importar'}
              </button>
            </div>
          </div>
        </div>
      )}
      {modalExportar && (
        <div className="modal-overlay">
          <div
            className="modal"
            style={{
              width: 450,
            }}
          >
            <h3>Exportar Recepciones</h3>

            <p>
              Puede exportar todas las recepciones o únicamente las de un
              programa.
            </p>

            <label>Programa</label>

            <select
              value={programaExportar}
              onChange={(e) => setProgramaExportar(e.target.value)}
            >
              <option value="">Todos los programas</option>

              {programas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                marginTop: 20,
              }}
            >
              <button
                className="btn-eliminar"
                onClick={() => setModalExportar(false)}
              >
                Cancelar
              </button>

              <button className="btn-agregar" onClick={exportarExcel}>
                Exportar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
