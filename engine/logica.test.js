// Pruebas de la logica que estaba mal: evaluacion contra stop/objetivo,
// descarte de la vela en curso y contadores de calidad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recorrerCamino } from './tracker.js';
import { analyzeMultiTF } from './confluence.js';
import { fetchCandles, PRECIO_EN_VIVO } from './scanner.js';

const vela = (low, high) => ({ time: 1, low, high, open: low, close: high, vol: 1 });

test('LARGO: si el stop se toca primero, es perdida aunque luego suba', () => {
  const rec = { signal: 'LONG', sl: 90, t1: 120 };
  const camino = [vela(95, 105), vela(88, 100), vela(100, 130)];
  const s = recorrerCamino(rec, camino);
  assert.equal(s.motivo, 'SL');
  assert.equal(s.precio, 90);
});

test('LARGO: si el objetivo se toca primero, es ganancia', () => {
  const rec = { signal: 'LONG', sl: 90, t1: 120 };
  const s = recorrerCamino(rec, [vela(95, 105), vela(100, 125)]);
  assert.equal(s.motivo, 'TP1');
  assert.equal(s.precio, 120);
});

test('si stop y objetivo caen en la misma vela, se asume el stop', () => {
  const rec = { signal: 'LONG', sl: 90, t1: 120 };
  const s = recorrerCamino(rec, [vela(85, 125)]);
  assert.equal(s.motivo, 'SL', 'criterio conservador, igual que el backtester');
});

test('CORTO: el stop esta arriba y el objetivo abajo', () => {
  const rec = { signal: 'SHORT', sl: 110, t1: 80 };
  assert.equal(recorrerCamino(rec, [vela(100, 115)]).motivo, 'SL');
  assert.equal(recorrerCamino(rec, [vela(75, 105)]).motivo, 'TP1');
});

test('mientras no se toque nada, la operacion sigue abierta (no se inventa resultado)', () => {
  const rec = { signal: 'LONG', sl: 90, t1: 120 };
  assert.equal(recorrerCamino(rec, [vela(95, 105), vela(97, 110)]), null);
});

test('un registro sin niveles no se puede evaluar por niveles', () => {
  assert.equal(recorrerCamino({ signal: 'LONG' }, [vela(1, 2)]), null);
});

test('fetchCandles descarta la vela en curso y guarda su precio', async () => {
  const real = globalThis.fetch;
  const ahora = Date.now();
  const k = (t, cierre, close) => [t, '1', '2', '0.5', String(close), '10', cierre];
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => [
      k(ahora - 7200000, ahora - 3600000, 100),   // cerrada
      k(ahora - 3600000, ahora + 3600000, 123.45), // EN CURSO
    ],
  });
  try {
    const v = await fetchCandles('TESTUSDT', '1h', 2);
    assert.equal(v.length, 1, 'la vela en curso no debe devolverse');
    assert.equal(v[0].close, 100);
    assert.equal(PRECIO_EN_VIVO['TESTUSDT'], 123.45, 'su precio si se aprovecha');
    assert.ok(!('cierrePrevisto' in v[0]), 'el campo interno no se filtra al resto');
  } finally {
    globalThis.fetch = real;
  }
});

test('analyzeMultiTF devuelve quality (sin ella los contadores daban NaN)', () => {
  const serie = (n, paso) => Array.from({ length: n }, (_, i) => {
    const p = 100 + i * paso;
    return { time: 1000 + i, open: p, high: p + 1, low: p - 1, close: p, vol: 100 };
  });
  const r = analyzeMultiTF({ '4h': serie(120, 0.5), '1d': serie(120, 0.5) });
  assert.ok(r, 'con dos marcos y 120 velas debe analizar');
  assert.ok(['elite', 'strong', 'moderate', 'weak'].includes(r.quality), `quality=${r.quality}`);
});

test('fetchCandles pagina hacia atras cuando se piden mas de 1000 velas', async () => {
  const real = globalThis.fetch;
  const cerradas = Date.now() - 1000 * 60 * 60 * 24 * 400;
  let peticiones = 0;
  const vistos = [];
  globalThis.fetch = async (url) => {
    peticiones++;
    const u = new URL(url);
    const limit = Number(u.searchParams.get('limit'));
    const hasta = u.searchParams.get('endTime');
    vistos.push({ limit, hasta: hasta ? Number(hasta) : null });
    // Devuelve `limit` velas que terminan en `hasta` (o en una fecha fija).
    const fin = hasta ? Number(hasta) : cerradas;
    const paso = 4 * 60 * 60 * 1000;
    return {
      ok: true,
      json: async () => Array.from({ length: limit }, (_, i) => {
        const abre = fin - (limit - i) * paso;
        return [abre, '1', '2', '0.5', '1.5', '10', abre + paso];
      }),
    };
  };
  try {
    const v = await fetchCandles('TESTUSDT', '4h', 2500);
    assert.equal(v.length, 2500, 'debe juntar las paginas hasta completar lo pedido');
    assert.ok(peticiones >= 3, `2500 velas necesitan al menos 3 paginas, hubo ${peticiones}`);
    assert.equal(vistos[0].hasta, null, 'la primera pagina pide lo mas reciente');
    assert.ok(vistos[1].hasta < vistos[0].limit * 1e12, 'las siguientes piden hacia atras con endTime');
    for (let i = 1; i < v.length; i++) {
      assert.ok(v[i].time > v[i - 1].time, `las velas deben quedar en orden ascendente (fallo en ${i})`);
    }
    assert.equal(new Set(v.map(c => c.time)).size, v.length, 'sin velas repetidas entre paginas');
  } finally {
    globalThis.fetch = real;
  }
});
