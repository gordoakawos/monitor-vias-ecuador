"""ECU 911 – Consulta del estado de vías (fuente oficial)."""
import requests

from .tablas import leer_tablas

NOMBRE = "ECU 911 – Estado de vías"
URLS = [
    "https://www.ecu911.gob.ec/consulta-de-vias/",
]
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept-Language": "es-EC,es;q=0.9"}


def obtener():
    errores = []
    for url in URLS:
        try:
            r = requests.get(url, headers=UA, timeout=60)
            r.raise_for_status()
            r.encoding = r.apparent_encoding or "utf-8"
            regs = leer_tablas(r.text)
            if regs:
                for x in regs:
                    x["fuente"] = NOMBRE
                    x["fuente_url"] = url
                return regs, url
            errores.append(f"{url}: la página no tiene una tabla de vías reconocible")
        except Exception as e:
            errores.append(f"{url}: {e}")
    raise RuntimeError("; ".join(errores))
