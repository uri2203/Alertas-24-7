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

  // SL/TP adjustment for news
  const newsAdj = sig.newsSLAdjustment;
  const newsAdjLine = newsAdj
    ? `\n⚡ <b>News SL/TP:</b> ${esc(newsAdj.label)}`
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

⚠️ <i>Sistema automático v8.0 ELITE HUNTER. Valida siempre.</i>`;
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
