// ═══════════════════════════════════════════════════════════════
//  local-scanner.js  v7
//  Corre en tu PC con:  node local-scanner.js
//  Envía alertas a Telegram DIRECTAMENTE (sin servidor).
//
//  QUE CAMBIO EN LA v7 Y POR QUE
//  Hasta la v6 este archivo era un SEGUNDO SISTEMA que decidia por su cuenta,
//  y decidia peor:
//    - Usaba scoreSignal (escala 0-11) con minScore 3, mientras el sistema real
//      exige 60 sobre 100 de structureScore. El mensaje de Telegram ademas decia
//      "score >= 3/4" y mandaba "<score>/100": dos cifras falsas.
//    - Miraba UN SOLO marco temporal por alerta. El sistema real exige que al
//      menos dos marcos coincidan.
//    - Incluia 5m, que el propio escaner descarta por ruidoso.
//    - Tenia su propio fetchCandles contra api.binance.com, sin la lista de
//      servidores de reserva y, sobre todo, SIN descartar la vela en curso: es
//      decir, decidia con una vela a medio formar.
//    - No calculaba stop ni objetivo, asi que las alertas salian con "—".
//    - Listaba 14 pares (incluido MATICUSDT, que ya no existe con ese nombre)
//      frente a los 7 del sistema.
//
//  Ahora NO decide nada por su cuenta: llama a decidirSenal, la misma funcion
//  que usan el servidor y el backtester, con el mismo umbral y los mismos
//  datos. Si algun dia cambias el criterio, cambia aqui tambien.
// ═══════════════════════════════════════════════════════════════
import { fetchCandles, PRECIO_EN_VIVO, MARCO_ENTRADA } from './engine/scanner.js';
import { decidirSenal, UMBRAL_PRODUCCION } from './engine/decision.js';
import { sendTelegram, buildAlertMessage } from './engine/telegram.js';
import { existsSync } from 'node:fs';

// Node lee el .env por si mismo desde la v21.7: asi este script arranca con un
// 'node local-scanner.js' pelado, sin npm install previo. Antes importaba
// dotenv, que no esta instalada en una copia recien clonada, y el archivo ni
// llegaba a arrancar.
if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(); } catch (e) { console.error('No se pudo leer .env:', e.message); }
}

