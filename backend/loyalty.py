from datetime import datetime, timedelta, timezone
import math
import os
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.models import Booking, LoyaltyTransaction, ParkingLot, User
from backend.schemas import (
    CustomerLoyaltyProfileResponse,
    CustomerRetentionInsights,
    FavoriteFacilityItem,
    LoyaltyPolicySummary,
    LoyaltyTransactionResponse,
    MembershipTierConfigItem,
    OwnerRetentionFacilityRow,
    OwnerRetentionResponse,
)

TIER_ORDER = {"bronze": 0, "silver": 1, "gold": 2, "platinum": 3}
TIER_LABELS = {
    "bronze": "Bronze",
    "silver": "Silver",
    "gold": "Gold",
    "platinum": "Platinum",
}


def utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _as_utc_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _env_int(name: str, default: int, min_val: int, max_val: int) -> int:
    try:
        val = int(os.environ.get(name, str(default)).strip())
        return max(min_val, min(max_val, val))
    except (ValueError, AttributeError):
        return default


def _env_float(name: str, default: float, min_val: float, max_val: float) -> float:
    try:
        val = float(os.environ.get(name, str(default)).strip())
        return max(min_val, min(max_val, val))
    except (ValueError, AttributeError):
        return default


def get_loyalty_config() -> dict:
    bronze_min = _env_int("PARK_TIER_BRONZE_MIN", 0, 0, 1000)
    silver_min = max(bronze_min + 1, _env_int("PARK_TIER_SILVER_MIN", 5, 1, 1000))
    gold_min = max(silver_min + 1, _env_int("PARK_TIER_GOLD_MIN", 15, 2, 2000))
    platinum_min = max(gold_min + 1, _env_int("PARK_TIER_PLATINUM_MIN", 30, 3, 5000))

    bronze_disc = _env_float("PARK_TIER_BRONZE_DISCOUNT_PCT", 0.0, 0.0, 50.0)
    silver_disc = _env_float("PARK_TIER_SILVER_DISCOUNT_PCT", 5.0, 0.0, 50.0)
    gold_disc = _env_float("PARK_TIER_GOLD_DISCOUNT_PCT", 10.0, 0.0, 50.0)
    platinum_disc = _env_float("PARK_TIER_PLATINUM_DISCOUNT_PCT", 15.0, 0.0, 50.0)

    inr_per_point = _env_float("PARK_REWARD_INR_PER_POINT", 10.0, 1.0, 1000.0)
    inr_per_100_pts = _env_float("PARK_REWARD_INR_PER_100_POINTS", 10.0, 1.0, 1000.0)
    min_redeem_pts = _env_int("PARK_REWARD_MIN_REDEEM_POINTS", 10, 1, 10000)

    tiers = [
        {
            "tier": "bronze",
            "label": "Bronze",
            "min_completed_bookings": bronze_min,
            "discount_pct": round(bronze_disc, 2),
            "benefits": (
                "Basic reward points (1 pt / ₹"
                f"{inr_per_point:.0f} parking)"
                if bronze_disc <= 0
                else f"Basic reward points + {bronze_disc:g}% parking discount"
            ),
        },
        {
            "tier": "silver",
            "label": "Silver",
            "min_completed_bookings": silver_min,
            "discount_pct": round(silver_disc, 2),
            "benefits": f"{silver_disc:g}% parking discount + reward points",
        },
        {
            "tier": "gold",
            "label": "Gold",
            "min_completed_bookings": gold_min,
            "discount_pct": round(gold_disc, 2),
            "benefits": f"{gold_disc:g}% parking discount + reward points",
        },
        {
            "tier": "platinum",
            "label": "Platinum",
            "min_completed_bookings": platinum_min,
            "discount_pct": round(platinum_disc, 2),
            "benefits": f"{platinum_disc:g}% parking discount + reward points",
        },
    ]

    return {
        "tiers": tiers,
        "tier_map": {t["tier"]: t for t in tiers},
        "inr_per_point": inr_per_point,
        "inr_per_100_points": inr_per_100_pts,
        "inr_per_redeem_point": inr_per_100_pts / 100.0,
        "min_redeem_points": min_redeem_pts,
    }


