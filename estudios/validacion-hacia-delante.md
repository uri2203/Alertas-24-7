# Validación hacia delante (papel) — cómo se pone en marcha y cómo se lee

El backtest con umbral 60 prometió **+1,604% por operación** fuera de muestra.
Esto sirve para comprobar si eso se sostiene con el mercado en directo, que es
lo único que no se puede falsear.

## Lo que había que arreglar antes (y ya está)

La cuenta de papel tenía tres defectos que habrían hecho inútil la validación:

1. **BTC abría con tamaño CERO.** El tamaño se calculaba con
   `Math.floor(riskAmount / slDistance)` en unidades **enteras**: con BTC a
   46.443 y el stop a 1.043, eso es `floor(200/1043) = 0`. Cada operación de
   BTC habría registrado exactamente 0 y quedado como BREAKEVEN. En ETH daba 2
   unidades, que arriesgan 140 en vez de 200 (30% de error). Las criptomonedas
   se operan en fracciones. Ahora el riesgo sale exacto: 200 en los 7 pares.

2. **No cobraba ni un céntimo de comisión.** Ahora 0,1% por lado sobre el
   nocional de cada extremo. En la prueba real, una operación que **pegó su
   objetivo** cerró con +2,32 bruto y −3,01 neto: el código viejo la habría
   apuntado como acierto.

3. **Miraba solo el precio del momento**, 2 velas de 1m una vez por ciclo de 15
   minutos: veía 2 minutos de cada 15. Si el stop se tocaba y el precio se
   recuperaba, no quedaba registrado — y como el stop está más cerca que el
   objetivo, ese punto ciego inflaba los resultados. Ahora recorre el camino
   real con velas de 5m y usa `recorrerCamino`, la misma función que el
   evaluador de señales: una sola implementación.

## Cómo se pone en marcha

El escáner ya lo hace solo: cada señal que pasa el umbral abre una operación de
papel y se evalúa en cada ciclo. No hay nada que activar. Solo necesita estar
**corriendo de forma continua** (el servicio de Render), porque una señal
perdida no se recupera.

El umbral está en 60 (`UMBRAL_PRODUCCION` en `engine/decision.js`).

## Cómo se lee

```
node estudios/informe-papel.js
```

Da: operaciones cerradas y abiertas, periodo cubierto, **huecos** (avisa si
estuvo caído), aciertos, neto por operación, comisiones pagadas frente a P&L
bruto, salidas por motivo, dirección, desglose por par y la **prueba de
concentración** (qué queda al quitar el mejor par y los dos mejores), que es la
que tumbó los resultados retrospectivos anteriores.

## Cuánto hay que esperar

Lo medido: 52 operaciones en 200 días con los 7 pares → **una operación cada
3,8 días**. Para llegar a 30 operaciones hacen falta **unos 115 días, cerca de
4 meses**. Y eso es el techo: en vivo se aplican además el enfriamiento, el
anti-contradicción, el filtro de correlación, el límite de 3 posiciones y
"una sola señal por ciclo".

Esto no se juzga en una semana. Si a los 15 días hay 4 operaciones, el informe
dirá que no se puede concluir nada, y será verdad.

## Cómo se decide

El informe **se niega a dar veredicto por debajo de 30 operaciones cerradas**,
en vez de soltar una cifra que parezca una conclusión. A partir de ahí:

| Lo que salga | Qué significa |
|---|---|
| Neto por operación ≤ 0 | El papel no confirma la ventaja. Era el régimen. |
| Menos de la mitad de +1,604% | El backtest estaba inflado. |
| Desaparece al quitar un par | No es una ventaja, es un par. |
| Se sostiene | Primera señal seria de que hay algo. |

## Lo que esto sigue sin responder

Quién está obligado a operar en tu contra cuando la condición aparece. Si el
papel confirma, habrá que buscar esa respuesta antes de poner dinero: una
ventaja sin mecanismo que la explique es una racha hasta que se demuestre lo
contrario.