const CONFIG = {
  // Los mismos valores por defecto y las mismas variables de entorno que server.js.
  symbols: (process.env.SCAN_SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT').split(','),
  tfs:     (process.env.SCAN_TFS     || '1h,4h,1d').split(','),
  telegram: {
    token:  process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID   || '',
  },
  signalCooldownMs: 60 * 60 * 1000,   // 1 h por par: los marcos son de 1h en adelante
  scanIntervalMs:   15 * 60 * 1000,   // un ciclo cada 15 min
};

const ultimaAlerta = {};
let ciclos = 0, enviadas = 0;

async function runCycle() {
  ciclos++;
  console.log(`\n[CICLO #${ciclos}] ${new Date().toLocaleTimeString('es-MX')} — umbral ${UMBRAL_PRODUCCION}/100`);
  let operables = 0;

  for (const sym of CONFIG.symbols) {
    try {
      // Mismos marcos y mismo descarte de ruido que el escaner del servidor.
      const velasPorTF = {};
      for (const tf of CONFIG.tfs) {
        if (tf === '1m' || tf === '5m' || tf === '15m') continue;
        const velas = await fetchCandles(sym, tf);
        if (velas && velas.length >= 50) velasPorTF[tf] = velas;
        await new Promise(r => setTimeout(r, 200));
      }
      if (Object.keys(velasPorTF).length < 2) {
        console.log(`   ${sym}: menos de dos marcos con datos, se salta`);
        continue;
      }

      // MARCO_ENTRADA, el mismo que produccion. Esto estaba cogiendo la ultima
      // clave del objeto, que con los marcos 1h, 4h, 1d es el DIARIO: el escaner
      // local habria seguido entrando en diario cuando produccion ya entra en 4h,
      // que es exactamente la divergencia que se acaba de arreglar.
      const marcoEntrada = velasPorTF[MARCO_ENTRADA] ? MARCO_ENTRADA : Object.keys(velasPorTF).pop();
      const precio = PRECIO_EN_VIVO[sym] ?? velasPorTF[marcoEntrada].at(-1).close;

      const d = decidirSenal({
        velasPorTF,
        marcoEntrada,
        sym,
        umbralMin: UMBRAL_PRODUCCION,
        scoreMinimo: UMBRAL_PRODUCCION,
        precioEntrada: precio,
      });

      if (!d.ok) {
        console.log(`   ${sym}: ${d.motivo}`);
        continue;
      }
      operables++;

      const key = sym;
      const desde = Date.now() - (ultimaAlerta[key] || 0);
      if (desde <= CONFIG.signalCooldownMs) {
        console.log(`   ⏳ ${sym} en espera — ${Math.ceil((CONFIG.signalCooldownMs - desde) / 60000)} min`);
        continue;
      }
      ultimaAlerta[key] = Date.now();
      enviadas++;

      const emoji = d.direccion === 'LONG' ? '🟢' : '🔴';
      console.log(`${emoji} ${d.direccion} ${sym} ${marcoEntrada} — ${d.score}/100 (${d.quality}) · entrada ${d.entry} · stop ${d.sl} · obj ${d.t1} · R:R ${d.rr}`);

      if (CONFIG.telegram.token && CONFIG.telegram.chatId) {
        // buildAlertMessage espera exactamente la forma que devuelve decidirSenal.
        const sig = {
          signal: d.direccion, score: d.score, quality: d.quality, reasons: d.reasons,
          entry: d.entry, sl: d.sl, t1: d.t1, t2: d.t2, rr: d.rr,
          atr: (d.atrPct / 100) * d.entry, regime: d.regimen,
        };
        const texto = buildAlertMessage(sym, marcoEntrada, sig) +
          '\n\n🖥 <i>Enviada por el escáner local, no por el servidor.</i>';
        const r = await sendTelegram(CONFIG.telegram.token, CONFIG.telegram.chatId, texto);
        console.log(r.ok ? '   ✅ Telegram enviado' : `   ❌ Telegram: ${JSON.stringify(r)}`);
      }
    } catch (e) {
      // Sin silencio: un fallo que no se ve es un fallo que no se arregla.
      console.error(`   [ERROR] ${sym}: ${e.message}`);
    }
  }

  console.log(`[CICLO #${ciclos}] ${operables} operables · ${enviadas} alertas enviadas en total`);
}

async function latido() {
  if (!CONFIG.telegram.token || !CONFIG.telegram.chatId) return;
  await sendTelegram(CONFIG.telegram.token, CONFIG.telegram.chatId,
    `💓 <b>Escáner LOCAL en marcha</b>
🕐 ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}
📊 ${CONFIG.symbols.length} pares × ${CONFIG.tfs.join(', ')}
⏱ Un ciclo cada ${CONFIG.scanIntervalMs / 60000} min
🔔 Umbral ${UMBRAL_PRODUCCION}/100, el mismo que el servidor`);
}

console.log('╔══════════════════════════════════════════════════╗');
console.log('║  Escáner LOCAL v7 — misma decisión que el servidor ║');
console.log(`║  ${CONFIG.symbols.length} pares · ${CONFIG.tfs.join(', ')} · umbral ${UMBRAL_PRODUCCION}/100              ║`);
console.log('╚══════════════════════════════════════════════════╝');
console.log('OJO: si el servidor tambien esta corriendo, recibiras la alerta dos veces.\n');

if (!CONFIG.telegram.token || !CONFIG.telegram.chatId) {
  console.log('⚠️  Falta configurar en .env:\n   TELEGRAM_BOT_TOKEN=...\n   TELEGRAM_CHAT_ID=...\n');
} else {
  latido();
}

runCycle();
setInterval(runCycle, CONFIG.scanIntervalMs);
setInterval(latido, 6 * 60 * 60 * 1000);