def get_loyalty_policy_summary() -> LoyaltyPolicySummary:
    cfg = get_loyalty_config()
    return LoyaltyPolicySummary(
        tiers=[MembershipTierConfigItem(**t) for t in cfg["tiers"]],
        inr_per_point_earned=round(cfg["inr_per_point"], 2),
        inr_per_100_points_redeemed=round(cfg["inr_per_100_points"], 2),
        min_redeem_points=cfg["min_redeem_points"],
        convenience_fees_excluded=True,
        downgrade_protection=True,
        policy_summary=(
            f"Earn 1 reward point per ₹{cfg['inr_per_point']:.0f} of eligible parking charges on completed stays "
            f"(ParkPulse convenience fees excluded). 100 points = ₹{cfg['inr_per_100_points']:.2f} parking credit. "
            "Automatic upgrades with downgrade protection."
        ),
    )


def normalize_tier(tier: Optional[str]) -> str:
    cleaned = (tier or "bronze").strip().lower()
    return cleaned if cleaned in TIER_ORDER else "bronze"


def get_tier_discount_pct(tier: Optional[str], cfg: Optional[dict] = None) -> float:
    config = cfg or get_loyalty_config()
    norm = normalize_tier(tier)
    return float(config["tier_map"][norm]["discount_pct"])


def compute_qualified_tier(completed_count: int, cfg: Optional[dict] = None) -> str:
    config = cfg or get_loyalty_config()
    qualified = "bronze"
    for tier_item in config["tiers"]:
        if completed_count >= int(tier_item["min_completed_bookings"]):
            qualified = tier_item["tier"]
    return qualified


def compute_points_for_parking(eligible_parking_inr: float, cfg: Optional[dict] = None) -> int:
    config = cfg or get_loyalty_config()
    amt = max(0.0, float(eligible_parking_inr or 0.0))
    if amt <= 0 or config["inr_per_point"] <= 0:
        return 0
    return int(math.floor((amt + 1e-9) / config["inr_per_point"]))


def points_to_inr(points: int, cfg: Optional[dict] = None) -> float:
    config = cfg or get_loyalty_config()
    pts = max(0, int(points or 0))
    return round(pts * config["inr_per_redeem_point"], 2)


def max_redeemable_points_for_amount(after_tier_parking_inr: float, user_balance: int, cfg: Optional[dict] = None) -> int:
    config = cfg or get_loyalty_config()
    if after_tier_parking_inr <= 0 or user_balance < config["min_redeem_points"]:
        return 0
    per_pt = config["inr_per_redeem_point"]
    if per_pt <= 0:
        return 0
    max_by_amount = int(math.floor((after_tier_parking_inr + 1e-9) / per_pt))
    return max(0, min(int(user_balance), max_by_amount))


def reserve_points_on_hold(
    tx_db: Session,
    *,
    user: User,
    booking: Booking,
    redeem_points: int,
    now_utc: datetime,
) -> None:
    if redeem_points <= 0:
        return
    cfg = get_loyalty_config()
    if redeem_points < cfg["min_redeem_points"]:
        raise HTTPException(
            status_code=422,
            detail=f"Minimum redemption is {cfg['min_redeem_points']} reward points.",
        )

    current_balance = int(user.reward_points_balance or 0)
    if current_balance < redeem_points:
        raise HTTPException(
            status_code=409,
            detail=f"Insufficient reward points balance ({current_balance} available, {redeem_points} requested).",
        )

    user.reward_points_balance = current_balance - redeem_points
    user.lifetime_points_redeemed = int(user.lifetime_points_redeemed or 0) + redeem_points
    tx_db.add(
        LoyaltyTransaction(
            user_id=user.id,
            booking_id=booking.id,
            entry_type="redeem_hold",
            points_delta=-redeem_points,
            balance_after=user.reward_points_balance,
            tier_after=normalize_tier(user.membership_tier),
            description=(
                f"Redeemed {redeem_points} pts (₹{points_to_inr(redeem_points, cfg):.2f} credit) "
                f"for booking {booking.booking_reference}"
            ),
            created_at=now_utc,
        )
    )
    tx_db.flush()


