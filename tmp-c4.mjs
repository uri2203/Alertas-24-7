const cfg = { symbols: ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'],
              tfs: ['1h','4h','1d'], telegram: { token: '', chatId: '' } };
const { startScanner, STATE } = await import('./engine/scanner.js');
startScanner(cfg);
await new Promise(r => setTimeout(r, 140000));
console.log('\n   ciclos:', STATE.scanCount, '| errores:', (STATE.errors || []).length);
if ((STATE.errors || []).length) console.log('   primeros:', JSON.stringify(STATE.errors.slice(0, 3)));
console.log('   estructura:', JSON.stringify(STATE.structure));
process.exit(0);
