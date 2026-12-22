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

---

# PRE-REGISTRO — 2026-12-15

Esto se escribe **antes** de ver un solo resultado, y es lo que impide
reinterpretar la prueba después. Si algo de esto cambia durante la validación,
**el contador vuelve a cero**.

## Lo que se valida

Código: commit `b9b4d4e` de la rama `fix/fiabilidad-24-7`.

| Parámetro | Valor congelado |
|---|---|
| Pares | BTC, ETH, SOL, BNB, XRP, ADA, DOGE (USDT) |
| Marcos | 1h, 4h, 1d |
| Umbral | 60 |
| Horizonte | 48 h |
| Stop móvil | activo (1%, 1,5×ATR, una vez por vela del marco) |
| Costos | 0,1% por lado (0,2% ida y vuelta) |
| Enfriamiento | 4 h por par y dirección |

## La hipótesis, dicha sin adornos

**Hipótesis nula: el sistema no tiene ventaja.** Es lo que dice toda la
medición hecha hasta hoy: dentro de muestra +0,11%, y fuera de muestra el 74%
del resultado viene de un solo par en tres operaciones.

La validación no existe para confirmar que funciona. Existe para darle a la
hipótesis nula la oportunidad de ser rechazada con datos que nadie ha visto
todavía.

## Cuánto va a tardar (esto importa)

Medido sobre el histórico con `estudios/medir-ritmo-senales.js`: **28 operaciones**
en los 7 pares, entre el 2026-07-16 y el 2026-12-08, o sea **145 días** de la
primera a la última. Eso da **0,193 operaciones al día: una cada 5,2 días**.

| Operaciones | Tiempo estimado |
|---:|---|
| 10 | ~1,7 meses |
| 20 | **~3,4 meses** |
| 30 | ~5,1 meses |

**Corrección de la estimación anterior.** Antes aquí ponía «29 operaciones en 200
días → una cada 7 días → 20 en ~5 meses». Esa cifra dividía por la ventana
ENTERA de datos (1200 velas de 4h = 200 días), incluida la fase de calentamiento
en la que ninguna operación puede abrirse todavía: el backtester necesita unas
250 velas antes de decidir nada. Dividir por días en los que el sistema no podía
operar alarga el plazo artificialmente. Con la ventana en la que de verdad pueden
aparecer operaciones salen ~3,4 meses, no 5. Sigue siendo largo, pero es un mes y
medio menos de lo que te dije.

A esto hay que sumarle hasta 48 h por operación hasta que cierra, así que la
última de las 20 se resuelve un par de días después de aparecer.

No hay atajo. Bajar el umbral para tener más señales **invalida la prueba**,
porque entonces se valida otro sistema.

## El criterio, decidido ahora

**Mínimo para emitir cualquier veredicto: 20 operaciones cerradas.** Por debajo
de eso no se dice nada, ni bueno ni malo.

Con 20 operaciones cerradas, se considera que hay indicio de ventaja **solo si
se cumplen las tres**:

1. Neto acumulado **positivo** después de costos.
2. Quitando el par que más aporta, **sigue positivo** (la prueba de
   concentración, que es la que ha tumbado todos los números hasta ahora).
3. Al menos **4 pares distintos** han aportado alguna operación ganadora.

Si no se cumplen las tres: **no hay ventaja demostrada**, y el sistema no pasa a
dinero real. No es un resultado a medias ni algo que se arregle "afinando".

## Interruptor de parada

Si el neto acumulado cae por debajo de **−10%** antes de las 20 operaciones, se
para y se revisa. Perder no es el problema; perder mientras se insiste en que
va a remontar, sí.

## Lo que NO se puede tocar durante la validación

- El umbral, los pares, los marcos, el horizonte ni los objetivos.
- La regla del stop móvil.
- Nada de "quitar la operación rara de ADA porque fue un caso aislado".

Arreglar un fallo real sí se puede, y debe anotarse aquí con la fecha. Pero
cualquier cambio que afecte a **qué señales salen** reinicia el contador.


---

> **AVISO, Y SU RESOLUCIÓN, EL MISMO DÍA.** Este pre-registro estimaba *una
> señal cada 7 días* a partir del histórico medido con **marco de entrada de
> 4h**, mientras producción entraba en **diario**. Ya está resuelto:
> `MARCO_ENTRADA = 4h`, pedido explícitamente en el escáner y en
> `decidirSenal`, así que producción y backtest entran en el mismo marco y la
> estimación vuelve a valer. Queda un residuo medido: producción pasa tres
> marcos y el backtest dos, lo que cambia la decisión en el **1,0%** de los
> puntos, siempre hacia que producción emita **menos**. Así que el calendario
> de arriba es, si acaso, **algo optimista**. Ver `2026-12-15-marco-de-entrada.md`.
