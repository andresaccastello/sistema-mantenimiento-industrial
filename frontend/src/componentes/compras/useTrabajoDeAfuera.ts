import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import type {
  CierreIntervencionRespuesta,
  Ejecucion,
  IntervencionCostosRespuesta,
  PedidoIntervencionItem,
  ProveedorOpcion,
  ServicioRealizadoCuerpo,
} from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { hoyLocal } from '../../lib/repuestos';
import {
  cuerpoTrabajo,
  preguntaTrabajoDeAfuera,
  preguntaTrabajoPropio,
  trabajoVacio,
  validarTrabajo,
  type BorradorTrabajo,
  type ErroresTrabajo,
} from '../../lib/servicios';
import { textoSolicitudEnviada } from '../../lib/solicitudesCompra';
import { useComprasHabilitado } from './useComprasHabilitado';
import { useProveedoresOpciones } from './useProveedoresOpciones';

/** Lo que va en el cuerpo del cierre. */
export interface QuienTrabajo {
  ejecucion?: Ejecucion;
  servicios_realizados?: ServicioRealizadoCuerpo[];
}

export interface TrabajoDeAfuera {
  /** Con el circuito se pregunta por lo que no está cargado; apagado, "¿Quién lo hizo?". */
  circuito: boolean;
  quienLoHizo: Ejecucion | null;
  setQuienLoHizo: (v: Ejecucion) => void;
  /** "¿También trabajó gente de la empresa?": null si todavía no se contestó. */
  preguntaPropio: boolean;
  propio: boolean | null;
  setPropio: (v: boolean) => void;
  /** Si se pregunta "¿Trabajó alguien de afuera?". */
  pregunta: boolean;
  respuesta: boolean;
  setRespuesta: (v: boolean) => void;
  borrador: BorradorTrabajo;
  errores: ErroresTrabajo;
  cambiar: (cambios: Partial<BorradorTrabajo>) => void;
  proveedores: ProveedorOpcion[];
  conHoras: boolean;
  /** Lo que se contestó, para el cierre; o el texto de lo que falta. */
  resolver: () => QuienTrabajo | string;
  /** Después de cerrar: si el mail del requerimiento salió. */
  avisar: (r: CierreIntervencionRespuesta) => void;
}

/**
 * CO5, 3 (D-051) y CO6, 4.2 (D-053): quién hizo el trabajo, al finalizar y al resolver ahora. Con el circuito
 * sale de lo cargado, y solo se pregunta lo que falta; apagado, se elige.
 */
export function useTrabajoDeAfuera(abierto: boolean, intervencionId: number, pedidos: PedidoIntervencionItem[] | undefined): TrabajoDeAfuera {
  const circuito = useComprasHabilitado();
  const { tienePermiso } = useAuth();
  const [respondioSi, setRespondioSi] = useState(false);
  const [propio, setPropio] = useState<boolean | null>(null);
  const [quienLoHizo, setQuienLoHizo] = useState<Ejecucion | null>(null);
  const [borrador, setBorrador] = useState<BorradorTrabajo>(() => trabajoVacio(hoyLocal()));
  const [errores, setErrores] = useState<ErroresTrabajo>({});

  // Quien cierra ya es el responsable o puede asignar: para pedir, falta solo uno de estos permisos
  const puedePedir = tienePermiso('REPUESTOS_GESTIONAR') || tienePermiso('INTERVENCIONES_CAMBIAR_ESTADO');
  const pregunta = puedePedir && pedidos !== undefined && preguntaTrabajoDeAfuera(pedidos, circuito);
  const respuesta = pregunta && respondioSi;
  // Con horas de la empresa cargadas, ya se sabe que trabajó
  const { data: costos } = useQuery<IntervencionCostosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'costos'],
    queryFn: () => clienteApi.get<IntervencionCostosRespuesta>(`/api/intervenciones/${intervencionId}/costos`),
    enabled: abierto && circuito,
  });
  const horasPropias = (costos?.renglones ?? []).some((r) => r.tipo === 'MANO_OBRA' && r.persona !== null && !r.anulado);
  const preguntaPropio = preguntaTrabajoPropio({ circuito, pedidos: pedidos ?? [], vinoAlguien: respuesta, horasPropias });
  const proveedores = useProveedoresOpciones(abierto && respuesta);

  useEffect(() => {
    if (abierto) {
      setRespondioSi(false);
      setPropio(null);
      setQuienLoHizo(null);
      setBorrador(trabajoVacio(hoyLocal()));
      setErrores({});
    }
  }, [abierto]);

  return {
    circuito,
    quienLoHizo,
    setQuienLoHizo,
    preguntaPropio,
    propio,
    setPropio,
    pregunta,
    respuesta,
    setRespuesta: setRespondioSi,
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
    resolver: () => {
      if (!circuito) return quienLoHizo ? { ejecucion: quienLoHizo } : 'Indicá si lo hizo personal propio, un servicio externo o los dos.';
      const r: QuienTrabajo = {};
      if (respuesta) {
        const e = validarTrabajo(borrador, hoyLocal());
        setErrores(e);
        if (Object.keys(e).length > 0) return 'Completá los datos del trabajo de afuera, o elegí No.';
        r.servicios_realizados = [cuerpoTrabajo(borrador, proveedores)];
      }
      if (preguntaPropio) {
        if (propio === null) return 'Indicá si también trabajó gente de la empresa.';
        r.ejecucion = propio ? 'MIXTA' : 'EXTERNA';
      }
      return r;
    },
    avisar: (r) => {
      if (!r.requerimiento) return;
      const aviso = textoSolicitudEnviada(r.requerimiento);
      notifications.show({ message: aviso.texto, color: aviso.color });
    },
  };
}
