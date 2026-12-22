// ═══════════════════════════════════════════════════════════════
//  engine/telegram.js  —  Trading Dashboard PRO v8.0 HUNTER
// ═══════════════════════════════════════════════════════════════

// Telegram rechaza el mensaje entero (HTTP 400) si un campo de texto trae < > o &.
// Antes eso perdia la alerta en silencio; ahora ademas no puede ocurrir.
const esc = v => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fp = v => {
  if (!v || isNaN(v)) return '—';
  return v > 100
    ? v.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : v.toFixed(4);
};

export function buildAlertMessage(sym, tf, sig) {
  const emoji = sig.signal === 'LONG' ? '🟢' : '🔴';
  const time  = new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });

  // Quality badge
  const qualityEmoji = sig.quality === 'elite' ? '🏆' : '💪';
  const symE = esc(sym), tfE = esc(tf).toUpperCase();

  // News alert
  const newsScore = sig.newsScore || 0;
  const newsLine = newsScore >= 75
    ? `\n🚨 <b>NOTICIA EXTREMA:</b> ${newsScore}/100 — Movimiento violento detectado`
    : newsScore >= 50
    ? `\n⚡ <b>NOTICIA ALTA:</b> ${newsScore}/100 — Alta volatilidad`
    : newsScore >= 25
    ? `\n📰 <b>Noticia moderada:</b> ${newsScore}/100`
    : '';

  // Agent sizing
  const sizing = sig.agentSizing || { multiplier: 1.0, label: 'NORMAL' };
  const sizingLine = sizing.multiplier >= 2.5
    ? `\n🦈 <b>ELITE HUNTER:</b> ${esc(sizing.label)} (${sizing.multiplier}x posición)`
    : sizing.multiplier >= 2.0
    ? `\n🦈 <b>HUNTER MODE:</b> ${esc(sizing.label)} (${sizing.multiplier}x posición)`
    : sizing.multiplier >= 1.5
    ? `\n🎯 <b>Conviction:</b> ${esc(sizing.label)} (${sizing.multiplier}x)`
    : '';

  // Aviso de pico de volatilidad.
  // ANTES decia: "News SL/TP: ATR 1.2x SL / 3.0x TP", justo al lado del Stop. Y
  // era MENTIRA: newsSLTPAdjustment() devuelve esos multiplicadores, el escaner
  // los guarda en sig.newsSLAdjustment... y NADIE los aplica a sl, t1 ni t2. Los
  // niveles impresos eran los normales. Medido: pasaria en el 14,22% de las
  // velas, o sea en 1 de cada 7 alertas.
  // Ahora se dice lo unico cierto: que se detecto el pico. Aplicar los
  // multiplicadores cambiaria los niveles de 1 de cada 7 alertas, y el backtest
  // no modela nada de esto (cero referencias a noticias): es una decision de
  // producto que exige medirse antes.
  const newsAdj = sig.newsSLAdjustment;
  const newsAdjLine = newsAdj
    ? `\n⚡ <b>Pico de volatilidad</b> (${esc(newsAdj.reason === 'EXTREME_NEWS' ? 'fuerte' : 'moderado')}). Los niveles de abajo NO llevan ajuste por esto.`
    : '';

  // Macro
  const macroLine = sig.macro
    ? `\n📈 <b>Macro:</b> ${sig.macro === 'bullish' ? '🟢 Alcista' : sig.macro === 'bearish' ? '🔴 Bajista' : '⚪ Neutral'}`
    : '';

  // Pullback zone
  const pullbackLine = sig.pullback
    ? `\n🎯 <b>Pullback:</b> ${sig.pullback}`
    : '';

  // Reasons
  const reasonsLine = sig.reasons && sig.reasons.length > 0
    ? `\n🔍 <b>Confluencia:</b> ${sig.reasons.slice(0, 5).map(esc).join(', ')}`
    : '';

  // Regime
  const regimeLine = sig.regime
    ? `\n📊 <b>Regime:</b> ${esc(sig.regime)}`
    : '';

  // ML
  // Un stop movil que no se avisa no existe: el usuario opera a mano y nadie
  // le dice que mueva la orden. Sin este aviso el trailing solo existe en el backtest.
  const trailingLine = sig.atr > 0
    ? `\n🔒 <i>Stop movil activo: si la operacion gana mas de un 1% te aviso para que muevas el stop. Mientras no llegue aviso, dejalo donde esta. El sistema sigue la operacion hasta 48 h.</i>\n`
    : '';

  const mlLine = sig.mlConfidence
    ? `\n🤖 <b>ML:</b> ${(sig.mlConfidence * 100).toFixed(0)}% confianza`
    : '';

  return `${emoji} <b>SEÑAL ${esc(sig.signal)} — ${symE} ${tfE}</b>
${qualityEmoji} <b>Calidad:</b> ${esc(sig.quality?.toUpperCase())} (${sig.score}/100)${sizingLine}${newsLine}

🕐 <b>Hora MX:</b> ${time}${macroLine}${pullbackLine}${regimeLine}${mlLine}${reasonsLine}

💰 <b>Niveles:</b>
  • Entrada:  <code>${fp(sig.entry)}</code>
  • Stop:     <code>${fp(sig.sl)}</code>${newsAdjLine}
  • Target 1: <code>${fp(sig.t1)}</code>
  • Target 2: <code>${fp(sig.t2)}</code>
  • R:R:      <code>${esc(sig.rr || '—')}</code>
  • ATR(14):  <code>${fp(sig.atr)}</code>
${trailingLine}
⚠️ <i>Sistema automático v8.0 ELITE HUNTER. Valida siempre.</i>`;
}

