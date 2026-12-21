"""Actualiza docs/data/vias.json con el estado de vías de fuentes oficiales.

Uso:  python -m scraper.actualizar
Lo ejecuta GitHub Actions 4 veces al día (ver .github/workflows/actualizar.yml).
"""
import hashlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import geo
from .clasificar import NIVELES, clasificar
from .fuentes import ecu911

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "docs/data/vias.json"
ECUADOR = timezone(timedelta(hours=-5))

FUENTES = [ecu911]


def ahora():
    return datetime.now(ECUADOR).isoformat(timespec="minutes")


def main():
    previo = json.loads(SALIDA.read_text(encoding="utf-8")) if SALIDA.exists() else None
    features, estado_fuentes = [], []

    for fuente in FUENTES:
        info = {"nombre": fuente.NOMBRE, "url": fuente.URLS[0], "consultado": ahora()}
        try:
            registros, url = fuente.obtener()
            info.update(ok=True, url=url, registros=len(registros))
            print(f"{fuente.NOMBRE}: {len(registros)} registros")
        except Exception as e:
            info.update(ok=False, error=str(e)[:500], registros=0)
            print(f"{fuente.NOMBRE}: ERROR {e}")
            registros = []
        estado_fuentes.append(info)

        for r in registros:
            nivel = clasificar(r["estado_original"], r["observaciones"])
            coords = r.pop("coordenadas", None)
            if coords:
                geom, precision, lugares = {"type": "Point", "coordinates": coords}, "coordenadas de la fuente oficial", []
            else:
                geom, precision, lugares = geo.ubicar(r["via"], r["provincia"], r["observaciones"])
            ident = hashlib.sha1(f"{r['fuente']}|{r['provincia']}|{r['via']}".encode()).hexdigest()[:12]
            features.append({
                "type": "Feature",
                "id": ident,
                "geometry": geom,
                "properties": {
                    **r,
                    "nivel": nivel,
                    "nivel_etiqueta": NIVELES[nivel]["etiqueta"],
                    "precision": precision,
                    "lugares": lugares,
                },
            })

    geo.guardar_cache()
    alguna_ok = any(f["ok"] for f in estado_fuentes)

    if not alguna_ok and previo and previo.get("features"):
        # Ninguna fuente respondió: se conservan los últimos datos válidos, marcados como desactualizados.
        previo["meta"]["fuentes"] = estado_fuentes
        previo["meta"]["ultimo_intento"] = ahora()
        previo["meta"]["desactualizado"] = True
        SALIDA.write_text(json.dumps(previo, ensure_ascii=False, indent=1), encoding="utf-8")
        print("Sin respuesta de las fuentes: se conservan los datos anteriores.")
        return 1

    salida = {
        "type": "FeatureCollection",
        "meta": {
            "generado": ahora(),
            "ultimo_intento": ahora(),
            "desactualizado": not alguna_ok,
            "fuentes": estado_fuentes,
            "niveles": NIVELES,
        },
        "features": features,
    }
    SALIDA.write_text(json.dumps(salida, ensure_ascii=False, indent=1), encoding="utf-8")
    sin_ubicar = sum(1 for f in features if not f["geometry"])
    print(f"Listo: {len(features)} vías ({sin_ubicar} sin ubicar en el mapa).")
    return 0 if alguna_ok else 1


if __name__ == "__main__":
    sys.exit(main())
