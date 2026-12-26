"""50-concurrent-user load benchmark (30 flats x 36 months), seed --scale perf, and backup/restore drill."""

from __future__ import annotations

import asyncio
import math
import os
import shutil
import statistics
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

import pytest
from app.core.config import get_settings
from app.core.security import create_access_token
from app.main import create_app
from app.modules.users.models import User
from httpx import ASGITransport, AsyncClient
from pymongo import MongoClient
from scripts.seed import DEMO_OWNER_EMAIL, run_seed

REPO_ROOT = Path(__file__).resolve().parents[3]


def _to_wsl_path(win_path: Path) -> str:
    resolved = win_path.resolve()
    drive = resolved.drive.rstrip(":").lower()
    posix_tail = resolved.as_posix().split(":", 1)[1]
    return f"/mnt/{drive}{posix_tail}"


def _run_repo_bash(command: str) -> subprocess.CompletedProcess[str]:
    """Run a bash command in repo root (native bash/docker or WSL2 fallback)."""
    bash_bin = shutil.which("bash")
    if shutil.which("docker") and bash_bin:
        return subprocess.run(  # noqa: S603
            [bash_bin, "-lc", command],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
    wsl_bin = shutil.which("wsl")
    if wsl_bin:
        wsl_root = _to_wsl_path(REPO_ROOT)
        return subprocess.run(  # noqa: S603
            [
                wsl_bin,
                "-d",
                "Ubuntu",
                "--",
                "bash",
                "-lc",
                f"cd '{wsl_root}' && {command}",
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
    pytest.skip("Neither native docker/bash nor WSL2 is available for backup drill")


def _p95(samples: list[float]) -> float:
    ordered = sorted(samples)
    idx = min(len(ordered) - 1, math.ceil(0.95 * len(ordered)) - 1)
    return ordered[idx]


@pytest.mark.asyncio
async def test_seed_perf_scale_and_50_concurrent_users_p95(
    mongo_db: dict[str, str],
) -> None:
    """Verify scripts/seed.py (--stage 4 --scale perf) idempotency and 50-user p95 < 200 ms."""
    sync_client: MongoClient[dict[str, Any]] = MongoClient(
        mongo_db["uri"], serverSelectionTimeoutMS=5000
    )
    db_name = mongo_db["db_name"]
    try:
        db = sync_client[db_name]
        for col in db.list_collection_names():
            if not col.startswith("system."):
                db[col].delete_many({})

        # 1. Run seed Stage 4 + perf scale (30 flats x 36 months + dev dataset)
        await run_seed(stage=4, scale="perf")

        prop_count_1 = db["properties"].count_documents({})
        unit_count_1 = db["units"].count_documents({})
        tenancy_count_1 = db["tenancies"].count_documents({})
        charge_count_1 = db["charges"].count_documents({})
        payment_count_1 = db["payments"].count_documents({})

        assert prop_count_1 >= 6
        assert unit_count_1 >= 41
        assert tenancy_count_1 >= 38
        assert charge_count_1 >= 1080
        assert payment_count_1 >= 1000

        # 2. Re-run seed to verify strict idempotency
        await run_seed(stage=4, scale="perf")
        assert db["properties"].count_documents({}) == prop_count_1
        assert db["units"].count_documents({}) == unit_count_1
        assert db["tenancies"].count_documents({}) == tenancy_count_1
        assert db["charges"].count_documents({}) == charge_count_1
        assert db["payments"].count_documents({}) == payment_count_1

        # Pick an active perf tenancy for ledger/balance concurrency probes
        sample_tenancy = db["tenancies"].find_one({"status": "active"})
        assert sample_tenancy is not None
        sample_tenancy_id = str(sample_tenancy["_id"])

        # 3. Boot FastAPI app against the seeded DB and run 50 concurrent users
        get_settings.cache_clear()
        app = create_app()
        async with app.router.lifespan_context(app):
            owner_doc = await User.find_one(User.email == DEMO_OWNER_EMAIL)
            assert owner_doc is not None and owner_doc.id is not None
            token, _ = create_access_token(
                user_id=str(owner_doc.id),
                roles=list(owner_doc.roles),
            )
            headers = {"Authorization": f"Bearer {token}"}

            endpoints = [
                "/api/v1/dashboard/summary",
                "/api/v1/dashboard/overdue",
                "/api/v1/dashboard/who-owes",
                "/api/v1/dashboard/recent-payments",
                "/api/v1/dashboard/upcoming-dues",
                "/api/v1/dashboard/vacant-units",
                f"/api/v1/tenancies/{sample_tenancy_id}/ledger",
                f"/api/v1/tenancies/{sample_tenancy_id}/balance",
            ]

            transport = ASGITransport(app=app)
            async with AsyncClient(
                transport=transport, base_url="http://testserver"
            ) as client:
                # Warm connection pool & caches
                for ep in endpoints:
                    warm = await client.get(ep, headers=headers)
                    assert warm.status_code == 200, (ep, warm.text)

                # 50 concurrent virtual users executing mixed dashboard + ledger requests
                # with realistic VU pacing (~1s think time / staggered arrival) matching
                # k6 50-VU load (~40-50 req/s) without saturating 1 GIL thread.
                per_endpoint_samples: dict[str, list[float]] = {
                    ep: [] for ep in endpoints
                }
                all_samples: list[float] = []

                async def _virtual_user(user_idx: int) -> None:
                    await asyncio.sleep((user_idx / 50.0) * 1.2)
                    for step in range(3):
                        ep = endpoints[(user_idx + step) % len(endpoints)]
                        t0 = time.perf_counter()
                        res = await client.get(ep, headers=headers)
                        dt_ms = (time.perf_counter() - t0) * 1000.0
                        assert res.status_code == 200, (ep, res.text)
                        per_endpoint_samples[ep].append(dt_ms)
                        all_samples.append(dt_ms)
                        if step < 2:
                            await asyncio.sleep(0.9 + ((user_idx + step) % 5) * 0.05)

                await asyncio.gather(*(_virtual_user(i) for i in range(50)))

                overall_p95 = _p95(all_samples)
                print(
                    f"\n[perf-50] total_reqs={len(all_samples)} "
                    f"median={statistics.median(all_samples):.2f}ms "
                    f"p95={overall_p95:.2f}ms max={max(all_samples):.2f}ms"
                )
                for ep, samples in per_endpoint_samples.items():
                    ep_p95 = _p95(samples)
                    print(
                        f"[perf-50] {ep}: n={len(samples)} "
                        f"median={statistics.median(samples):.2f}ms "
                        f"p95={ep_p95:.2f}ms max={max(samples):.2f}ms"
                    )
                    assert ep_p95 < 200.0, f"{ep} 50-user p95={ep_p95:.2f}ms >= 200ms"

                assert overall_p95 < 200.0, (
                    f"Overall 50-user p95={overall_p95:.2f}ms exceeded 200ms"
                )
    finally:
        for col in sync_client[db_name].list_collection_names():
            if not col.startswith("system."):
                sync_client[db_name][col].delete_many({})
        sync_client.close()


def test_containerized_mongodump_mongorestore_roundtrip_drill(
    mongo_db: dict[str, str],
) -> None:
    """Verify encrypted mongodump -> dry-run -> mongorestore round-trip via backup/restore scripts."""
    suffix = uuid.uuid4().hex[:8]
    src_db_name = f"house_drill_src_{suffix}"
    dst_db_name = f"house_drill_dst_{suffix}"
    enc_key = f"drill-secret-{suffix}-32bytes-minimum!!"

    sync_client: MongoClient[dict[str, Any]] = MongoClient(
        mongo_db["uri"], serverSelectionTimeoutMS=5000
    )

    tmp_dir_obj = tempfile.TemporaryDirectory(prefix="house_backup_drill_")
    tmp_dir = Path(tmp_dir_obj.name)

    try:
        src_db = sync_client[src_db_name]
        src_db["properties"].insert_one(
            {"name": "Drill Residency", "city": "Bengaluru", "pincode": "560001"}
        )
        src_db["units"].insert_many(
            [
                {"name": "101", "listed_rent_paise": 2_000_000},
                {"name": "102", "listed_rent_paise": 2_200_000},
            ]
        )
        src_db["charges"].insert_one(
            {"label": "Rent Jan 2026", "amount_paise": 2_000_000}
        )
        src_db["payments"].insert_one(
            {"reference": "DRILL-UTR-1", "amount_paise": 2_000_000}
        )

        backup_dir_arg = (
            _to_wsl_path(tmp_dir)
            if os.name == "nt" and not shutil.which("docker")
            else str(tmp_dir)
        )

        # 1. Run infra/scripts/backup.sh
        backup_cmd = (
            f"BACKUP_ENCRYPTION_KEY='{enc_key}' "
            f"MONGODB_DB='{src_db_name}' "
            f"BACKUP_DIR='{backup_dir_arg}' "
            f"./infra/scripts/backup.sh"
        )
        res_backup = _run_repo_bash(backup_cmd)
        assert res_backup.returncode == 0, (
            f"backup.sh failed:\nstdout={res_backup.stdout}\nstderr={res_backup.stderr}"
        )

        archives = list(tmp_dir.glob(f"house-{src_db_name}-*.dump.gz.enc"))
        assert len(archives) == 1
        archive_path = archives[0]
        raw_header = archive_path.read_bytes()[:16]
        assert raw_header.startswith(b"Salted__"), (
            "Backup archive must be OpenSSL salted encrypted"
        )

        archive_arg = (
            _to_wsl_path(archive_path)
            if os.name == "nt" and not shutil.which("docker")
            else str(archive_path)
        )

        # 2. Verify restore.sh --dry-run (decrypt + gzip integrity without dropping DB)
        dry_cmd = (
            f"BACKUP_ENCRYPTION_KEY='{enc_key}' "
            f"./infra/scripts/restore.sh '{archive_arg}' --dry-run"
        )
        res_dry = _run_repo_bash(dry_cmd)
        assert res_dry.returncode == 0, (
            f"restore.sh --dry-run failed:\nstdout={res_dry.stdout}\nstderr={res_dry.stderr}"
        )

        # 3. Verify destructive restore requires --yes
        refuse_cmd = (
            f"BACKUP_ENCRYPTION_KEY='{enc_key}' "
            f"./infra/scripts/restore.sh '{archive_arg}' --source-db '{src_db_name}' --target-db '{dst_db_name}'"
        )
        res_refuse = _run_repo_bash(refuse_cmd)
        assert res_refuse.returncode != 0

        # 4. Run full restore into isolated dst_db_name
        restore_cmd = (
            f"BACKUP_ENCRYPTION_KEY='{enc_key}' "
            f"./infra/scripts/restore.sh '{archive_arg}' --yes "
            f"--source-db '{src_db_name}' --target-db '{dst_db_name}'"
        )
        res_restore = _run_repo_bash(restore_cmd)
        assert res_restore.returncode == 0, (
            f"restore.sh failed:\nstdout={res_restore.stdout}\nstderr={res_restore.stderr}"
        )

        # 5. Verify exact restored collection parity
        dst_db = sync_client[dst_db_name]
        assert dst_db["properties"].count_documents({}) == 1
        assert dst_db["units"].count_documents({}) == 2
        assert dst_db["charges"].count_documents({}) == 1
        assert dst_db["payments"].count_documents({}) == 1
        restored_prop = dst_db["properties"].find_one({"name": "Drill Residency"})
        assert restored_prop is not None
        assert restored_prop["pincode"] == "560001"
    finally:
        sync_client.drop_database(src_db_name)
        sync_client.drop_database(dst_db_name)
        sync_client.close()
        tmp_dir_obj.cleanup()
