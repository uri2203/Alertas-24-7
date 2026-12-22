# Rehacer la condición de entrada

**Fecha:** 2026-12-14
**Punto de partida:** el estudio anterior midió que el umbral de producción (70)
se cruza en 7 de 6314 barras. Esto parte de ahí y pregunta *por qué*, con el
reparto de puntos medido barra a barra, no supuesto.
**Reproducir:** `node estudios/calibrar-umbral.js`

## 1. Dónde se perdían los puntos

Se instrumentó `structureScore` para que devuelva, por componente, cuántos
puntos aportó y cuántos podía aportar (`detalle`). Medición sobre 1040 barras
de 4 pares:

| Componente | Media | Techo | % de barras en cero o negativo |
|---|---:|---:|---:|
| confluencia | 7,8 | 25 | 0% |
| pullback | 0,4 | 12 | **96%** |
| bos | 0,1 | 8 | **98%** |
| ob_fvg | 0,2 | 5 | **94%** |
| **rsi** | **0,0** | 8 | **100%** |
| volumen | 2,8 | 8 | 58% |
| ema | 4,1 | 8 | 0% |
| momento | 1,0 | 3 | 66% |
| volatilidad | 2,8 | 3 | 6% |
| **tiempo + castigos** | **−8,1** | 20 | **94%** |
| **SUMA de las medias** | **11,1** | 100 | — |

El sistema promediaba **11 puntos sobre una escala donde necesita 70**.

## 2. Los tres defectos, y lo que se hizo

### a) El RSI no otorgó un solo punto en su vida (8 pts muertos)

`calcRSI` devuelve `{ value, rising }`, un **objeto**. El código comparaba ese
objeto con números:

```js
if (indicators.rsi < 70 && indicators.rsi > 30)   // objeto < 70 → NaN → false
```

Siempre falso, en el 100% de 1040 barras. Arreglado leyendo `.value`, con
tolerancia a que llegue ya como número y sin regalar puntos si es inválido.

### b) La ausencia de pullback se castigaba DOS veces (−8 pts)

Si no hay pullback no se suman sus 12 puntos — correcto. Pero además se
restaban 8 más (`penalizacion_sin_pullback`). Como el pullback falta en el
94-98% de las barras, ese doble castigo era el principal responsable de que la
media fuera 11. **Quitado el castigo; la ausencia sigue costando sus 12 puntos.**

### c) Un castigo que no cambiaba ninguna decisión (−15 pts)

Con macro neutral se restaban 15 puntos... pero con macro neutral la dirección
es `WAIT` y la señal se descarta igual. El castigo no alteraba ni una decisión:
solo hundía la escala. **Quitado.** Esas barras se siguen descartando.

Lo que **no** se tocó: el castigo por marcos que se contradicen (−5), que sí es
información que no está recogida en otro sitio. Ni un solo umbral del producto.

## 3. Efecto sobre la escala (mismas 1040 barras)

| | Antes | Después |
|---|---:|---:|
| Media del total | 11,1 | **24,7** |
| Mediana | 13 | 23 |
| p90 | 33 | 44 |
| Máximo | 70 | 73 |
| Aporte del RSI | 0,0 / 8 | **5,3 / 8** |
| Aporte de tiempo + castigos | −8,1 / 20 | **+0,2 / 20** |
| Barras ≥ 70 | 1 de 1040 | 1 de 1040 |

**La escala ya mide algo, pero el umbral de 70 sigue cruzándose una vez en 1040
barras.** El motivo es estructural y la tabla del punto 1 lo dice: pullback,
BOS y OB/FVG suman 25 puntos y están en cero el 94-98% del tiempo. Sin ellos el
techo real ronda 75, y la confluencia promedia 7,8 de sus 25.

## 4. El umbral, elegido sin hacer trampa

Elegir el umbral mirando todo el historial y después presentar el resultado
como "fuera de muestra" es mentirse: es el mismo dato con otro nombre. Así que
se calculó la distribución **solo con el 70% inicial** y de ahí salen los
candidatos. Un único umbral para los 7 pares (1 parámetro), no uno por par (7).

Distribución dentro de muestra (1988 barras): mediana 23 | p90 42 | p95 48 |
p98 55 | p99 60 | máx 78

| Candidato | Umbral | Cruces dentro | Cruces fuera |
|---|---:|---:|---:|
| p90 | 42 | 232 | 330 |
| p95 | 48 | 105 | 183 |
| **p98** | **55** | 42 | 75 |
| p99 | 60 | 21 | 34 |

