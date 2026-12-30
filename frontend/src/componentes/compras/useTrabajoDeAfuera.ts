import { useEffect, useState } from 'react';
import { notifications } from '@mantine/notifications';
import type { CierreIntervencionRespuesta, PedidoIntervencionItem, ProveedorOpcion, ServicioRealizadoCuerpo } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { hoyLocal } from '../../lib/repuestos';
import { cuerpoTrabajo, preguntaTrabajoDeAfuera, trabajoVacio, validarTrabajo, type BorradorTrabajo, type ErroresTrabajo } from '../../lib/servicios';
import { textoSolicitudEnviada } from '../../lib/solicitudesCompra';
import { useComprasHabilitado } from './useComprasHabilitado';
import { useProveedoresOpciones } from './useProveedoresOpciones';

export interface TrabajoDeAfuera {
  /** Si se muestra la pregunta. */
  pregunta: boolean;
  respuesta: boolean;
  setRespuesta: (v: boolean) => void;
  borrador: BorradorTrabajo;
  errores: ErroresTrabajo;
  cambiar: (cambios: Partial<BorradorTrabajo>) => void;
  proveedores: ProveedorOpcion[];
  conHoras: boolean;
  /** `servicios_realizados` para el cierre; undefined si no hubo nadie de afuera, null si falta algo. */
  servicios: () => ServicioRealizadoCuerpo[] | undefined | null;
  /** Después de cerrar: si el mail del requerimiento salió. */
  avisar: (r: CierreIntervencionRespuesta) => void;
}

/**
 * CO5, 3 (D-051): "¿Trabajó alguien de afuera?" al finalizar y al resolver ahora. "Servicio externo" en
 * "¿Quién lo hizo?" la pone en Sí, mientras no se haya contestado a mano.
 */
export function useTrabajoDeAfuera(abierto: boolean, pedidos: PedidoIntervencionItem[] | undefined, ejecucion: string): TrabajoDeAfuera {
  const circuito = useComprasHabilitado();
  const { tienePermiso } = useAuth();
  const [elegida, setElegida] = useState<boolean | null>(null);
  const [borrador, setBorrador] = useState<BorradorTrabajo>(() => trabajoVacio(hoyLocal()));
  const [errores, setErrores] = useState<ErroresTrabajo>({});

  // Quien cierra ya es el responsable o puede asignar: para pedir, falta solo uno de estos permisos
  const puedePedir = tienePermiso('REPUESTOS_GESTIONAR') || tienePermiso('INTERVENCIONES_CAMBIAR_ESTADO');
  const pregunta = puedePedir && pedidos !== undefined && preguntaTrabajoDeAfuera(pedidos, circuito);
  const respuesta = pregunta && (elegida ?? ejecucion === 'EXTERNA');
  const proveedores = useProveedoresOpciones(abierto && respuesta);

  useEffect(() => {
    if (abierto) {
      setElegida(null);
      setBorrador(trabajoVacio(hoyLocal()));
      setErrores({});
    }
  }, [abierto]);

  return {
    pregunta,
    respuesta,
    setRespuesta: setElegida,
    borrador,
    errores,
    cambiar: (cambios) => {
      setBorrador((prev) => ({ ...prev, ...cambios }));
      setErrores((prev) => {
        const e = { ...prev };
        for (const campo of Object.keys(cambios)) delete e[campo as keyof ErroresTrabajo];
        return e;
      });
    },
    proveedores,
    conHoras: tienePermiso('COSTOS_REGISTRAR'),
    servicios: () => {
      if (!respuesta) return undefined;
      const e = validarTrabajo(borrador, hoyLocal());
      setErrores(e);
      return Object.keys(e).length > 0 ? null : [cuerpoTrabajo(borrador, proveedores)];
    },
    avisar: (r) => {
      if (!r.requerimiento) return;
      const aviso = textoSolicitudEnviada(r.requerimiento);
      notifications.show({ message: aviso.texto, color: aviso.color });
    },
  };
}
