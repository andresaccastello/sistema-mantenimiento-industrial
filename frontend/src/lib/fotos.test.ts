import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAXIMO_FOTOS,
  TAMANO_MAXIMO_FOTO,
  MENSAJE_SUBIDA_FALLIDA,
  agregarFotos,
  armarCola,
  errorFotoLista,
  resumenCola,
  subirCola,
  type ArchivoFoto,
  type DependenciasCola,
  type PedidoSubida,
} from './fotos';

const foto = (name: string, size = 1000, type = 'image/jpeg'): ArchivoFoto => ({ name, type, size });

/** Dependencias falsas que anotan lo que se llamó. `fallaPut` y `fallaConfirmar`: los nombres que fallan una vez. */
function dependencias(opciones: { fallaPut?: string[]; fallaConfirmar?: Record<string, string>; ahora?: () => number } = {}) {
  const llamadas: string[] = [];
  let siguiente = 0;
  const pedidos = new Map<number, string>();
  const fallaPut = new Set(opciones.fallaPut ?? []);
  const fallaConfirmar = new Map(Object.entries(opciones.fallaConfirmar ?? {}));
  const deps: DependenciasCola<ArchivoFoto> = {
    achicar: async (a) => {
      llamadas.push(`achicar ${a.name}`);
      return a;
    },
    pedirSubida: async (a): Promise<PedidoSubida> => {
      siguiente++;
      pedidos.set(siguiente, a.name);
      llamadas.push(`pedir ${a.name} -> ${siguiente}`);
      return { id: siguiente, url_subida: `https://subida/${siguiente}`, expira_en: new Date(Date.now() + 10 * 60_000).toISOString() };
    },
    subir: async (url, a) => {
      llamadas.push(`put ${a.name} ${url}`);
      if (fallaPut.delete(a.name)) throw new Error('sin red');
    },
    confirmar: async (id) => {
      const nombre = pedidos.get(id)!;
      llamadas.push(`confirmar ${id}`);
      const cod = fallaConfirmar.get(nombre);
      if (cod) {
        fallaConfirmar.delete(nombre);
        throw Object.assign(new Error(cod), { codigo: cod });
      }
    },
    borrar: async (id) => {
      llamadas.push(`borrar ${id}`);
    },
    mensaje: (e) => (e instanceof Error ? e.message : 'error'),
    ahora: opciones.ahora,
  };
  return { deps, llamadas };
}

describe('FE-211: la cola de subida, con todas bien (FT1, 4.2)', () => {
  it('sube una por una, en orden, y muestra el avance', async () => {
    const { deps, llamadas } = dependencias();
    const textos: string[] = [];
    const final = await subirCola(armarCola([foto('a.jpg'), foto('b.jpg'), foto('c.jpg')]), deps, (c) =>
      textos.push(resumenCola(c).texto)
    );
    assert.deepEqual(final.map((f) => f.estado), ['lista', 'lista', 'lista']);
    assert.deepEqual(llamadas, [
      'achicar a.jpg', 'pedir a.jpg -> 1', 'put a.jpg https://subida/1', 'confirmar 1',
      'achicar b.jpg', 'pedir b.jpg -> 2', 'put b.jpg https://subida/2', 'confirmar 2',
      'achicar c.jpg', 'pedir c.jpg -> 3', 'put c.jpg https://subida/3', 'confirmar 3',
    ]);
    assert.deepEqual(textos, [
      'Subiendo 1 de 3', 'Subiendo 2 de 3', 'Subiendo 2 de 3', 'Subiendo 3 de 3', 'Subiendo 3 de 3', 'Fotos subidas',
    ]);
    assert.equal(resumenCola(final).enCurso, false);
  });
});

