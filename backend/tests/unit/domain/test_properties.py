"""Hypothesis property-based tests verifying pure domain invariants."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from app.domain.allocation import OpenCharge, OpenPayment, allocate_fifo, reallocate_all
from app.domain.dues import tenancy_balance
from app.domain.money import prorate, split_equal
from app.domain.periods import (
    FirstPeriodMode,
    first_period,
    next_period,
    period_for,
    periods_between,
)
from app.domain.splits import SplitMode, split_property_bill
from hypothesis import given
from hypothesis import strategies as st


@given(
    total=st.integers(min_value=0, max_value=10_000_000),
    n=st.integers(min_value=1, max_value=50),
)
def test_split_equal_invariants(total: int, n: int) -> None:
    parts = split_equal(total, n)
    assert len(parts) == n
    assert sum(parts) == total
    assert all(p >= 0 for p in parts)
    assert max(parts) - min(parts) <= 1
    assert parts == sorted(parts, reverse=True)


@given(
    amount=st.integers(min_value=0, max_value=10_000_000),
    total_days=st.integers(min_value=1, max_value=31),
    data=st.data(),
)
def test_prorate_bounds_and_monotonicity(
    amount: int, total_days: int, data: st.DataObject
) -> None:
    days = data.draw(st.integers(min_value=0, max_value=total_days))
    result = prorate(amount, days, total_days)
    assert 0 <= result <= amount
    if days == 0:
        assert result == 0
    if days == total_days:
        assert result == amount


@given(
    billing_day=st.integers(min_value=1, max_value=28),
    anchor=st.dates(min_value=date(2000, 1, 1), max_value=date(2040, 12, 31)),
)
def test_periods_contiguous_and_containing(billing_day: int, anchor: date) -> None:
    p = period_for(billing_day, anchor)
    assert p.start <= anchor <= p.end
    assert p.days == (p.end - p.start).days + 1
    assert 28 <= p.days <= 31
    assert not p.is_stub

    nxt = next_period(p)
    assert nxt.start == p.end + timedelta(days=1)
    assert nxt.start.day == billing_day
    assert not nxt.is_stub


@given(
    start=st.dates(min_value=date(2020, 1, 1), max_value=date(2028, 12, 31)),
    billing_day=st.integers(min_value=1, max_value=28),
    offset_days=st.integers(min_value=-10, max_value=400),
)
def test_periods_between_no_future_and_contiguous(
    start: date, billing_day: int, offset_days: int
) -> None:
    until = start + timedelta(days=offset_days)
    periods = periods_between(start, billing_day, until)
    if until < start:
        assert periods == []
        return

    assert periods[0] == first_period(start, billing_day, FirstPeriodMode.FULL)
    for idx, period in enumerate(periods):
        assert period.start <= until
        assert period.days == (period.end - period.start).days + 1
        if idx > 0:
            assert period.start == periods[idx - 1].end + timedelta(days=1)
            assert not period.is_stub


@st.composite
def _ledger_inputs(draw: st.DrawState) -> tuple[list[OpenCharge], list[OpenPayment]]:
    base_dt = datetime(2026, 1, 1, tzinfo=UTC)
    n_charges = draw(st.integers(min_value=0, max_value=12))
    n_payments = draw(st.integers(min_value=0, max_value=12))

    charges: list[OpenCharge] = []
    for i in range(n_charges):
        due = date(2026, 1, 1) + timedelta(
            days=draw(st.integers(min_value=0, max_value=180))
        )
        created = base_dt + timedelta(
            hours=draw(st.integers(min_value=0, max_value=500))
        )
        amt = draw(st.integers(min_value=1, max_value=500_000))
        cancelled = draw(st.booleans())
        charges.append(OpenCharge(f"c{i}", due, created, amt, cancelled=cancelled))

    payments: list[OpenPayment] = []
    for j in range(n_payments):
        paid_on = date(2026, 1, 1) + timedelta(
            days=draw(st.integers(min_value=0, max_value=180))
        )
        created = base_dt + timedelta(
            hours=draw(st.integers(min_value=0, max_value=500))
        )
        amt = draw(st.integers(min_value=1, max_value=500_000))
        cancelled = draw(st.booleans())
        payments.append(
            OpenPayment(f"p{j}", paid_on, created, amt, cancelled=cancelled)
        )

    return charges, payments


@given(data=_ledger_inputs())
def test_reallocate_all_invariants_and_determinism(
    data: tuple[list[OpenCharge], list[OpenPayment]],
) -> None:
    charges, payments = data
    allocs = reallocate_all(charges, payments)
    allocs_reversed = reallocate_all(list(reversed(charges)), list(reversed(payments)))
    assert allocs == allocs_reversed

    assert all(line.amount_paise > 0 for line in allocs)

    by_charge: dict[str, int] = {}
    by_payment: dict[str, int] = {}
    for line in allocs:
        by_charge[line.charge_id] = by_charge.get(line.charge_id, 0) + line.amount_paise
        by_payment[line.payment_id] = (
            by_payment.get(line.payment_id, 0) + line.amount_paise
        )

    for ch in charges:
        if ch.cancelled:
            assert by_charge.get(ch.charge_id, 0) == 0
        else:
            assert by_charge.get(ch.charge_id, 0) <= ch.amount_paise

    for pay in payments:
        if pay.cancelled:
            assert by_payment.get(pay.payment_id, 0) == 0
        else:
            assert by_payment.get(pay.payment_id, 0) <= pay.amount_paise

    bal = tenancy_balance(charges, payments, allocs)
    assert bal.allocated == min(bal.charged, bal.paid)
    assert bal.outstanding + bal.allocated == bal.charged
    assert bal.credit + bal.allocated == bal.paid
    assert bal.outstanding == 0 or bal.credit == 0


@given(
    available=st.integers(min_value=0, max_value=1_000_000),
    amounts=st.lists(
        st.integers(min_value=1, max_value=200_000), min_size=0, max_size=10
    ),
)
def test_allocate_fifo_invariants(available: int, amounts: list[int]) -> None:
    dt = datetime(2026, 1, 1, tzinfo=UTC)
    charges = [
        OpenCharge(f"c{i}", date(2026, 1, 1) + timedelta(days=i), dt, amt)
        for i, amt in enumerate(amounts)
    ]
    allocs = allocate_fifo(charges, available, payment_id="p0")
    assert sum(line.amount_paise for line in allocs) <= available
    assert sum(line.amount_paise for line in allocs) == min(available, sum(amounts))


@given(
    total=st.integers(min_value=1, max_value=5_000_000),
    n_units=st.integers(min_value=0, max_value=20),
    mode=st.sampled_from([SplitMode.EQUAL, SplitMode.OWNER_PAYS]),
)
def test_split_property_bill_sum_invariant_equal_and_owner(
    total: int,
    n_units: int,
    mode: SplitMode,
) -> None:
    units = [f"u{i:02d}" for i in range(n_units)]
    res = split_property_bill(total, mode, units)
    assert sum(s.amount_paise for s in res.shares) + res.owner_absorbed == total
    assert res.owner_absorbed >= 0
    assert all(s.amount_paise > 0 for s in res.shares)


@given(
    total=st.integers(min_value=1, max_value=5_000_000),
    n_units=st.integers(min_value=0, max_value=10),
    data=st.data(),
)
def test_split_property_bill_sum_invariant_manual(
    total: int,
    n_units: int,
    data: st.DataObject,
) -> None:
    units = [f"u{i:02d}" for i in range(n_units)]
    remaining = total
    manual: dict[str, int] = {}
    for uid in units:
        share = data.draw(st.integers(min_value=0, max_value=remaining))
        manual[uid] = share
        remaining -= share
    res = split_property_bill(total, SplitMode.MANUAL, units, manual_shares=manual)
    assert sum(s.amount_paise for s in res.shares) + res.owner_absorbed == total
    assert res.owner_absorbed == remaining
    assert all(s.amount_paise > 0 for s in res.shares)
