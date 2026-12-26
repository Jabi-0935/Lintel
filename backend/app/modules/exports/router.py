# pyright: strict
"""Owner data export FastAPI router (GET /me/export)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.core.errors import ErrorEnvelope
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.exports.service import build_owner_export_zip

router = APIRouter(tags=["exports"])


@router.get(
    "/me/export",
    response_class=Response,
    summary="Export all owner-scoped data as a JSON and CSV ZIP archive",
    operation_id="users_export_me",
    responses={
        200: {
            "description": "ZIP archive containing JSON and CSV owner data exports",
            "content": {
                "application/zip": {
                    "schema": {"type": "string", "format": "binary"},
                }
            },
        },
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
    },
)
async def export_me(
    current_user: CurrentUser = Depends(get_current_user),
) -> Response:
    zip_bytes, filename = await build_owner_export_zip(
        owner_id=current_user.id,
        actor_id=current_user.id,
    )
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
