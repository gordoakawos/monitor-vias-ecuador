# Monitor de vías – Ecuador

Panel web que muestra, sobre el mapa de carreteras de OpenStreetMap, las vías **cerradas, suspendidas, colapsadas, restringidas o con riesgo** en Ecuador. Los datos salen de fuentes oficiales. El panel también propone rutas alternas para transporte pesado.

- **Costo:** 0 USD. Usa GitHub Actions, GitHub Pages, OpenStreetMap y OSRM.
- **Actualización automática:** 06:00, 11:00, 15:00 y 19:00, hora de Ecuador.
- **Trazabilidad:** cada reporte muestra el texto oficial, el nombre de la fuente y el enlace a ella.

## Colores

| Color | Significado |
|---|---|
| 🔴 Rojo | Cerrada / suspendida / colapsada / intransitable |
| 🟠 Naranja | Restringida: paso parcial, un carril o con horario |
| 🟡 Amarillo (línea discontinua) | Habilitada con riesgo: deslave, derrumbe, lluvia, neblina… |
| 🟢 Verde | Habilitada (oculta por defecto) |

## Cómo funciona

```
Fuentes oficiales ──► scraper/ (Python, GitHub Actions 4×día) ──► docs/data/vias.json ──► docs/ (panel web, GitHub Pages)
```

1. `scraper/fuentes/` contiene un módulo por fuente oficial. Hoy está **ECU 911 – Consulta de vías**. Se lee el mismo servicio JSON oficial que usa la página https://www.ecu911.gob.ec/consulta-de-vias/: provincia, vía, estado, observaciones y vía alterna.
2. `scraper/clasificar.py` traduce el estado oficial a un nivel de riesgo.
3. `scraper/geo.py` ubica el tramo afectado. Busca en el texto de la vía las localidades del catálogo `docs/data/lugares.json` y traza el tramo por carretera entre ellas. **La ubicación es aproximada.**
4. **Consulta en vivo:** al abrir el panel, el navegador del despachador consulta directamente al ECU 911. Si responde, se muestran los datos de ese momento. Si no, se usan los de la última actualización automática.
5. Si ninguna fuente responde, se conservan los últimos datos y el panel avisa que están desactualizados.

## Rutas alternas

Pestaña **Rutas alternas**:

- Elija una ruta frecuente (`docs/data/rutas.json`) u otro origen y destino.
- Elija qué priorizar: menor tiempo, menor distancia, menor riesgo o un balance configurable.
- El sistema descarta las rutas que pasan por vías cerradas. Si todas las rutas están afectadas, busca desvíos por otras ciudades.

> Las rutas usan el perfil general de OSRM, que no es específico para camiones. Antes de despachar una cama baja o un contenedor de 40', verifique gálibos, puentes y pendientes.

## Puesta en marcha (una sola vez)

1. Suba este proyecto a un repositorio de GitHub.
2. Active **Settings → Pages → Deploy from a branch → `main` / `docs`**.
3. Vaya a **Actions → Actualizar estado de vías → Run workflow** para hacer la primera carga.
4. El panel queda en `https://<usuario>.github.io/<repositorio>/`. Agregue `?demo` a la dirección para ver datos de ejemplo.

## Editar rutas frecuentes

Edite `docs/data/rutas.json`. Los nombres de origen y destino deben existir en `docs/data/lugares.json`.

## Probar en local

```bash
pip install -r requirements.txt
python -m scraper.actualizar
python -m http.server -d docs 8000
```
