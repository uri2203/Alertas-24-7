const t0 = Date.now();
const cfg = {
  symbols: ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'],
  tfs: ['1h','4h','1d'],
  telegram: { token: '', chatId: '' },
};
const { startScanner, STATE, MARCO_ENTRADA } = await import('./engine/scanner.js');
console.log('   MARCO_ENTRADA =', MARCO_ENTRADA);
startScanner(cfg);
await new Promise(r => setTimeout(r, 150000));
console.log('\n   --- TRAS UN CICLO ---');
console.log('   ciclos:', STATE.scanCount, '| segundos:', ((Date.now() - t0) / 1000).toFixed(0));
console.log('   optimizados:', STATE.optimizer?.optimized, '| ultima corrida:', STATE.optimizer?.lastRun);
process.exit(0);
