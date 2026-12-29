// Etapa CO3, 2 y 7 (D-048): la clasificación de los renglones recibidos. Puras, sin base.
import { test } from 'node:test';
import assert from 'node:assert';
import {
  clasificarRenglones,
  normalizarDescripcion,
  sinImporte,
  textoHistorial,
  tipoGastoAutomatico,
  ultimosCostos,
  type ContextoIntervencion,
  type RenglonEvaluar,
  type ResultadoAsignacion,
} from '../functions/compras/asignarCostos.ts';

const X = 57;
const OTRA = 58;
const R = 101; // Rulemán 6204, sin stock, código 004512
const G = 102; // Grasa de litio, sin stock, código 000310
const S = 103; // Un repuesto con stock
const PROV = 31;

type Parcial = Partial<Omit<RenglonEvaluar, 'comprobante'>> & { comprobante?: Partial<RenglonEvaluar['comprobante']> };

let siguienteId = 1;
function renglon(p: Parcial = {}): RenglonEvaluar {
  const { comprobante, ...resto } = p;
  return {
    id: siguienteId++,
    orden: 1,
    intervencion_id: X,
    articulo_codigo: null,
    descripcion: 'Renglón',
    cantidad: 1,
    costo_unitario: 1000,
    costo_total: 1000,
    repuesto: null,
    pedidos: [],
    decision: null,
    ...resto,
    comprobante: {
      tipo: 'FC',
      letra: 'A',
      punto_venta: 3,
      numero: 1542,
      proveedor_cuit: '30111111118',
      fecha: '2026-12-21',
      proveedor_id: PROV,
      ...comprobante,
    },
  };
}

function contexto(p: Partial<ContextoIntervencion> = {}): ContextoIntervencion {
  return { total_base: 0, repuestos_base: 0, repuestos_con_importe: [], proveedores_con_importe: [], ...p };
}

const clasificar = (renglones: RenglonEvaluar[], ctx: Record<number, ContextoIntervencion> = { [X]: contexto() }) =>
  clasificarRenglones(renglones, new Map(Object.entries(ctx).map(([k, v]) => [Number(k), v])));

/** El total que suma una intervención: lo de antes más lo ASIGNADO. */
function total(res: Map<number, ResultadoAsignacion>, renglones: RenglonEvaluar[], base = 0, intervencion = X): number {
  let c = Math.round(base * 100);
  for (const r of renglones) {
    const a = res.get(r.id)!;
    if (a.estado === 'ASIGNADO' && a.intervencion_id === intervencion) c += Math.round(r.costo_total * 100);
  }
  return c / 100;
}

// =============================================================================
// El ejemplo de la etapa: una factura de dos renglones, un remito, un uso y una nota de crédito
// =============================================================================

/** Lo que llegó del sistema contable, por paso. Los ids se ponen al llegar, como en la base. */
interface Paso {
  nombre: string;
  renglones?: Omit<Parcial, 'id'>[];
  uso?: { repuesto: number; importe: number };
}

const RULEMAN = { id: R, lleva_stock: false };
const PASOS: Paso[] = [
  {
    nombre: 'factura',
    renglones: [
      { orden: 1, articulo_codigo: '004512', descripcion: 'Rulemán 6204', cantidad: 4, costo_unitario: 8500, costo_total: 34000, repuesto: RULEMAN },
      { orden: 2, descripcion: 'Correa a medida según muestra', costo_unitario: 21000, costo_total: 21000 },
    ],
  },
  {
    nombre: 'remito',
    renglones: [
      {
        comprobante: { tipo: 'RI', letra: '', punto_venta: 0, numero: 215, proveedor_cuit: '', fecha: '2026-12-22', proveedor_id: null },
        articulo_codigo: '004512',
        descripcion: 'Rulemán 6204',
        cantidad: 1,
        costo_unitario: 8500,
        costo_total: 8500,
        repuesto: RULEMAN,
      },
    ],
  },
  { nombre: 'uso', uso: { repuesto: R, importe: 0 } },
  {
    nombre: 'nota de crédito',
    renglones: [
      {
        comprobante: { tipo: 'NC', numero: 97, fecha: '2026-12-28' },
        articulo_codigo: '004512',
        descripcion: 'Rulemán 6204',
        cantidad: -1,
        costo_unitario: 8500,
        costo_total: -8500,
        repuesto: RULEMAN,
      },
    ],
  },
];

