"""Genera docs/data/ejemplo.json: reportes FICTICIOS solo para probar el panel (?demo)."""
import json
from pathlib import Path

from . import geo
from .clasificar import NIVELES, clasificar

EJEMPLOS = [
    ("Cotopaxi", "Vía Latacunga – La Maná", "Cerrada", "Deslizamiento de tierra en el sector Zumbahua"),
    ("Chimborazo", "E35 Riobamba – Alausí", "Parcialmente habilitada", "Paso por un carril con horario de 06h00 a 18h00"),
    ("Morona Santiago", "Troncal Amazónica Macas – Méndez", "Habilitada", "Precaución por caída de material pétreo"),
    ("Azuay", "Vía Cuenca – Molleturo", "Suspendida", "Colapso de la mesa vial"),
    ("Napo", "Vía Baeza – Lumbaqui", "Habilitada con precaución", "Lluvias intensas"),
    ("Guayas", "Vía Guayaquil – Naranjal", "Habilitada", ""),
]


def main():
    feats = []
    for i, (prov, via, est, obs) in enumerate(EJEMPLOS):
        nivel = clasificar(est, obs)
        g, prec, lug = geo.ubicar(via, prov, obs)
        feats.append({"type": "Feature", "id": f"demo{i}", "geometry": g, "properties": {
            "provincia": prov, "via": via + " (EJEMPLO)", "estado_original": est, "observaciones": obs,
            "alterna": "", "fecha_fuente": "", "fuente": "Datos de ejemplo – no reales", "fuente_url": "#",
            "nivel": nivel, "nivel_etiqueta": NIVELES[nivel]["etiqueta"], "precision": prec, "lugares": lug}})
    geo.guardar_cache()
    out = {"type": "FeatureCollection", "meta": {"generado": None, "demo": True, "fuentes": []}, "features": feats}
    Path("docs/data/ejemplo.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    for f in feats:
        print(f["properties"]["nivel"], "|", f["geometry"]["type"] if f["geometry"] else None, "|", f["properties"]["via"])


if __name__ == "__main__":
    main()