def restore_redeemed_points(
    tx_db: Session,
    *,
    booking: Booking,
    reason_label: str,
    now_utc: datetime,
) -> int:
    pts = int(booking.points_redeemed or 0)
    if pts <= 0:
        return 0

    held_tx = (
        tx_db.query(LoyaltyTransaction.id)
        .filter(
            LoyaltyTransaction.booking_id == booking.id,
            LoyaltyTransaction.entry_type == "redeem_hold",
        )
        .first()
    )
    already_restored = (
        tx_db.query(LoyaltyTransaction.id)
        .filter(
            LoyaltyTransaction.booking_id == booking.id,
            LoyaltyTransaction.entry_type == "redeem_restore",
        )
        .first()
    )
    if not held_tx or already_restored:
        return 0

    user = tx_db.query(User).filter(User.id == booking.user_id).first()
    if not user:
        return 0

    user.reward_points_balance = int(user.reward_points_balance or 0) + pts
    user.lifetime_points_redeemed = max(0, int(user.lifetime_points_redeemed or 0) - pts)
    tx_db.add(
        LoyaltyTransaction(
            user_id=user.id,
            booking_id=booking.id,
            entry_type="redeem_restore",
            points_delta=pts,
            balance_after=user.reward_points_balance,
            tier_after=normalize_tier(user.membership_tier),
            description=f"Restored {pts} redeemed pts ({reason_label}) for {booking.booking_reference}",
            created_at=now_utc,
        )
    )
    tx_db.flush()
    return pts


def award_points_and_upgrade_on_completion(
    tx_db: Session,
    *,
    booking: Booking,
    now_utc: datetime,
) -> int:
    user = tx_db.query(User).filter(User.id == booking.user_id).first()
    if not user:
        return 0

    cfg = get_loyalty_config()
    existing_earn = (
        tx_db.query(LoyaltyTransaction.id)
        .filter(
            LoyaltyTransaction.booking_id == booking.id,
            LoyaltyTransaction.entry_type == "earn_completed",
        )
        .first()
    )

    earned = 0
    if not existing_earn:
        # Eligible parking charges exclude ParkPulse convenience fees and already exclude discounts/redemptions
        eligible_parking = round(float(booking.parking_amount_inr or 0.0), 2)
        earned = compute_points_for_parking(eligible_parking, cfg)
        booking.points_earned = earned

        if earned > 0:
            user.reward_points_balance = int(user.reward_points_balance or 0) + earned
            user.lifetime_points_earned = int(user.lifetime_points_earned or 0) + earned
            tx_db.add(
                LoyaltyTransaction(
                    user_id=user.id,
                    booking_id=booking.id,
                    entry_type="earn_completed",
                    points_delta=earned,
                    balance_after=user.reward_points_balance,
                    tier_after=normalize_tier(user.membership_tier),
                    description=(
                        f"Earned {earned} pts on ₹{eligible_parking:.2f} eligible parking charges "
                        f"({booking.booking_reference})"
                    ),
                    created_at=now_utc,
                )
            )
            tx_db.flush()

    completed_count = (
        tx_db.query(func.count(Booking.id))
        .filter(Booking.user_id == user.id, Booking.status == "completed")
        .scalar()
        or 0
    )
    current_tier = normalize_tier(user.membership_tier)
    qualified_tier = compute_qualified_tier(int(completed_count), cfg)

    # Upgrade monotonically only: never downgrade existing members
    if TIER_ORDER[qualified_tier] > TIER_ORDER[current_tier]:
        user.membership_tier = qualified_tier
        user.membership_upgraded_at = now_utc
        tx_db.add(
            LoyaltyTransaction(
                user_id=user.id,
                booking_id=booking.id,
                entry_type="tier_upgrade",
                points_delta=0,
                balance_after=int(user.reward_points_balance or 0),
                tier_after=qualified_tier,
                description=(
                    f"Upgraded membership from {TIER_LABELS[current_tier]} to {TIER_LABELS[qualified_tier]} "
                    f"after {int(completed_count)} completed bookings"
                ),
                created_at=now_utc,
            )
        )
        tx_db.flush()

    return earned


