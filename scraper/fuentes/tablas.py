"""Lector genérico de tablas HTML de estado de vías (fuentes institucionales)."""
from bs4 import BeautifulSoup

from ..texto import normalizar

COLUMNAS = {
    "provincia": ["provincia"],
    "via": ["via", "carretera", "tramo", "nombre de la via", "ruta"],
    "estado": ["estado", "situacion", "condicion"],
    "observaciones": ["observ", "detalle", "descrip", "novedad", "causa", "motivo"],
    "alterna": ["altern"],
    "fecha": ["fecha", "actualiz", "hora"],
}


def _mapear(encabezados):
    mapa = {}
    for i, h in enumerate(encabezados):
        h = normalizar(h)
        for campo, claves in COLUMNAS.items():
            if campo in mapa:
                continue
            if any(k in h for k in claves):
                # "via alterna" debe ir a alterna, no a via
                if campo == "via" and "altern" in h:
                    continue
                mapa[campo] = i
                break
    return mapa


def leer_tablas(html: str):
    sopa = BeautifulSoup(html, "html.parser")
    registros = []
    for tabla in sopa.find_all("table"):
        filas = tabla.find_all("tr")
        if not filas:
            continue
        enc = [c.get_text(" ", strip=True) for c in filas[0].find_all(["th", "td"])]
        mapa = _mapear(enc)
        if "via" not in mapa or ("estado" not in mapa and "observaciones" not in mapa):
            continue
        provincia_actual = ""
        for fila in filas[1:]:
            celdas = [c.get_text(" ", strip=True) for c in fila.find_all(["td", "th"])]
            if not any(celdas):
                continue
            # Filas de agrupación ("PICHINCHA") con una sola celda
            if len(celdas) == 1:
                provincia_actual = celdas[0]
                continue

            def g(campo):
                i = mapa.get(campo)
                return celdas[i] if i is not None and i < len(celdas) else ""

            via = g("via")
            if not via:
                continue
            registros.append({
                "provincia": g("provincia") or provincia_actual,
                "via": via,
                "estado_original": g("estado"),
                "observaciones": g("observaciones"),
                "alterna": g("alterna"),
                "fecha_fuente": g("fecha"),
            })
    return registros
