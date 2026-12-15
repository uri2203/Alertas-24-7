const cfg = {
  symbols: ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'],
  tfs: ['1h','4h','1d'],
  telegram: { token: '', chatId: '' },   // sin credenciales: no manda nada
};
const { startScanner, STATE } = await import('./engine/scanner.js');
startScanner(cfg);
// Un ciclo y fuera: no quiero que se quede dando vueltas.
await new Promise(r => setTimeout(r, 150000));
console.log('\n   --- ESTADO TRAS UN CICLO ---');
console.log('   ciclos:', STATE.scanCount, '| sesion:', STATE.session);
console.log('   senales vivas:', Object.keys(STATE.signals || {}).length);
console.log('   estructura:', JSON.stringify(STATE.structure));
process.exit(0);