def sync_user_tier_if_qualified(db: Session, user: User) -> bool:
    changed = False
    current_tier = normalize_tier(user.membership_tier)
    if user.membership_tier != current_tier:
        user.membership_tier = current_tier
        changed = True

    completed_count = (
        db.query(func.count(Booking.id))
        .filter(Booking.user_id == user.id, Booking.status == "completed")
        .scalar()
        or 0
    )
    cfg = get_loyalty_config()
    qualified_tier = compute_qualified_tier(int(completed_count), cfg)
    if TIER_ORDER[qualified_tier] > TIER_ORDER[current_tier]:
        now_utc = utc_now_naive()
        user.membership_tier = qualified_tier
        user.membership_upgraded_at = now_utc
        db.add(
            LoyaltyTransaction(
                user_id=user.id,
                booking_id=None,
                entry_type="tier_upgrade",
                points_delta=0,
                balance_after=int(user.reward_points_balance or 0),
                tier_after=qualified_tier,
                description=(
                    f"Upgraded membership from {TIER_LABELS[current_tier]} to {TIER_LABELS[qualified_tier]} "
                    f"({int(completed_count)} completed bookings)"
                ),
                created_at=now_utc,
            )
        )
        changed = True

    if changed:
        db.commit()
        db.refresh(user)
    return changed