describe('FE-212: la cola con una falla y el reintento (FT1, 1.2 y 4.2)', () => {
  it('una que falla no frena las demás, y el reintento sube solo esa, con la misma URL', async () => {
    const { deps, llamadas } = dependencias({ fallaPut: ['b.jpg'] });
    const primera = await subirCola(armarCola([foto('a.jpg'), foto('b.jpg'), foto('c.jpg')]), deps);
    assert.deepEqual(primera.map((f) => f.estado), ['lista', 'fallida', 'lista']);
    assert.equal(primera[1].error, MENSAJE_SUBIDA_FALLIDA);
    const resumen = resumenCola(primera);
    assert.equal(resumen.texto, 'No se pudo subir 1 foto. El reporte quedó guardado');
    assert.equal(resumen.fallidas, 1);

    llamadas.length = 0;
    const segunda = await subirCola(primera, deps);
    assert.deepEqual(segunda.map((f) => f.estado), ['lista', 'lista', 'lista']);
    // Ni se vuelve a achicar ni se pide otra subida: la URL sigue vigente
    assert.deepEqual(llamadas, ['put b.jpg https://subida/2', 'confirmar 2']);
    assert.equal(resumenCola(segunda).texto, 'Fotos subidas');
  });

  it('con la URL vencida, borra su fila pendiente y pide otra', async () => {
    let reloj = Date.now();
    const { deps, llamadas } = dependencias({ fallaPut: ['a.jpg'], ahora: () => reloj });
    const primera = await subirCola(armarCola([foto('a.jpg')]), deps);
    assert.equal(primera[0].estado, 'fallida');
    reloj += 11 * 60_000;
    llamadas.length = 0;
    const segunda = await subirCola(primera, deps);
    assert.equal(segunda[0].estado, 'lista');
    assert.deepEqual(llamadas, ['borrar 1', 'pedir a.jpg -> 2', 'put a.jpg https://subida/2', 'confirmar 2']);
  });

  it('si no coincide, la API ya la borró: el reintento pide otra; si ya estaba confirmada, queda lista', async () => {
    const { deps, llamadas } = dependencias({ fallaConfirmar: { 'a.jpg': 'ARCHIVO_NO_COINCIDE', 'b.jpg': 'FOTO_YA_CONFIRMADA' } });
    const primera = await subirCola(armarCola([foto('a.jpg'), foto('b.jpg')]), deps);
    assert.deepEqual(primera.map((f) => f.estado), ['fallida', 'lista']);
    assert.equal(primera[0].pedido, null);
    llamadas.length = 0;
    const segunda = await subirCola(primera, deps);
    assert.equal(segunda[0].estado, 'lista');
    assert.deepEqual(llamadas, ['pedir a.jpg -> 3', 'put a.jpg https://subida/3', 'confirmar 3']);
  });

  it('el pedido rechazado por la API (el límite) queda fallido con su mensaje', async () => {
    const { deps } = dependencias();
    deps.pedirSubida = async () => {
      throw Object.assign(new Error('Una intervención puede tener hasta 5 fotos'), { codigo: 'LIMITE_DE_FOTOS' });
    };
    const final = await subirCola(armarCola([foto('a.jpg')]), deps);
    assert.equal(final[0].estado, 'fallida');
    assert.equal(final[0].error, 'Una intervención puede tener hasta 5 fotos');
    assert.equal(resumenCola(final).texto, 'No se pudo subir 1 foto. El reporte quedó guardado');
  });
});

describe('FE-213: los límites de las fotos (FT1, 1.3 y 1.4)', () => {
  it('hasta 5 por intervención, y solo imágenes', () => {
    assert.equal(MAXIMO_FOTOS, 5);
    const cuatro = [foto('1'), foto('2'), foto('3'), foto('4')];
    const r = agregarFotos(cuatro, [foto('5'), foto('6')]);
    assert.deepEqual(r.fotos.map((f) => f.name), ['1', '2', '3', '4', '5']);
    assert.equal(r.error, 'Podés agregar hasta 5 fotos.');
    assert.deepEqual(agregarFotos([], [foto('a'), foto('b')]), { fotos: [foto('a'), foto('b')], error: null });

    const conPdf = agregarFotos([], [foto('remito.pdf', 10, 'application/pdf'), foto('a')]);
    assert.deepEqual(conPdf.fotos.map((f) => f.name), ['a']);
    assert.equal(conPdf.error, 'Solo se pueden agregar fotos.');

    // Con lugares que quedan en la intervención
    assert.equal(agregarFotos([], [foto('a'), foto('b')], 1).error, 'Entra 1 foto más.');
    assert.deepEqual(agregarFotos([], [foto('a')], 0).fotos, []);
  });

  it('JPEG, PNG o WEBP hasta 10 MB, después de achicarla', () => {
    assert.equal(TAMANO_MAXIMO_FOTO, 10_485_760);
    assert.equal(errorFotoLista(foto('a', TAMANO_MAXIMO_FOTO)), null);
    assert.equal(errorFotoLista(foto('a', TAMANO_MAXIMO_FOTO + 1)), 'La foto pesa más de 10 MB.');
    assert.equal(errorFotoLista(foto('a', 0)), 'La foto está vacía.');
    assert.equal(errorFotoLista(foto('a.png', 10, 'image/png')), null);
    assert.equal(errorFotoLista(foto('a.webp', 10, 'image/webp')), null);
    assert.equal(errorFotoLista(foto('a.heic', 10, 'image/heic')), 'Ese formato de foto no se puede subir: solo JPEG, PNG o WEBP.');
  });

  it('una foto que después de achicarla sigue grande no se pide a la API', async () => {
    const { deps, llamadas } = dependencias();
    const final = await subirCola(armarCola([foto('enorme.jpg', TAMANO_MAXIMO_FOTO + 1)]), deps);
    assert.equal(final[0].estado, 'fallida');
    assert.equal(final[0].error, 'La foto pesa más de 10 MB.');
    assert.deepEqual(llamadas, ['achicar enorme.jpg']);
  });
});
