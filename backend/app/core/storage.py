# pyright: strict
"""S3-compatible object storage backend (MinIO dev, Cloudflare R2 prod, InMemory)."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol, cast
from uuid import uuid4

import boto3  # pyright: ignore[reportMissingTypeStubs]
from botocore.config import Config  # pyright: ignore[reportMissingTypeStubs]
from botocore.exceptions import ClientError  # pyright: ignore[reportMissingTypeStubs]

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)

DEFAULT_MAX_DOCUMENT_BYTES = 5 * 1024 * 1024
DEFAULT_PRESIGN_EXPIRES_IN = 300

_EXT_BY_CONTENT_TYPE: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "application/pdf": "pdf",
}

_SAFE_EXT_MAP: dict[str, str] = {
    "jpg": "jpg",
    "jpeg": "jpg",
    "png": "png",
    "pdf": "pdf",
}

_FILENAME_CLEAN_RE = re.compile(r'["\\\r\n\x00-\x1f]')


@dataclass(frozen=True, slots=True)
class ObjectHead:
    """Metadata returned from S3 HEAD object."""

    key: str
    size_bytes: int
    content_type: str
    etag: str | None = None
    last_modified: datetime | None = None


@dataclass(frozen=True, slots=True)
class ListedObject:
    """Object summary returned from listing a prefix."""

    key: str
    size_bytes: int
    last_modified: datetime
    etag: str | None = None


@dataclass(frozen=True, slots=True)
class PresignedPut:
    """Presigned PUT upload instruction."""

    url: str
    key: str
    headers: dict[str, str]
    expires_in: int


@dataclass(frozen=True, slots=True)
class PresignedGet:
    """Presigned GET download instruction."""

    url: str
    expires_in: int


class StorageBackend(Protocol):
    """Protocol implemented by S3StorageBackend and InMemoryStorageBackend."""

    async def presign_put(
        self,
        key: str,
        content_type: str,
        max_bytes: int = DEFAULT_MAX_DOCUMENT_BYTES,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedPut: ...

    async def presign_get(
        self,
        key: str,
        file_name: str,
        content_type: str,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedGet: ...

    async def head_object(self, key: str) -> ObjectHead | None: ...

    async def delete_object(self, key: str) -> None: ...

    async def list_objects(self, prefix: str = "") -> list[ListedObject]: ...

    async def ping(self) -> bool: ...


def build_storage_key(
    owner_id: str,
    ref_kind: str,
    ref_id: str,
    file_name: str,
    *,
    content_type: str | None = None,
) -> str:
    """Build private S3 key: owners/{owner_id}/{ref_kind}/{ref_id}/{uuid}.{ext}."""
    ext = ""
    if "." in file_name:
        raw_ext = file_name.rsplit(".", 1)[-1].strip().lower()
        ext = _SAFE_EXT_MAP.get(raw_ext, "")
    if not ext and content_type:
        ext = _EXT_BY_CONTENT_TYPE.get(content_type.strip().lower(), "")
    if not ext:
        ext = "bin"
    return f"owners/{owner_id}/{ref_kind}/{ref_id}/{uuid4().hex}.{ext}"


def _sanitize_disposition_filename(file_name: str) -> str:
    cleaned = _FILENAME_CLEAN_RE.sub("_", file_name).strip()
    if not cleaned:
        return "document"
    return cleaned[:180]


def _content_disposition(file_name: str) -> str:
    safe_name = _sanitize_disposition_filename(file_name)
    return f'inline; filename="{safe_name}"'


def _is_not_found_client_error(exc: ClientError) -> bool:
    resp = cast(dict[str, Any], getattr(exc, "response", {}))
    err = cast(dict[str, Any], resp.get("Error", {}))
    meta = cast(dict[str, Any], resp.get("ResponseMetadata", {}))
    code = str(err.get("Code", ""))
    status = meta.get("HTTPStatusCode")
    return code in {"404", "NoSuchKey", "NotFound"} or status == 404


class S3StorageBackend:
    """S3-compatible backend supporting MinIO (dev) and Cloudflare R2 / S3 (prod)."""

    def __init__(
        self,
        *,
        bucket: str,
        endpoint_url: str | None = None,
        access_key: str | None = None,
        secret_key: str | None = None,
        region: str = "auto",
    ) -> None:
        self.bucket = bucket
        self.endpoint_url = endpoint_url.strip() if endpoint_url else None
        self.region = region or "auto"

        addressing_style = "path" if self.endpoint_url else "auto"
        boto_cfg = Config(
            signature_version="s3v4",
            s3={"addressing_style": addressing_style},
        )
        client_kwargs: dict[str, Any] = {
            "service_name": "s3",
            "region_name": self.region,
            "config": boto_cfg,
        }
        if self.endpoint_url:
            client_kwargs["endpoint_url"] = self.endpoint_url
        if access_key:
            client_kwargs["aws_access_key_id"] = access_key
        if secret_key:
            client_kwargs["aws_secret_access_key"] = secret_key

        self._client: Any = boto3.client(**client_kwargs)  # pyright: ignore[reportUnknownMemberType]

    async def presign_put(
        self,
        key: str,
        content_type: str,
        max_bytes: int = DEFAULT_MAX_DOCUMENT_BYTES,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedPut:
        _ = max_bytes  # Enforced client-side + confirmed server-side via head_object
        normalized_ct = content_type.strip().lower()
        params = {
            "Bucket": self.bucket,
            "Key": key,
            "ContentType": normalized_ct,
        }
        url: str = await asyncio.to_thread(
            self._client.generate_presigned_url,
            "put_object",
            Params=params,
            ExpiresIn=expires_in,
            HttpMethod="PUT",
        )
        return PresignedPut(
            url=url,
            key=key,
            headers={"Content-Type": normalized_ct},
            expires_in=expires_in,
        )

    async def presign_get(
        self,
        key: str,
        file_name: str,
        content_type: str,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedGet:
        params = {
            "Bucket": self.bucket,
            "Key": key,
            "ResponseContentDisposition": _content_disposition(file_name),
            "ResponseContentType": content_type.strip().lower(),
        }
        url: str = await asyncio.to_thread(
            self._client.generate_presigned_url,
            "get_object",
            Params=params,
            ExpiresIn=expires_in,
            HttpMethod="GET",
        )
        return PresignedGet(url=url, expires_in=expires_in)

    async def head_object(self, key: str) -> ObjectHead | None:
        def _head() -> dict[str, Any] | None:
            try:
                raw: Any = self._client.head_object(Bucket=self.bucket, Key=key)
                return cast(dict[str, Any], dict(raw))
            except ClientError as exc:
                if _is_not_found_client_error(exc):
                    return None
                raise

        resp = await asyncio.to_thread(_head)
        if resp is None:
            return None
        raw_ct = str(resp.get("ContentType", "")).split(";", 1)[0].strip().lower()
        raw_etag = resp.get("ETag")
        etag = str(raw_etag).strip('"') if raw_etag else None
        last_mod = resp.get("LastModified")
        return ObjectHead(
            key=key,
            size_bytes=int(resp.get("ContentLength", 0)),
            content_type=raw_ct,
            etag=etag,
            last_modified=last_mod if isinstance(last_mod, datetime) else None,
        )

    async def delete_object(self, key: str) -> None:
        def _delete() -> None:
            try:
                self._client.delete_object(Bucket=self.bucket, Key=key)
            except ClientError as exc:
                if not _is_not_found_client_error(exc):
                    raise

        await asyncio.to_thread(_delete)

    async def list_objects(self, prefix: str = "") -> list[ListedObject]:
        def _list() -> list[ListedObject]:
            results: list[ListedObject] = []
            continuation: str | None = None
            while True:
                kwargs: dict[str, Any] = {"Bucket": self.bucket, "Prefix": prefix}
                if continuation:
                    kwargs["ContinuationToken"] = continuation
                resp = cast(dict[str, Any], self._client.list_objects_v2(**kwargs))
                contents = cast(list[dict[str, Any]], resp.get("Contents") or [])
                for item in contents:
                    key_val = str(item.get("Key", ""))
                    if not key_val:
                        continue
                    last_mod = item.get("LastModified")
                    if not isinstance(last_mod, datetime):
                        last_mod = now_utc()
                    raw_etag = item.get("ETag")
                    results.append(
                        ListedObject(
                            key=key_val,
                            size_bytes=int(item.get("Size", 0)),
                            last_modified=last_mod,
                            etag=str(raw_etag).strip('"') if raw_etag else None,
                        )
                    )
                if not resp.get("IsTruncated"):
                    break
                token = resp.get("NextContinuationToken")
                if not token:
                    break
                continuation = str(token)
            return results

        return await asyncio.to_thread(_list)

    async def ping(self) -> bool:
        def _ping() -> bool:
            try:
                self._client.head_bucket(Bucket=self.bucket)
                return True
            except Exception as exc:
                logger.warning("Storage ping failed", extra={"error": str(exc)})
                return False

        return await asyncio.to_thread(_ping)


@dataclass(slots=True)
class _InMemoryObject:
    data: bytes
    content_type: str
    last_modified: datetime
    etag: str = "in-memory-etag"


def _empty_objects() -> dict[str, _InMemoryObject]:
    return {}


@dataclass
class InMemoryStorageBackend:
    """In-memory fake StorageBackend for unit tests."""

    base_url: str = "https://in-memory-storage.test"
    healthy: bool = True
    objects: dict[str, _InMemoryObject] = field(default_factory=_empty_objects)

    def put_object(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str = "application/pdf",
        last_modified: datetime | None = None,
    ) -> None:
        """Directly store an object in memory (test helper)."""
        self.objects[key] = _InMemoryObject(
            data=data,
            content_type=content_type.strip().lower(),
            last_modified=last_modified or now_utc(),
        )

    async def presign_put(
        self,
        key: str,
        content_type: str,
        max_bytes: int = DEFAULT_MAX_DOCUMENT_BYTES,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedPut:
        _ = max_bytes
        normalized_ct = content_type.strip().lower()
        return PresignedPut(
            url=f"{self.base_url}/put/{key}?expires={expires_in}",
            key=key,
            headers={"Content-Type": normalized_ct},
            expires_in=expires_in,
        )

    async def presign_get(
        self,
        key: str,
        file_name: str,
        content_type: str,
        expires_in: int = DEFAULT_PRESIGN_EXPIRES_IN,
    ) -> PresignedGet:
        _ = (file_name, content_type)
        return PresignedGet(
            url=f"{self.base_url}/get/{key}?expires={expires_in}",
            expires_in=expires_in,
        )

    async def head_object(self, key: str) -> ObjectHead | None:
        obj = self.objects.get(key)
        if obj is None:
            return None
        return ObjectHead(
            key=key,
            size_bytes=len(obj.data),
            content_type=obj.content_type,
            etag=obj.etag,
            last_modified=obj.last_modified,
        )

    async def delete_object(self, key: str) -> None:
        self.objects.pop(key, None)

    async def list_objects(self, prefix: str = "") -> list[ListedObject]:
        return [
            ListedObject(
                key=key,
                size_bytes=len(obj.data),
                last_modified=obj.last_modified,
                etag=obj.etag,
            )
            for key, obj in sorted(self.objects.items())
            if key.startswith(prefix)
        ]

    async def ping(self) -> bool:
        return self.healthy


_storage_backend_override: StorageBackend | None = None
_default_s3_backend: S3StorageBackend | None = None


def set_storage_backend(backend: StorageBackend | None) -> None:
    """Override active storage backend (useful for unit tests)."""
    global _storage_backend_override
    _storage_backend_override = backend


def reset_storage_backend() -> None:
    """Clear both test override and cached default S3 backend."""
    global _storage_backend_override, _default_s3_backend
    _storage_backend_override = None
    _default_s3_backend = None


def get_storage_backend() -> StorageBackend:
    """Return active storage backend (override if set, else configured S3 backend)."""
    global _default_s3_backend
    if _storage_backend_override is not None:
        return _storage_backend_override
    if _default_s3_backend is None:
        settings = get_settings()
        _default_s3_backend = S3StorageBackend(
            bucket=settings.s3_bucket,
            endpoint_url=settings.s3_endpoint or None,
            access_key=settings.s3_access_key or None,
            secret_key=settings.s3_secret_key or None,
            region=settings.s3_region,
        )
    return _default_s3_backend


async def storage_health_check() -> bool:
    """Health check callback for core.health.register_storage_health_check."""
    return await get_storage_backend().ping()