def get_customer_loyalty_profile(db: Session, user: User) -> CustomerLoyaltyProfileResponse:
    sync_user_tier_if_qualified(db, user)
    cfg = get_loyalty_config()
    policy = get_loyalty_policy_summary()
    current_tier = normalize_tier(user.membership_tier)
    current_idx = TIER_ORDER[current_tier]

    completed_bookings = (
        db.query(Booking)
        .filter(Booking.user_id == user.id, Booking.status == "completed")
        .order_by(Booking.checked_out_at.desc(), Booking.id.desc())
        .all()
    )
    completed_count = len(completed_bookings)

    next_tier_cfg = cfg["tiers"][current_idx + 1] if current_idx + 1 < len(cfg["tiers"]) else None
    current_tier_cfg = cfg["tiers"][current_idx]

    if next_tier_cfg:
        cur_floor = int(current_tier_cfg["min_completed_bookings"])
        next_target = int(next_tier_cfg["min_completed_bookings"])
        bookings_to_next = max(0, next_target - completed_count)
        span = max(1, next_target - cur_floor)
        progress = max(0.0, min(100.0, ((completed_count - cur_floor) / span) * 100.0))
    else:
        bookings_to_next = 0
        progress = 100.0

    # Savings from loyalty (completed, checked_in, or confirmed stays)
    active_or_done_bookings = (
        db.query(Booking)
        .filter(Booking.user_id == user.id, Booking.status.in_(("confirmed", "checked_in", "completed")))
        .all()
    )
    tier_savings = round(sum(float(b.membership_discount_inr or 0.0) for b in active_or_done_bookings), 2)
    points_savings = round(sum(float(b.points_discount_inr or 0.0) for b in active_or_done_bookings), 2)

    # Retention insights based strictly on real bookings
    now_utc = utc_now_naive()
    cutoff_30d = now_utc - timedelta(days=30)
    bookings_last_30 = sum(
        1 for b in active_or_done_bookings if b.created_at and b.created_at >= cutoff_30d
    )
    days_since_last: Optional[int] = None
    if completed_bookings:
        latest_dt = completed_bookings[0].checked_out_at or completed_bookings[0].updated_at or completed_bookings[0].created_at
        if latest_dt:
            days_since_last = max(0, (now_utc - latest_dt).days)

    if completed_count == 0:
        status_label = "New Member · Complete your first booking to start earning"
    elif bookings_last_30 >= 3:
        status_label = "Frequent ParkPulse Commuter"
    elif days_since_last is not None and days_since_last <= 14:
        status_label = "Active Member"
    else:
        status_label = "Returning Member"

    # Favorite facilities by completed + confirmed visits
    fav_map: dict[int, dict] = {}
    for b in active_or_done_bookings:
        lot = b.lot
        entry = fav_map.get(b.lot_id)
        visited_dt = b.checked_out_at or b.start_time or b.created_at
        if not entry:
            fav_map[b.lot_id] = {
                "lot_id": b.lot_id,
                "lot_name": lot.name if lot else f"Facility #{b.lot_id}",
                "lot_area": lot.area if lot else "",
                "visit_count": 1,
                "last_visited_at": visited_dt,
            }
        else:
            entry["visit_count"] += 1
            if visited_dt and (entry["last_visited_at"] is None or visited_dt > entry["last_visited_at"]):
                entry["last_visited_at"] = visited_dt

    favorite_facilities = [
        FavoriteFacilityItem(
            lot_id=v["lot_id"],
            lot_name=v["lot_name"],
            lot_area=v["lot_area"],
            visit_count=v["visit_count"],
            last_visited_at=_as_utc_aware(v["last_visited_at"]) or _as_utc_aware(now_utc),
        )
        for v in sorted(
            fav_map.values(),
            key=lambda x: (-x["visit_count"], -(x["last_visited_at"].timestamp() if x["last_visited_at"] else 0)),
        )[:3]
    ]

    tx_rows = (
        db.query(LoyaltyTransaction)
        .filter(LoyaltyTransaction.user_id == user.id)
        .order_by(LoyaltyTransaction.created_at.desc(), LoyaltyTransaction.id.desc())
        .limit(50)
        .all()
    )
    tx_items = [
        LoyaltyTransactionResponse(
            id=row.id,
            user_id=row.user_id,
            booking_id=row.booking_id,
            booking_reference=row.booking.booking_reference if row.booking else None,
            entry_type=row.entry_type,
            points_delta=int(row.points_delta),
            balance_after=int(row.balance_after),
            tier_after=row.tier_after,
            description=row.description,
            created_at=_as_utc_aware(row.created_at) or _as_utc_aware(now_utc),
        )
        for row in tx_rows
    ]

    balance = int(user.reward_points_balance or 0)
    return CustomerLoyaltyProfileResponse(
        user_id=user.id,
        name=user.name,
        email=user.email,
        membership_tier=current_tier,
        tier_label=TIER_LABELS[current_tier],
        discount_pct=round(float(current_tier_cfg["discount_pct"]), 2),
        completed_bookings_count=completed_count,
        next_tier=next_tier_cfg["tier"] if next_tier_cfg else None,
        next_tier_label=next_tier_cfg["label"] if next_tier_cfg else None,
        next_tier_min_bookings=next_tier_cfg["min_completed_bookings"] if next_tier_cfg else None,
        bookings_to_next_tier=bookings_to_next,
        progress_pct=round(progress, 1),
        reward_points_balance=balance,
        points_value_inr=points_to_inr(balance, cfg),
        lifetime_points_earned=int(user.lifetime_points_earned or 0),
        lifetime_points_redeemed=int(user.lifetime_points_redeemed or 0),
        total_tier_savings_inr=tier_savings,
        total_points_savings_inr=points_savings,
        total_loyalty_savings_inr=round(tier_savings + points_savings, 2),
        membership_upgraded_at=_as_utc_aware(user.membership_upgraded_at),
        retention=CustomerRetentionInsights(
            status_label=status_label,
            bookings_last_30_days=bookings_last_30,
            days_since_last_booking=days_since_last,
            favorite_facilities=favorite_facilities,
        ),
        policy=policy,
        transactions=tx_items,
    )


