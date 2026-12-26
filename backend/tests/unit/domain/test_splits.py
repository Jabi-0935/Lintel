"""Unit tests for app.domain.splits."""

from __future__ import annotations

import pytest
from app.domain.money import DomainValidationError
from app.domain.splits import SplitMode, SplitResult, SplitShare, split_property_bill


def test_split_property_bill_equal_and_empty_units() -> None:
    res = split_property_bill(100000, SplitMode.EQUAL, ["u1", "u2", "u3"])
    assert res == SplitResult(
        shares=[
            SplitShare("u1", 33334),
            SplitShare("u2", 33333),
            SplitShare("u3", 33333),
        ],
        owner_absorbed=0,
        warnings=[],
    )

    empty_res = split_property_bill(100000, "equal", [])
    assert empty_res.shares == []
    assert empty_res.owner_absorbed == 100000
    assert len(empty_res.warnings) == 1


def test_split_property_bill_manual() -> None:
    res = split_property_bill(
        100000,
        SplitMode.MANUAL,
        ["u1", "u2", "u3"],
        manual_shares={"u1": 60000, "u2": 25000, "u3": 0},
    )
    assert res.shares == [
        SplitShare("u1", 60000),
        SplitShare("u2", 25000),
    ]
    assert res.owner_absorbed == 15000
    assert len(res.warnings) == 1

    no_units_manual = split_property_bill(50000, "manual", [], manual_shares={})
    assert no_units_manual.shares == []
    assert no_units_manual.owner_absorbed == 50000
    assert len(no_units_manual.warnings) == 1


def test_split_property_bill_owner_pays() -> None:
    res = split_property_bill(75000, SplitMode.OWNER_PAYS, ["u1", "u2"])
    assert res == SplitResult(shares=[], owner_absorbed=75000, warnings=[])


@pytest.mark.parametrize(
    ("total", "mode", "units", "manual"),
    [
        (0, "equal", ["u1"], None),
        (-100, "equal", ["u1"], None),
        (1000, "bad_mode", ["u1"], None),
        (1000, "equal", ["u1", "u1"], None),
        (1000, "equal", [""], None),
        (1000, "manual", ["u1"], None),
        (1000, "manual", ["u1"], {"u2": 500}),
        (1000, "manual", ["u1"], {"u1": -1}),
        (1000, "manual", ["u1", "u2"], {"u1": 600, "u2": 401}),
    ],
)
def test_split_property_bill_invalid_cases(
    total: int,
    mode: str,
    units: list[str],
    manual: dict[str, int] | None,
) -> None:
    with pytest.raises(DomainValidationError) as exc:
        split_property_bill(total, mode, units, manual)  # type: ignore[arg-type]
    assert exc.value.code == "bill_split_invalid"