function permutaciones<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutaciones([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

/** Aplica los pasos en un orden y devuelve, después de cada uno, el estado de cada renglón y el total. */
function aplicar(orden: Paso[], usoConImporte: number | null = null) {
  siguienteId = 1;
  const llegados: { clave: string; renglon: RenglonEvaluar }[] = [];
  let usos: { repuesto: number; importe: number }[] = [];
  const despues: { clave: string; estados: Record<string, string>; total: number }[] = [];
  for (const paso of orden) {
    for (const [i, p] of (paso.renglones ?? []).entries()) llegados.push({ clave: `${paso.nombre} ${i + 1}`, renglon: renglon(p) });
    if (paso.uso) usos = [...usos, { ...paso.uso, importe: usoConImporte ?? paso.uso.importe }];
    const base = usos.reduce((s, u) => s + u.importe, 0);
    const ctx = contexto({
      total_base: base,
      repuestos_base: base,
      repuestos_con_importe: usos.filter((u) => u.importe > 0).map((u) => u.repuesto),
    });
    const renglones = llegados.map((l) => l.renglon);
    const res = clasificar(renglones, { [X]: ctx });
    const estados: Record<string, string> = {};
    for (const l of llegados) {
      const a = res.get(l.renglon.id)!;
      estados[l.clave] = a.estado === 'PENDIENTE' ? `PENDIENTE ${a.motivo_pendiente}` : a.estado;
    }
    despues.push({ clave: paso.nombre, estados, total: total(res, renglones, base) });
  }
  return despues;
}

test('CNC-19: En todos los órdenes (24), las mismas asignaciones y el mismo total; el remito nunca suma junto con la factura', () => {
  const ordenes = permutaciones(PASOS);
  assert.strictEqual(ordenes.length, 24);
  const esperado = {
    'factura 1': 'ASIGNADO',
    'factura 2': 'ASIGNADO',
    'remito 1': 'PENDIENTE FACTURA_Y_REMITO',
    'nota de crédito 1': 'ASIGNADO',
  };
  for (const orden of ordenes) {
    const nombres = orden.map((p) => p.nombre).join(' → ');
    const pasos = aplicar(orden);
    const final = pasos[pasos.length - 1];
    assert.deepStrictEqual(final.estados, esperado, nombres);
    assert.strictEqual(final.total, 46500, nombres);
    for (const p of pasos) {
      // Nunca dos veces: si llegó la factura, el remito del mismo artículo no suma
      if ('factura 1' in p.estados && 'remito 1' in p.estados) {
        assert.notStrictEqual(p.estados['remito 1'], 'ASIGNADO', `${nombres}, después de ${p.clave}`);
      }
      // Nunca negativo: la nota de crédito espera a su factura
      assert.ok(p.total >= 0, `${nombres}, después de ${p.clave}: ${p.total}`);
      if (!('factura 1' in p.estados) && 'nota de crédito 1' in p.estados && !('remito 1' in p.estados)) {
        assert.strictEqual(p.estados['nota de crédito 1'], 'PENDIENTE ESPERA_FACTURA', `${nombres}, después de ${p.clave}`);
      }
    }
  }
});

test('CNC-20: Con el uso cargado con importe antes del circuito, en todos los órdenes la factura del mismo repuesto queda por revisar y no se suma dos veces', () => {
  for (const orden of permutaciones(PASOS)) {
    const nombres = orden.map((p) => p.nombre).join(' → ');
    const pasos = aplicar(orden, 34000);
    const final = pasos[pasos.length - 1];
    assert.deepStrictEqual(
      final.estados,
      {
        'factura 1': 'PENDIENTE POSIBLE_REPETIDO',
        'factura 2': 'ASIGNADO',
        'remito 1': 'PENDIENTE FACTURA_Y_REMITO',
        'nota de crédito 1': 'PENDIENTE POSIBLE_REPETIDO',
      },
      nombres
    );
    // El uso (34.000) y la correa: el rulemán no se cuenta dos veces
    assert.strictEqual(final.total, 55000, nombres);
  }
});

// =============================================================================
// Cada regla de la sección 2, en su orden
// =============================================================================

test('CNC-21: Regla 1, lo que decidió una persona se conserva, aunque otra regla diga otra cosa', () => {
  const stock = renglon({
    repuesto: { id: S, lleva_stock: true },
    decision: { estado: 'ASIGNADO', intervencion_id: OTRA, tipo_gasto: 'OTRO', repuesto_id: null },
  });
  const descartado = renglon({ decision: { estado: 'DESCARTADO', motivo: 'No es de mantenimiento' } });
  const res = clasificar([stock, descartado], { [X]: contexto(), [OTRA]: contexto() });
  assert.deepStrictEqual(res.get(stock.id), {
    estado: 'ASIGNADO', motivo_pendiente: null, intervencion_id: OTRA, repuesto_id: null, tipo_gasto: 'OTRO', manual: true,
  });
  assert.deepStrictEqual(res.get(descartado.id), {
    estado: 'DESCARTADO', motivo_pendiente: null, intervencion_id: X, repuesto_id: null, tipo_gasto: 'SERVICIO_EXTERNO', manual: true,
  });
});

test('CNC-22: Regla 2, sin intervención válida: PENDIENTE SIN_INTERVENCION, sin intervención', () => {
  const r = renglon({ intervencion_id: null, repuesto: { id: S, lleva_stock: true } });
  assert.deepStrictEqual(clasificar([r]).get(r.id), {
    estado: 'PENDIENTE', motivo_pendiente: 'SIN_INTERVENCION', intervencion_id: null, repuesto_id: S, tipo_gasto: 'REPUESTOS', manual: false,
  });
});

test('CNC-23: Regla 3, un repuesto con stock va al STOCK y no suma; antes que la del remito', () => {
  const fc = renglon({ repuesto: { id: S, lleva_stock: true }, articulo_codigo: 'S1' });
  const ri = renglon({
    comprobante: { tipo: 'RI', letra: '', punto_venta: 0, numero: 9, proveedor_cuit: '', proveedor_id: null },
    repuesto: { id: S, lleva_stock: true },
    articulo_codigo: 'S1',
  });
  const res = clasificar([fc, ri]);
  assert.strictEqual(res.get(fc.id)!.estado, 'STOCK');
  assert.strictEqual(res.get(ri.id)!.estado, 'STOCK');
  assert.strictEqual(total(res, [fc, ri]), 0);
});

test('CNC-24: Regla 4, el remito con una factura del mismo repuesto o del mismo código, en la misma intervención', () => {
  const ri = (p: Parcial) =>
    renglon({ comprobante: { tipo: 'RI', letra: '', punto_venta: 0, numero: 300 + siguienteId, proveedor_cuit: '', proveedor_id: null }, ...p });
  // Por el repuesto
  const fc1 = renglon({ repuesto: RULEMAN });
  const ri1 = ri({ repuesto: RULEMAN });
  // Por el código, sin repuesto en el catálogo (sin mayúsculas ni espacios de más)
  const fc2 = renglon({ comprobante: { numero: 2000 }, articulo_codigo: 'ab-12 ' });
  const ri2 = ri({ articulo_codigo: 'AB-12' });
  // Otro artículo: se asigna
  const ri3 = ri({ articulo_codigo: 'OTRO' });
  // La factura en otra intervención: no cuenta
  const fc4 = renglon({ intervencion_id: OTRA, repuesto: { id: G, lleva_stock: false } });
  fc4.comprobante.numero = 4000;
  const ri4 = ri({ repuesto: { id: G, lleva_stock: false } });
  const res = clasificar([fc1, ri1, fc2, ri2, ri3, fc4, ri4], { [X]: contexto(), [OTRA]: contexto() });
  assert.strictEqual(res.get(ri1.id)!.motivo_pendiente, 'FACTURA_Y_REMITO');
  assert.strictEqual(res.get(ri2.id)!.motivo_pendiente, 'FACTURA_Y_REMITO');
  assert.strictEqual(res.get(ri3.id)!.estado, 'ASIGNADO');
  assert.strictEqual(res.get(ri4.id)!.estado, 'ASIGNADO');
  for (const fc of [fc1, fc2, fc4]) assert.strictEqual(res.get(fc.id)!.estado, 'ASIGNADO');
  // Una factura descartada a mano no frena al remito
  const fc5 = renglon({ repuesto: RULEMAN, decision: { estado: 'DESCARTADO', motivo: 'Era de otra planta' } });
  const ri5 = ri({ repuesto: RULEMAN });
  assert.strictEqual(clasificar([fc5, ri5]).get(ri5.id)!.estado, 'ASIGNADO');
});

test('CNC-25: Regla 5, algo cargado con importe que puede ser lo mismo: un uso del mismo repuesto, o un costo del mismo proveedor', () => {
  const porUso = renglon({ repuesto: RULEMAN });
  const porProveedor = renglon({ comprobante: { numero: 880, proveedor_id: 44 }, descripcion: 'Rebobinado de motor' });
  const otroProveedor = renglon({ comprobante: { numero: 881, proveedor_id: 45 }, descripcion: 'Flete' });
  const ctx = contexto({ total_base: 50000, repuestos_base: 10000, repuestos_con_importe: [R], proveedores_con_importe: [44] });
  const res = clasificar([porUso, porProveedor, otroProveedor], { [X]: ctx });
  assert.strictEqual(res.get(porUso.id)!.motivo_pendiente, 'POSIBLE_REPETIDO');
  assert.strictEqual(res.get(porProveedor.id)!.motivo_pendiente, 'POSIBLE_REPETIDO');
  assert.strictEqual(res.get(otroProveedor.id)!.estado, 'ASIGNADO');
  // Sin proveedor en el catálogo no se compara
  const sinProveedor = renglon({ comprobante: { numero: 882, proveedor_id: null } });
  assert.strictEqual(clasificar([sinProveedor], { [X]: ctx }).get(sinProveedor.id)!.estado, 'ASIGNADO');
});

test('CNC-26: Regla 6, la nota de crédito que dejaría negativo el total o el costo de repuestos espera su factura', () => {
  const nc = (importe: number, p: Parcial = {}) =>
    renglon({ comprobante: { tipo: 'NC', numero: 900 + siguienteId }, costo_total: importe, cantidad: -1, ...p });
  // El total quedaría negativo
  const a = nc(-500);
  assert.strictEqual(clasificar([a], { [X]: contexto({ total_base: 400 }) }).get(a.id)!.motivo_pendiente, 'ESPERA_FACTURA');
  // Alcanza: se asigna
  const b = nc(-400);
  assert.strictEqual(clasificar([b], { [X]: contexto({ total_base: 400 }) }).get(b.id)!.estado, 'ASIGNADO');
  // El total alcanza (un servicio de 185.000), pero el costo de repuestos quedaría negativo
  const c = nc(-8500, { repuesto: RULEMAN, articulo_codigo: '004512' });
  const servicio = renglon({ comprobante: { numero: 880, proveedor_id: 44 }, costo_total: 185000 });
  const res = clasificar([c, servicio]);
  assert.strictEqual(res.get(servicio.id)!.estado, 'ASIGNADO');
  assert.strictEqual(res.get(c.id)!.motivo_pendiente, 'ESPERA_FACTURA');
  // Dos notas: entra la que corresponde por fecha y número, no la que llegó primero
  const n1 = nc(-300, { comprobante: { tipo: 'NC', numero: 2, fecha: '2026-12-20' } });
  const n2 = nc(-300, { comprobante: { tipo: 'NC', numero: 1, fecha: '2026-12-20' } });
  const r1 = clasificar([n1, n2], { [X]: contexto({ total_base: 500 }) });
  const r2 = clasificar([n2, n1], { [X]: contexto({ total_base: 500 }) });
  for (const r of [r1, r2]) {
    assert.strictEqual(r.get(n2.id)!.estado, 'ASIGNADO');
    assert.strictEqual(r.get(n1.id)!.motivo_pendiente, 'ESPERA_FACTURA');
  }
});

test('CNC-27: Regla 7 y la 2.1, cualquier otro se asigna, aunque el artículo no esté en Repuestos', () => {
  const r = renglon({ articulo_codigo: 'NO-ESTA', descripcion: 'Retén' });
  assert.deepStrictEqual(clasificar([r]).get(r.id), {
    estado: 'ASIGNADO', motivo_pendiente: null, intervencion_id: X, repuesto_id: null, tipo_gasto: 'REPUESTOS', manual: false,
  });
});

test('CNC-28: Regla 2.3, el tipo del gasto', () => {
  assert.strictEqual(tipoGastoAutomatico(renglon({ repuesto: RULEMAN })), 'REPUESTOS');
  assert.strictEqual(tipoGastoAutomatico(renglon({ articulo_codigo: 'X1' })), 'REPUESTOS');
  assert.strictEqual(
    tipoGastoAutomatico(renglon({ comprobante: { tipo: 'RI', letra: '', punto_venta: 0, proveedor_cuit: '', proveedor_id: null } })),
    'REPUESTOS'
  );
  // Por el pedido del requerimiento con la misma descripción, sin mayúsculas, tildes ni espacios de más
  const conPedidos = (descripcion: string) =>
    renglon({
      descripcion,
      pedidos: [
        { descripcion: 'Correa  a medida según MUESTRA', tipo: 'MATERIAL' },
        { descripcion: 'Rebobinado de motor', tipo: 'SERVICIO' },
      ],
    });
  assert.strictEqual(tipoGastoAutomatico(conPedidos('correa a medida segun muestra')), 'REPUESTOS');
  assert.strictEqual(tipoGastoAutomatico(conPedidos(' REBOBINADO de  motor ')), 'SERVICIO_EXTERNO');
  // Sin coincidencia: servicio externo
  assert.strictEqual(tipoGastoAutomatico(conPedidos('Flete a planta')), 'SERVICIO_EXTERNO');
  assert.strictEqual(normalizarDescripcion('  Rulemán   6204 ÑANDÚ '), 'ruleman 6204 nandu');
});

test('CNC-29: Regla 2.5, el último costo de cada repuesto es el del comprobante más nuevo, llegue cuando llegue', () => {
  const viejo = renglon({ repuesto: RULEMAN, costo_unitario: 8000, comprobante: { numero: 1, fecha: '2026-12-01' } });
  const nuevo = renglon({ repuesto: RULEMAN, costo_unitario: 8500, comprobante: { numero: 2, fecha: '2026-12-21' } });
  const remito = renglon({
    repuesto: { id: G, lleva_stock: false },
    costo_unitario: 12000,
    comprobante: { tipo: 'RI', letra: '', punto_venta: 0, numero: 215, proveedor_cuit: '', proveedor_id: null },
  });
  const nc = renglon({ repuesto: RULEMAN, costo_unitario: 9999, comprobante: { tipo: 'NC', numero: 97, fecha: '2026-12-28' } });
  const pendiente = renglon({ repuesto: { id: S, lleva_stock: false }, costo_unitario: 1 });
  const estados = (orden: RenglonEvaluar[]) =>
    orden.map((r) => ({ renglon: r, estado: r === pendiente ? 'PENDIENTE' : 'ASIGNADO' }) as const);
  for (const orden of [
    [viejo, nuevo, remito, nc, pendiente],
    [pendiente, nc, remito, nuevo, viejo],
  ]) {
    const u = ultimosCostos(estados(orden));
    assert.deepStrictEqual([...u.entries()].sort((a, b) => a[0] - b[0]), [
      [R, { renglon_id: nuevo.id, costo_unitario: 8500 }],
      [G, { renglon_id: remito.id, costo_unitario: 12000 }],
    ]);
  }
});

test('CNC-30: El texto del historial', () => {
  const r = renglon({ descripcion: 'Rulemán 6204', costo_total: 34000, comprobante: { numero: 1542 } });
  assert.strictEqual(textoHistorial(r, { estado: 'ASIGNADO', motivo_pendiente: null }), 'Factura A 0003-00001542, Rulemán 6204: $34.000');
  const nc = renglon({ descripcion: 'Rulemán 6204', costo_total: -8500.5, comprobante: { tipo: 'NC', numero: 97 } });
  assert.strictEqual(textoHistorial(nc, { estado: 'ASIGNADO', motivo_pendiente: null }), 'Nota de crédito A 0003-00000097, Rulemán 6204: -$8.500,50');
  assert.strictEqual(
    textoHistorial(r, { estado: 'PENDIENTE', motivo_pendiente: 'POSIBLE_REPETIDO' }),
    'Factura A 0003-00001542, Rulemán 6204: no suma, por revisar (puede ser algo ya cargado)'
  );
  // Para quien no ve costos, sin el importe
  assert.strictEqual(sinImporte('Factura A 0003-00001542, Rulemán 6204: $34.000'), 'Factura A 0003-00001542, Rulemán 6204');
  assert.strictEqual(sinImporte('Nota de crédito A 0003-00000097, Rulemán 6204: -$8.500,50'), 'Nota de crédito A 0003-00000097, Rulemán 6204');
  assert.strictEqual(sinImporte('Factura A 0003-00001542, Rulemán 6204: no suma, fue al stock'), 'Factura A 0003-00001542, Rulemán 6204: no suma, fue al stock');
  assert.strictEqual(textoHistorial(r, { estado: 'STOCK', motivo_pendiente: null }), 'Factura A 0003-00001542, Rulemán 6204: no suma, fue al stock');
  assert.strictEqual(textoHistorial(r, { estado: 'DESCARTADO', motivo_pendiente: null }), 'Factura A 0003-00001542, Rulemán 6204: no suma, no corresponde');
});

// =============================================================================
// Ajustes de la sección 9
// =============================================================================

test('CNC-36: Si el número y el requerimiento no coinciden, NO_COINCIDE: va antes que las demás reglas y no cambia nada del ejemplo, en ningún orden', () => {
  const noCoincide = { intervencion: X, requerimiento: 12, intervencion_requerimiento: OTRA };
  // Una factura del mismo rulemán, para que ninguna otra regla la tome: ni la 3, ni la 4 del remito
  const conDuda: Paso = {
    nombre: 'no coincide',
    renglones: [
      {
        comprobante: { numero: 2000, fecha: '2026-12-20' },
        intervencion_id: null,
        no_coincide: noCoincide,
        articulo_codigo: '004512',
        descripcion: 'Rulemán 6204',
        costo_unitario: 9000,
        costo_total: 9000,
        repuesto: RULEMAN,
      },
    ],
  };
  const ordenes = permutaciones([...PASOS, conDuda]);
  assert.strictEqual(ordenes.length, 120);
  for (const orden of ordenes) {
    const nombres = orden.map((p) => p.nombre).join(' → ');
    const pasos = aplicar(orden);
    const final = pasos[pasos.length - 1];
    assert.deepStrictEqual(
      final.estados,
      {
        'factura 1': 'ASIGNADO',
        'factura 2': 'ASIGNADO',
        'remito 1': 'PENDIENTE FACTURA_Y_REMITO',
        'nota de crédito 1': 'ASIGNADO',
        'no coincide 1': 'PENDIENTE NO_COINCIDE',
      },
      nombres
    );
    assert.strictEqual(final.total, 46500, nombres);
    for (const p of pasos) {
      if ('no coincide 1' in p.estados) assert.strictEqual(p.estados['no coincide 1'], 'PENDIENTE NO_COINCIDE', `${nombres}, después de ${p.clave}`);
      // No es una factura de la intervención: el remito suma igual, y la nota de crédito no se apoya en ella
      if ('remito 1' in p.estados && !('factura 1' in p.estados)) assert.strictEqual(p.estados['remito 1'], 'ASIGNADO', nombres);
    }
  }

  // Entre la 2 y la 3: antes que el stock. Y lo que decidió una persona se conserva
  const stock = renglon({ intervencion_id: null, no_coincide: noCoincide, repuesto: { id: S, lleva_stock: true } });
  const decidido = renglon({
    intervencion_id: null,
    no_coincide: noCoincide,
    decision: { estado: 'ASIGNADO', intervencion_id: OTRA, tipo_gasto: 'REPUESTOS', repuesto_id: null },
  });
  const res = clasificar([stock, decidido], { [X]: contexto(), [OTRA]: contexto() });
  assert.deepStrictEqual(res.get(stock.id), {
    estado: 'PENDIENTE', motivo_pendiente: 'NO_COINCIDE', intervencion_id: null, repuesto_id: S, tipo_gasto: 'REPUESTOS', manual: false,
  });
  assert.deepStrictEqual([res.get(decidido.id)!.estado, res.get(decidido.id)!.intervencion_id], ['ASIGNADO', OTRA]);
  assert.strictEqual(
    textoHistorial(renglon({ descripcion: 'Rulemán 6204' }), { estado: 'PENDIENTE', motivo_pendiente: 'NO_COINCIDE' }),
    'Factura A 0003-00001542, Rulemán 6204: no suma, por revisar (el requerimiento es de otra intervención)'
  );
});

test('CNC-37: El tipo del gasto sin un pedido igual: "Repuestos" solo si todos los pedidos del requerimiento son materiales', () => {
  const con = (tipos: ('MATERIAL' | 'SERVICIO')[], descripcion = 'RODAMIENTO SKF RIGIDO', extra: Parcial = {}) =>
    tipoGastoAutomatico(renglon({ descripcion, pedidos: tipos.map((tipo, i) => ({ descripcion: `Pedido ${i + 1}`, tipo })), ...extra }));
  assert.strictEqual(con(['MATERIAL']), 'REPUESTOS');
  assert.strictEqual(con(['MATERIAL', 'MATERIAL', 'MATERIAL']), 'REPUESTOS');
  assert.strictEqual(con(['SERVICIO']), 'SERVICIO_EXTERNO');
  assert.strictEqual(con(['MATERIAL', 'SERVICIO']), 'SERVICIO_EXTERNO', 'Hay de los dos');
  assert.strictEqual(con([]), 'SERVICIO_EXTERNO', 'Sin requerimiento');
  // El pedido con la misma descripción manda sobre los demás
  assert.strictEqual(con(['MATERIAL', 'SERVICIO'], 'pedido 1'), 'REPUESTOS');
  assert.strictEqual(con(['MATERIAL', 'SERVICIO'], 'pedido 2'), 'SERVICIO_EXTERNO');
  // Con código o en un remito, Repuestos, aunque el requerimiento sea de servicios
  assert.strictEqual(con(['SERVICIO'], 'Rulemán', { articulo_codigo: '004512' }), 'REPUESTOS');
  assert.strictEqual(con(['SERVICIO'], 'Rulemán', { comprobante: { tipo: 'RI' } }), 'REPUESTOS');
  // El tipo se sabe aunque no coincida la intervención
  const r = renglon({
    intervencion_id: null,
    no_coincide: { intervencion: X, requerimiento: 12, intervencion_requerimiento: OTRA },
    descripcion: 'RODAMIENTO',
    pedidos: [{ descripcion: 'Rulemán', tipo: 'MATERIAL' }],
  });
  assert.strictEqual(clasificar([r]).get(r.id)!.tipo_gasto, 'REPUESTOS');
});
