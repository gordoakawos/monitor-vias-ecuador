"""ECU 911 – Consulta del estado de vías (fuente oficial).

La página pública https://www.ecu911.gob.ec/consulta-de-vias/ carga sus datos desde
el servicio JSON del propio ECU 911 (ViasWeb.php). Este módulo usa ese mismo
servicio, con los mismos filtros que la página: vías activas, excluido el estado
"habilitada" (id 593), ordenadas por provincia.
"""
import requests

NOMBRE = "ECU 911 – Estado de vías"
PAGINA = "https://www.ecu911.gob.ec/consulta-de-vias/"
SERVICIO = "https://ecu911.gob.ec/Services/WSVias/ViasWeb.php"
URLS = [PAGINA]
LIMITE = 200
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept": "application/json, text/plain, */*",
      "Referer": PAGINA, "Origin": "https://www.ecu911.gob.ec"}


def _texto(v):
    if isinstance(v, dict):
        return v.get("descripcion") or v.get("nombre") or ""
    return "" if v is None else str(v).strip()


def _fecha(obj):
    for k, v in obj.items():
        kl = k.lower()
        if ("fecha" in kl or "actualiz" in kl or "modific" in kl) and isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def _coordenadas(obj):
    """Si el servicio trae coordenadas, se usan en lugar de la ubicación aproximada."""
    lat = lon = None
    for k, v in obj.items():
        kl = k.lower()
        try:
            if kl in ("lat", "latitud", "latitude"):
                lat = float(v)
            elif kl in ("lon", "lng", "longitud", "longitude"):
                lon = float(v)
        except (TypeError, ValueError):
            pass
    if lat is not None and lon is not None and -6 < lat < 2 and -92 < lon < -75:
        return [lon, lat]
    return None


def convertir(obj):
    alternas = [_texto(va.get("Via")) for va in (obj.get("DetalleViaAlterna") or []) if isinstance(va, dict)]
    return {
        "provincia": _texto(obj.get("Provincia")).title(),
        "via": _texto(obj.get("descripcion")),
        "estado_original": _texto(obj.get("EstadoActual")),
        "observaciones": _texto(obj.get("observaciones")),
        "alterna": "; ".join(a for a in alternas if a),
        "fecha_fuente": _fecha(obj),
        "coordenadas": _coordenadas(obj),
        "fuente": NOMBRE,
        "fuente_url": PAGINA,
    }


def obtener():
    registros, inicio = [], 0
    while True:
        params = {"estado": "A", "and:<>:EstadoActual-id": "593", "order": "Provincia-descripcion",
                  "limit": LIMITE, "start": inicio}
        ultimo_error = None
        for _ in range(3):
            try:
                r = requests.get(SERVICIO, params=params, headers=UA, timeout=60)
                r.raise_for_status()
                datos = r.json().get("data") or []
                break
            except Exception as e:  # reintento simple
                ultimo_error = e
        else:
            raise RuntimeError(f"servicio de vías del ECU 911 sin respuesta: {ultimo_error}")
        registros += [convertir(o) for o in datos if isinstance(o, dict)]
        if len(datos) < LIMITE or inicio > 2000:
            break
        inicio += LIMITE
    return [x for x in registros if x["via"]], PAGINA