def get_owner_retention_analytics(db: Session, owner: User) -> OwnerRetentionResponse:
    owned_lots = db.query(ParkingLot).filter(ParkingLot.owner_id == owner.id).all()
    lot_map = {lot.id: lot.name for lot in owned_lots}
    lot_ids = list(lot_map.keys())
    tier_breakdown = {"bronze": 0, "silver": 0, "gold": 0, "platinum": 0}

    if not lot_ids:
        return OwnerRetentionResponse(
            total_unique_drivers=0,
            repeat_drivers_count=0,
            repeat_booking_rate_pct=0.0,
            total_completed_bookings=0,
            tier_breakdown=tier_breakdown,
            top_repeat_facilities=[],
            empty_state_message="Add a parking facility to track driver repeat visits and membership tier distribution.",
        )

    rows = (
        db.query(Booking)
        .filter(
            Booking.lot_id.in_(lot_ids),
            Booking.status.in_(("confirmed", "checked_in", "completed")),
        )
        .all()
    )
    if not rows:
        return OwnerRetentionResponse(
            total_unique_drivers=0,
            repeat_drivers_count=0,
            repeat_booking_rate_pct=0.0,
            total_completed_bookings=0,
            tier_breakdown=tier_breakdown,
            top_repeat_facilities=[],
            empty_state_message="No confirmed or completed reservations yet. Repeat customer metrics will appear once drivers return to your facilities.",
        )

    driver_counts: dict[int, int] = {}
    lot_driver_counts: dict[int, dict[int, int]] = {}
    completed_count = 0

    for b in rows:
        driver_counts[b.user_id] = driver_counts.get(b.user_id, 0) + 1
        lot_driver_counts.setdefault(b.lot_id, {})
        lot_driver_counts[b.lot_id][b.user_id] = lot_driver_counts[b.lot_id].get(b.user_id, 0) + 1
        tier_key = normalize_tier(b.membership_tier_snapshot)
        tier_breakdown[tier_key] = tier_breakdown.get(tier_key, 0) + 1
        if b.status == "completed":
            completed_count += 1

    unique_drivers = len(driver_counts)
    repeat_drivers = sum(1 for c in driver_counts.values() if c >= 2)
    repeat_bookings = sum(c for c in driver_counts.values() if c >= 2)
    repeat_rate = round((repeat_bookings / len(rows)) * 100.0, 1) if rows else 0.0

    facility_rows = []
    for lid, dmap in lot_driver_counts.items():
        tot = sum(dmap.values())
        reps = sum(1 for c in dmap.values() if c >= 2)
        facility_rows.append(
            OwnerRetentionFacilityRow(
                lot_id=lid,
                lot_name=lot_map.get(lid, f"Facility #{lid}"),
                total_bookings=tot,
                repeat_drivers=reps,
            )
        )
    facility_rows.sort(key=lambda r: (-r.repeat_drivers, -r.total_bookings))

    return OwnerRetentionResponse(
        total_unique_drivers=unique_drivers,
        repeat_drivers_count=repeat_drivers,
        repeat_booking_rate_pct=repeat_rate,
        total_completed_bookings=completed_count,
        tier_breakdown=tier_breakdown,
        top_repeat_facilities=facility_rows[:5],
        empty_state_message="Live retention and membership tier distribution derived from confirmed and completed reservations.",
    )