// ── AVISO DE STOP MOVIL ──────────────────────────────────────────
// Sin este mensaje el stop movil no existe fuera del backtest: el usuario opera
// a mano y nadie le dice que mueva la orden.
export function buildTrailingMessage(a) {
  const fp = n => (n == null ? '—' : String(n));
  const dir = a.signal === 'LONG' ? 'sube' : 'baja';
  return `🔒 <b>MOVER STOP</b> — ${a.sym} ${a.signal}

  • Stop nuevo:  <code>${fp(a.nivel)}</code>
  • Stop viejo:  <code>${fp(a.anterior)}</code>
  • Entrada:     <code>${fp(a.entrada)}</code>

Ve al exchange y ${dir} tu stop a <code>${fp(a.nivel)}</code>.
Con eso la operación ya no puede acabar en pérdida: deja asegurado un ${a.aseguradoPct}%.

<i>Si no lo mueves, la operación sigue con el stop viejo y este aviso no cuenta.</i>`;
}

const TELEGRAM_TIMEOUT_MS = 10 * 1000;
const TELEGRAM_INTENTOS   = 3;
const dormir = ms => new Promise(r => setTimeout(r, ms));

/**
 * Envia la alerta y DEVUELVE si llego: { ok, status, error, intentos }.
 * Antes atrapaba el error y devolvia {ok:false} que nadie miraba, asi que el log
 * decia ENVIADO aunque Telegram hubiera rechazado el mensaje. Quien llama DEBE mirar `ok`.
 */
export async function sendTelegram(token, chatId, text) {
  if (!token || !chatId) {
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID sin configurar', intentos: 0 };
  }

  let ultimoError = null, ultimoStatus = null;

  for (let intento = 1; intento <= TELEGRAM_INTENTOS; intento++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
        signal:  AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });

      ultimoStatus = res.status;
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.ok) {
        return { ok: true, status: res.status, intentos: intento, result: data.result };
      }

      ultimoError = data.description || `HTTP ${res.status}`;

      // 4xx que no sea 429: el mensaje esta mal (chat_id erroneo, HTML invalido).
      // Reintentar no lo arregla y solo retrasa el ciclo.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { ok: false, status: res.status, error: ultimoError, intentos: intento };
      }

      // 429: Telegram dice cuantos segundos hay que esperar.
      const espera = (res.status === 429 && data.parameters?.retry_after)
        ? data.parameters.retry_after * 1000
        : 1000 * intento;
      if (intento < TELEGRAM_INTENTOS) await dormir(espera);

    } catch (e) {
      ultimoError = e.name === 'TimeoutError'
        ? `timeout tras ${TELEGRAM_TIMEOUT_MS / 1000}s`
        : e.message;
      if (intento < TELEGRAM_INTENTOS) await dormir(1000 * intento);
    }
  }

  return { ok: false, status: ultimoStatus, error: ultimoError, intentos: TELEGRAM_INTENTOS };
}
