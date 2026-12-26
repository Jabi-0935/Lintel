"""Export deterministic OpenAPI schema to backend/openapi.json."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402


def _sort_recursive(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: _sort_recursive(obj[k]) for k in sorted(obj.keys())}
    if isinstance(obj, list):
        return [_sort_recursive(item) for item in obj]
    return obj


def export_openapi(output_path: Path | None = None) -> Path:
    target = output_path or (BACKEND_DIR / "openapi.json")
    schema = app.openapi()
    sorted_schema = _sort_recursive(schema)
    target.write_text(
        json.dumps(sorted_schema, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return target


if __name__ == "__main__":
    path = export_openapi()
    print(f"Exported deterministic OpenAPI schema to {path}")
