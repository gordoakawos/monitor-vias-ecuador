"""Traduce el texto oficial del estado de una vía a un nivel de riesgo único."""
import re

from .texto import normalizar

# Orden de gravedad (mayor a menor). Cada nivel tiene su color en el mapa.
NIVELES = {
    "cerrada": {"etiqueta": "Cerrada / suspendida / colapsada", "peso": 100},
    "restringida": {"etiqueta": "Restringida / paso parcial", "peso": 30},
    "riesgo": {"etiqueta": "Habilitada con riesgo (deslave, lluvia…)", "peso": 10},
    "habilitada": {"etiqueta": "Habilitada", "peso": 0},
    "desconocido": {"etiqueta": "Sin clasificar", "peso": 5},
}

_CERRADA = r"cerrad|cierre total|colaps|suspendid|suspension|no habilitad|inhabilitad|intransitable|bloquead|interrumpid|sin paso|destruid"
_RESTRINGIDA = r"parcial|restring|un carril|un solo carril|media calzada|alternad|horario|intermiten|controlad|regulad|desvio|paso limitado|solo vehiculos livianos|pesados no"
_RIESGO = r"precaucion|riesgo|alerta|deslave|derrumbe|deslizamiento|hundimiento|socavon|neblina|lluvia|inundacion|material petreo|caida de material|fisura|agrietamiento|maquinaria"
_HABILITADA = r"habilitad|normal|expedit|libre circulacion|abierta"


def clasificar(estado: str, observaciones: str = "") -> str:
    e = normalizar(estado)
    o = normalizar(observaciones)

    def nivel(t):
        if not t:
            return None
        # "parcialmente cerrada" o "cierre parcial" => restringida, no cerrada
        if re.search(_CERRADA, t) and not re.search(r"parcial", t):
            return "cerrada"
        if re.search(_RESTRINGIDA, t):
            return "restringida"
        if re.search(_RIESGO, t):
            return "riesgo"
        if re.search(_HABILITADA, t):
            return "habilitada"
        return None

    n = nivel(e) or nivel(o) or "desconocido"
    # Una vía "habilitada" con advertencias en las observaciones se marca como riesgo.
    if n == "habilitada" and o and re.search(_RIESGO, o):
        n = "riesgo"
    return n
