import re
import unicodedata


def normalizar(s: str) -> str:
    """Minúsculas, sin tildes y con espacios simples."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip().lower()
