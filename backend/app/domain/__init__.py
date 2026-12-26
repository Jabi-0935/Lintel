# pyright: strict
"""Pure Python domain engine for House rent ledger and utility bill splits."""

from .allocation import (
    AllocLine,
    OpenCharge,
    OpenPayment,
    allocate_fifo,
    reallocate_all,
    validate_manual_allocation,
)
from .dues import Balance, ChargeStatus, charge_status, is_overdue, tenancy_balance
from .money import (
    DomainValidationError,
    Paise,
    prorate,
    round_half_up,
    split_equal,
    validate_paise,
)
from .periods import (
    FirstPeriodMode,
    Period,
    first_period,
    next_period,
    period_for,
    periods_between,
)
from .rent import (
    LastPeriodMode,
    Revision,
    last_period_adjustment,
    rent_charge_amount,
    rent_for_period,
)
from .splits import SplitMode, SplitResult, SplitShare, split_property_bill

__all__ = [
    "AllocLine",
    "Balance",
    "ChargeStatus",
    "DomainValidationError",
    "FirstPeriodMode",
    "LastPeriodMode",
    "OpenCharge",
    "OpenPayment",
    "Paise",
    "Period",
    "Revision",
    "SplitMode",
    "SplitResult",
    "SplitShare",
    "allocate_fifo",
    "charge_status",
    "first_period",
    "is_overdue",
    "last_period_adjustment",
    "next_period",
    "period_for",
    "periods_between",
    "prorate",
    "reallocate_all",
    "rent_charge_amount",
    "rent_for_period",
    "round_half_up",
    "split_equal",
    "split_property_bill",
    "tenancy_balance",
    "validate_manual_allocation",
    "validate_paise",
]
