"""Ubica en el mapa el tramo afectado a partir del texto oficial de la vía.

1. Busca en el texto nombres de ciudades del catálogo docs/data/lugares.json
   (por ejemplo "Vía Alóag – Santo Domingo" -> Alóag y Santo Domingo).
2. Con dos lugares, traza el tramo por carretera entre ambos (OSRM, gratuito).
3. Con un solo lugar, ubica un punto.
4. Sin coincidencias, consulta Nominatim (OpenStreetMap) con la provincia.
Todo se guarda en caché para no repetir consultas.
"""
import json
import math
import re
import time
from pathlib import Path

import requests

from .texto import normalizar

RAIZ = Path(__file__).resolve().parent.parent
LUGARES = json.loads((RAIZ / "docs/data/lugares.json").read_text(encoding="utf-8"))
CACHE_PATH = RAIZ / "data_cache/geocache.json"
UA = {"User-Agent": "monitor-vias-ecuador/1.0 (herramienta de logistica)"}
OSRM = "https://router.project-osrm.org/route/v1/driving/{};{}?overview=simplified&geometries=geojson"
NOMINATIM = "https://nominatim.openstreetmap.org/search"

_cache = json.loads(CACHE_PATH.read_text(encoding="utf-8")) if CACHE_PATH.exists() else {}
_ultimo_nominatim = 0.0


def guardar_cache():
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    CACHE_PATH.write_text(json.dumps(_cache, ensure_ascii=False, indent=0), encoding="utf-8")


def _patrones():
    pats = []
    for lug in LUGARES:
        nombres = [lug["nombre"].split(" (")[0]] + lug["alias"]
        for n in nombres:
            pats.append((n, lug))
    pats.sort(key=lambda x: -len(x[0]))  # primero los nombres más largos
    return pats


_PATRONES = _patrones()


def buscar_lugares(texto: str, provincia: str = ""):
    """Lugares del catálogo mencionados en el texto, en orden de aparición."""
    encontrados = []
    ocupado = [False] * (len(texto) + 1)
    # normalizar() puede cambiar longitudes con espacios múltiples; trabajamos sobre
    # una versión sin tildes del texto original con la misma longitud.
    base = "".join(normalizar(c) or " " for c in texto)
    for nombre, lug in _PATRONES:
        n = normalizar(nombre)
        fuente = texto if lug["ambiguo"] else base
        objetivo = nombre if lug["ambiguo"] else n
        for m in re.finditer(r"(?<![\w])" + re.escape(objetivo) + r"(?![\w])", fuente):
            if any(ocupado[m.start():m.end()]):
                continue
            for i in range(m.start(), m.end()):
                ocupado[i] = True
            encontrados.append((m.start(), lug))
    encontrados.sort(key=lambda x: x[0])
    unicos, vistos = [], set()
    for _, lug in encontrados:
        if lug["nombre"] not in vistos:
            vistos.add(lug["nombre"])
            unicos.append(lug)
    # Si hay muchos, priorizar los de la provincia indicada sin perder el orden.
    if provincia and len(unicos) > 2:
        p = normalizar(provincia)
        en_prov = [u for u in unicos if normalizar(u["provincia"]) == p]
        if len(en_prov) >= 2:
            unicos = en_prov
    return unicos


def distancia_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def tramo(a, b):
    """Geometría por carretera entre dos lugares (lista de [lon, lat])."""
    clave = f"tramo|{a['nombre']}|{b['nombre']}"
    if clave in _cache:
        return _cache[clave]
    url = OSRM.format(f"{a['lon']},{a['lat']}", f"{b['lon']},{b['lat']}")
    try:
        r = requests.get(url, headers=UA, timeout=30)
        r.raise_for_status()
        coords = r.json()["routes"][0]["geometry"]["coordinates"]
        coords = [[round(x, 5), round(y, 5)] for x, y in coords]
    except Exception as e:  # sin conexión: línea recta como respaldo, marcada
        print(f"  ! OSRM falló para {a['nombre']}-{b['nombre']}: {e}")
        return None
    _cache[clave] = coords
    time.sleep(1)
    return coords


def nominatim(consulta: str):
    global _ultimo_nominatim
    clave = f"nom|{consulta}"
    if clave in _cache:
        return _cache[clave]
    espera = 1.1 - (time.time() - _ultimo_nominatim)
    if espera > 0:
        time.sleep(espera)
    _ultimo_nominatim = time.time()
    try:
        r = requests.get(NOMINATIM, params={"q": consulta, "countrycodes": "ec", "format": "json", "limit": 1},
                         headers=UA, timeout=30)
        r.raise_for_status()
        res = r.json()
        val = [float(res[0]["lon"]), float(res[0]["lat"])] if res else None
    except Exception as e:
        print(f"  ! Nominatim falló para '{consulta}': {e}")
        return None
    _cache[clave] = val
    return val


def ubicar(via: str, provincia: str = "", observaciones: str = ""):
    """Devuelve (geometria_geojson, precision, lugares_usados)."""
    lugares = buscar_lugares(via, provincia)
    if len(lugares) < 2 and observaciones:
        extra = [l for l in buscar_lugares(observaciones, provincia) if l not in lugares]
        lugares += extra
    if len(lugares) >= 2:
        a, b = lugares[0], lugares[1]
        if distancia_km((a["lat"], a["lon"]), (b["lat"], b["lon"])) < 400:
            coords = tramo(a, b)
            if coords:
                return ({"type": "LineString", "coordinates": coords},
                        "tramo aproximado entre localidades", [a["nombre"], b["nombre"]])
    if lugares:
        a = lugares[0]
        return ({"type": "Point", "coordinates": [a["lon"], a["lat"]]},
                "punto aproximado (localidad)", [a["nombre"]])
    consulta = re.sub(r"(?i)\b(v[ií]a|tramo|sector|km\.?\s*\d+[\d.,]*|carretera|troncal|e\d+)\b", " ", via)
    consulta = re.sub(r"[-–—/]", " ", consulta).strip()
    if consulta:
        pt = nominatim(f"{consulta}, {provincia}, Ecuador" if provincia else f"{consulta}, Ecuador")
        if pt:
            return {"type": "Point", "coordinates": pt}, "punto aproximado (búsqueda OSM)", []
    return None, "sin ubicar", []