**Aviso importante:** la distribución *fuera* de muestra está desplazada hacia
arriba (mediana 35 frente a 23 dentro). Es decir, el tramo final es de otro
régimen, y cualquier umbral fijado en el tramo inicial dispara más de lo
previsto en el final. Eso infla por sí solo el número de operaciones de la
prueba, sin que ninguna mejore.

## 5. Resultado con los umbrales calibrados

7 pares × 1500 velas de 4h, misma maquinaria del backtester (stop antes que
objetivo, 0,2% ida y vuelta descontado, corte al 70%).
Reproducir: `VELAS=1500 UMBRAL=60 node estudios/medir-operaciones.js`

### Umbral 55 (p98) — 82 operaciones

| | Ops | Aciertos | Neto | Por operación |
|---|---:|---:|---:|---:|
| Dentro de muestra | 38 | 39,5% | +14,72% | +0,387% |
| FUERA de muestra | 44 | 54,5% | +35,91% | +0,816% |

**No aguanta el examen.** Quitando ADAUSDT (+38,86%) el resto queda en
**−2,95%**; quitando los dos mejores, −12,98%. Solo 3 de 7 pares en positivo.
Es el mismo cuadro frágil de antes.

### Umbral 60 (p99) — 52 operaciones

| | Ops | Aciertos | Neto | Por operación |
|---|---:|---:|---:|---:|
| Dentro de muestra | 22 | 40,9% | +6,51% | +0,296% |
| FUERA de muestra | 30 | 56,7% | +48,12% | +1,604% |

| Par | Ops (fuera) | Neto |
|-----|---:|-----:|
| ADAUSDT  | 4 | +19,89% |
| DOGEUSDT | 4 | +14,48% |
| SOLUSDT  | 5 | +13,57% |
| BTCUSDT  | 4 |  +5,17% |
| XRPUSDT  | 5 |  +2,55% |
| BNBUSDT  | 1 |  −2,53% |
| ETHUSDT  | 7 |  −5,02% |

**Este sí aguanta el examen que el otro no pasa:**

- Quitando el mejor par: **+28,22%**. Quitando los dos mejores: **+13,74%**.
- **5 de 7 pares en positivo** (antes eran 3 de 7).
- Dentro de muestra también es positivo (+6,51%), no solo fuera.
- Las señales **no son una apuesta direccional**: fuera de muestra salieron
  4 LONG y 8 SHORT. No es "comprar en un mercado que subía".

## 6. Veredicto, y lo que todavía NO se puede afirmar

El rediseño arregló defectos reales y medibles: 8 puntos que nunca se
otorgaron por comparar un objeto con un número, un castigo duplicado que salía
en el 96% de las barras y otro que no cambiaba ninguna decisión. La escala pasó
de promediar 11 a promediar 24,7, y con el umbral en 60 el sistema produce del
orden de 7 u 8 operaciones por par en 8 meses: ya es **medible**, que era el
encargo.

Pero esto **no demuestra una ventaja**, y conviene no leerlo como si lo hiciera:

1. **30 operaciones fuera de muestra siguen siendo pocas.** Con ese tamaño, un
   solo trade grande mueve el total varios puntos.
2. **Fuera de muestra rinde 5 veces más que dentro** (+1,604% frente a
   +0,296% por operación). Una ventaja real no prefiere sistemáticamente el
   tramo que no se usó para ajustar. La explicación más probable está en el
   punto 4: el tramo final es de otro régimen, con la distribución de score
   desplazada hacia arriba (mediana 35 frente a 23).
3. **Los arreglos se decidieron mirando el historial completo.** El umbral sí
   se calibró solo con el tramo inicial, pero los tres defectos se
   identificaron midiendo todo. Son correcciones de errores —no ajustes de
   parámetros—, y por eso se sostienen; aun así es un grado de libertad que
   conviene declarar.

## 7. Lo que haría falta ahora

No más cortes del mismo historial: **validación hacia delante**. El sistema ya
tiene con qué hacerlo:

- `sim-trading.js` abre y cierra operaciones de papel.
- El evaluador (commit `e60b83d`) ya mide contra stop y objetivo de verdad, no
  "el precio estaba arriba a las 24 h".
- Las alertas ya llevan niveles (commit `5902af8`), así que hay contra qué medir.

Poner el umbral en 60, dejarlo correr y juzgar con 100 operaciones reales de
papel. Si el +1,6% por operación sobrevive a eso, es una ventaja. Si se va a
cero, era el régimen.

Y sigue en pie la pregunta de fondo, que ninguna medición retrospectiva
responde: **quién está obligado a operar en tu contra cuando esta condición
aparece.** Mientras no haya respuesta, lo que se mide es la forma del gráfico
pasado, por limpia que sea la medición.
