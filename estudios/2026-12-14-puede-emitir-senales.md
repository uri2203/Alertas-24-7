# ¿Puede este sistema emitir señales? — medición del motor unificado

**Fecha:** 2026-12-14
**Qué se mide:** cuántas veces, sobre historial real, el motor que decide las
alertas (`engine/decision.js`, el mismo que usa el backtester desde el commit
`5902af8`) cruza el umbral que exige producción.
**Datos:** 7 pares × 3000 velas de 4h (2025-08-01 → 2026-12-14, 16 meses),
marco mayor 1d alineado por marca de tiempo. Se evaluó 1 de cada 3 barras
(902 muestras por par, 6314 en total); el score se mueve despacio, así que
el muestreo no cambia el orden de magnitud.
**Reproducir:** `node estudios/medir-score.js`

## 1. Distribución del score de estructura

| Par | Mediana | p90 | p99 | Máximo | ≥70 | ≥60 | ≥50 | ≥40 |
|-----|--------:|----:|----:|-------:|----:|----:|----:|----:|
| BTCUSDT  | 13 | 33 | 61 | 70 | 1 | 10 | 20 | 47 |
| ETHUSDT  | 15 | 35 | 58 | 75 | 1 |  6 | 26 | 63 |
| SOLUSDT  | 14 | 36 | 57 | 78 | 2 |  7 | 19 | 57 |
| BNBUSDT  | 11 | 31 | 54 | 68 | 0 |  4 | 16 | 35 |
| XRPUSDT  | 10 | 32 | 57 | 70 | 1 |  6 | 16 | 38 |
| ADAUSDT  | 10 | 32 | 58 | 68 | 0 |  7 | 27 | 43 |
| DOGEUSDT | 13 | 35 | 58 | 77 | 2 |  8 | 22 | 46 |
| **TOTAL (6314 barras)** | | | | **78** | **7** | **48** | **146** | **329** |

## 2. Lo que eso significa

**El umbral de producción es 70 y se cruza en 7 de 6314 barras: el 0,11%.**

En 16 meses y con los 7 pares juntos, el sistema habría tenido del orden de
7 oportunidades de aviso muestreadas (unas 20 contando barra a barra, pero
barras consecutivas por encima del umbral son el MISMO setup, no avisos
distintos). Eso es aproximadamente **un aviso cada tres o cuatro semanas para
toda la cartera**.

Y ese es el techo, no el resultado: sobre la decisión, el escáner en vivo
aplica después el enfriamiento, el anti-contradicción, el filtro de
correlación, el límite de cartera, el SKIP del agente y el "best-of-cycle"
(una sola señal por ciclo). Lo que llega a Telegram es menos que esto.

Dos pares (BNBUSDT y ADAUSDT) **no cruzan 70 ni una sola vez** en 16 meses.
El máximo absoluto de los 6314 casos es 78.

## 3. Por qué el score no sube

El reparto de puntos de `structureScore` llega a 100 sumando: confluencia
multi-TF (25), pullback (12), BOS (8), OB/FVG (5), RSI (8), volumen (8),
EMA (8), momento (3), volatilidad (3) y factor tiempo (20).

En la medición de BTC, `penalizacion_sin_pullback` aparece en 426 de 439
barras (97%): el pullback que el sistema exige casi nunca se materializa,
porque `pullbackSetup` pide que la dirección macro coincida con un pullback
del marco medio, y además penaliza su ausencia. Sin esos 12 puntos y con la
penalización encima, alcanzar 70 obliga a que casi todo lo demás esté
perfecto a la vez.

No es que el umbral sea "exigente": es que está puesto donde el fenómeno no
ocurre.

## 4. Qué NO dice esta medición

- **No dice que no haya ventaja.** Dice que, con esta configuración, casi no
  hay ocasiones de comprobarlo.
- **No dice cuál debe ser el umbral.** Bajarlo es una decisión de producto:
  más avisos, cada uno con menos confluencia detrás.
- El muestreo de 1 de cada 3 barras no sirve para contar avisos exactos, solo
  su orden de magnitud.

## 5. Medición de operaciones, con costos y fuera de muestra

Como con el umbral 70 hay 7 casos en 16 meses (nada que medir), se simuló a
50 y a 40, donde sí hay muestra. Misma maquinaria que el backtester: stop
comprobado antes que objetivo, comisión 0,2% ida y vuelta ya descontada,
corte dentro/fuera de muestra al 70% del recorrido.
7 pares × 1200 velas de 4h. Reproducir: `UMBRAL=50 node estudios/medir-operaciones.js`

### Umbral 50 — 44 operaciones

| | Ops | Aciertos | Neto | Por operación |
|---|---:|---:|---:|---:|
| Dentro de muestra | 20 | 45,0% | **−10,91%** | −0,545% |
| FUERA de muestra | 24 | 54,2% | **+32,85%** | +1,369% |

Pero ese +32,85% no está repartido:

| Par | Ops | Neto |
|-----|----:|-----:|
| ADAUSDT  | 5 | +23,26% |
| DOGEUSDT | 4 | +13,66% |
| BTCUSDT  | 2 |  +5,57% |
| SOLUSDT  | 3 |  −0,17% |
| XRPUSDT  | 4 |  −0,32% |
| BNBUSDT  | 1 |  −2,53% |
| ETHUSDT  | 5 |  −6,63% |

**Quitando ADA y DOGE, las 15 operaciones restantes dan −4,08%.** Nueve
operaciones de dos pares cargan con todo el resultado.

### Umbral 40 — 92 operaciones (más muestra)

| | Ops | Aciertos | Neto | Por operación |
|---|---:|---:|---:|---:|
| Dentro de muestra | 57 | 43,9% | **−8,12%** | −0,142% |
| FUERA de muestra | 35 | 51,4% | **+5,37%** | +0,153% |

Quitando los dos mejores pares: 21 operaciones, **−20,86%**.

## 6. Veredicto

**No hay ventaja demostrable.** Tres motivos, y los tres apuntan al mismo
sitio:

1. **Dentro de muestra es NEGATIVO en los dos umbrales** (−10,91% y −8,12%).
   No es que no generalice: es que no se le puede sacar rendimiento ni en el
   tramo con el que uno se quedaría a propósito.
2. **El resultado fuera de muestra depende de 2 pares de 7.** Sin ADA y DOGE
   se da la vuelta y queda en negativo en ambos umbrales.
3. **Al crecer la muestra, el efecto se encoge**: +32,85% con 24 operaciones
   pasa a +5,37% con 35. Eso es la firma del ruido, no la de una ventaja.
   Una ventaja real se sostiene o mejora al añadir datos.

Con 24 y 35 operaciones no se puede afirmar nada en ninguna dirección, y esa
es justamente la conclusión: **el sistema no genera suficientes ocasiones
como para que se pueda saber si sirve.** El problema no es el umbral, es que
la condición que exige (pullback alineado entre marcos) casi no ocurre.

## 7. Qué haría falta para salir de la duda

- Que el motor produzca ocasiones en cantidad suficiente (cientos, no
  decenas) con reglas fijadas ANTES de mirar el resultado.
- Medir sobre varios años y varios regímenes, no sobre 7 meses.
- Nombrar al participante obligado a operar en contra: por qué alguien tiene
  que vender cuando este sistema compra. Sin eso, lo que se mide es la forma
  del gráfico pasado.
