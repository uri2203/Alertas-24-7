// ═══════════════════════════════════════════════════════════════
//  engine/etiquetas.js — que cuenta como ganar, para el que aprende
//
//  Los bucles de ML y RL etiquetaban sus ejemplos con un stop y un objetivo
//  SIMETRICOS a 2xATR, es decir R:R 1:1. El sistema real opera con R:R 2,46.
//  Medido sobre 555 ejemplos (7 pares, 1h y 4h): el 27,9% de las etiquetas
//  cambian al usar los niveles de verdad, y lo que el agente creia un 50,1%
//  de setups ganadores es en realidad un 25,0%. Aprendia que se gana el doble
//  de veces de lo que se gana.
//
//  Aqui se etiqueta con los MISMOS niveles que usa el sistema para operar y
//  con los MISMOS costos, recorriendo el camino con la misma funcion que el
//  tracker y la cuenta de papel.
// ═══════════════════════════════════════════════════════════════
import { calcDynamicSL, calcDynamicTP } from './risk.js';
import { detectRegime } from './regime.js';
import { recorrerCamino } from './tracker.js';

export const COSTO_IDA_VUELTA = 0.002;

/**
 * @returns {null|{gano:boolean, neto:number, resuelta:boolean, motivo:string}}
 *   null cuando faltan datos para etiquetar: es preferible descartar el ejemplo
 *   a inventarle un ATR y ensuciar el entrenamiento.
 */
export function etiquetar(sig, ventana, entrada, futuro) {
  const atr = sig?.atr;
  if (!(atr > 0) || !(entrada > 0) || !futuro?.length) return null;

  const regimen = detectRegime(ventana)?.regime ?? null;
  const sl = calcDynamicSL(entrada, sig.signal, atr, null, regimen);
  const { t1 } = calcDynamicTP(entrada, sl, sig.signal, null, regimen);
  if (!Number.isFinite(sl) || !Number.isFinite(t1)) return null;

  const salida = recorrerCamino({ signal: sig.signal, sl, t1 }, futuro);
  // Sin resolver dentro de la ventana: se cierra a mercado, como hace el
  // sistema de verdad a las 24 h. No se adivina.
  const precioSalida = salida ? salida.precio : futuro[futuro.length - 1].close;

  const dir = sig.signal === 'LONG' ? 1 : -1;
  const bruto = ((precioSalida - entrada) / entrada) * dir;
  const neto = bruto - COSTO_IDA_VUELTA;

  return {
    gano: neto > 0,
    neto: +neto.toFixed(5),
    resuelta: !!salida,
    motivo: salida ? salida.motivo : 'TIEMPO',
  };
}
