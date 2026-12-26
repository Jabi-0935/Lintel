"""Unit tests for app.domain.money."""

from __future__ import annotations

import pytest
from app.domain.money import (
    DomainValidationError,
    Paise,
    prorate,
    round_half_up,
    split_equal,
    validate_paise,
)


def test_validate_paise_valid() -> None:
    assert validate_paise(0) == Paise(0)
    assert validate_paise(12500, allow_zero=False) == Paise(12500)


@pytest.mark.parametrize("bad", [True, False, 12.5, "100", None, -1])
def test_validate_paise_rejects_invalid(bad: object) -> None:
    with pytest.raises(DomainValidationError) as exc_info:
        validate_paise(bad)
    assert exc_info.value.code == "validation_error"


def test_validate_paise_disallow_zero() -> None:
    with pytest.raises(DomainValidationError):
        validate_paise(0, allow_zero=False)


def test_round_half_up_cases() -> None:
    assert round_half_up(0, 5) == 0
    assert round_half_up(1, 2) == 1
    assert round_half_up(3, 2) == 2
    assert round_half_up(1, 3) == 0
    assert round_half_up(2, 3) == 1
    assert round_half_up(-1, 2) == -1
    assert round_half_up(-1, 3) == 0
    assert round_half_up(100000, 31) == 3226


def test_round_half_up_invalid_denominator() -> None:
    with pytest.raises(DomainValidationError):
        round_half_up(10, 0)
    with pytest.raises(DomainValidationError):
        round_half_up(10, -2)
    with pytest.raises(DomainValidationError):
        round_half_up(True, 2)


def test_prorate_mandatory_and_edge_cases() -> None:
    assert prorate(10000, 10, 31) == 3226
    assert prorate(10000, 0, 31) == 0
    assert prorate(10000, 31, 31) == 10000
    assert prorate(1000000, 17, 31) == 548387


def test_prorate_validation_errors() -> None:
    with pytest.raises(DomainValidationError):
        prorate(10000, -1, 31)
    with pytest.raises(DomainValidationError):
        prorate(10000, 32, 31)
    with pytest.raises(DomainValidationError):
        prorate(10000, 1, 0)


def test_split_equal_cases() -> None:
    assert split_equal(100, 3) == [34, 33, 33]
    assert split_equal(100000, 3) == [33334, 33333, 33333]
    assert split_equal(0, 4) == [0, 0, 0, 0]
    assert split_equal(500, 1) == [500]
    assert split_equal(2, 5) == [1, 1, 0, 0, 0]


def test_split_equal_validation_errors() -> None:
    with pytest.raises(DomainValidationError):
        split_equal(100, 0)
    with pytest.raises(DomainValidationError):
        split_equal(100, -3)
    with pytest.raises(DomainValidationError):
        split_equal(-10, 2)
