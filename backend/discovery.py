from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from backend.geocoding import InvalidDestinationError, geocode_destination, haversine_meters
from backend.loyalty import TIER_LABELS, get_tier_discount_pct, normalize_tier
from backend.ml import ensure_models_loaded, predict_for_lot
from backend.models import (
    Booking,
    HistoricalOccupancy,
    ParkingActivity,
    ParkingFloor,
    ParkingLot,
    ParkingZone,
    Search,
    User,
)

VALID_VEHICLES = {"car", "bike", "all"}
VALID_PREFERENCES = {"best_match", "cheapest", "nearest", "best_availability"}
VALID_AVAILABILITY_FILTERS = {"all", "high", "moderate"}
VALID_SORT_BY = {"preference", "distance", "price", "availability"}


def _parse_hhmm_minutes(hhmm: str) -> int:
    parts = hhmm.strip().split(":")
    hh = int(parts[0])
    mm = int(parts[1])
    return hh * 60 + mm


def _is_lot_open_at(lot: ParkingLot, arrival_dt: datetime) -> tuple[bool, bool]:
    """Return (is_open_at_arrival, closes_before_departure)."""
    if lot.is_24_hours:
        return True, False
    open_m = _parse_hhmm_minutes(lot.opening_time)
    close_m = _parse_hhmm_minutes(lot.closing_time)
    arrival_m = arrival_dt.hour * 60 + arrival_dt.minute
    if close_m <= open_m:
        is_open = arrival_m >= open_m or arrival_m < close_m
        return is_open, False
    is_open = open_m <= arrival_m < close_m
    return is_open, False


def _closes_during_stay(lot: ParkingLot, arrival_dt: datetime, duration_minutes: int) -> bool:
    if lot.is_24_hours:
        return False
    open_m = _parse_hhmm_minutes(lot.opening_time)
    close_m = _parse_hhmm_minutes(lot.closing_time)
    arrival_m = arrival_dt.hour * 60 + arrival_dt.minute
    if close_m <= open_m:
        return False
    return (arrival_m + duration_minutes) > close_m


def _availability_status(rate: Optional[float]) -> str:
    if rate is None:
        return "unknown"
    if rate < 0.60:
        return "high"
    if rate < 0.85:
        return "moderate"
    return "low"


def _load_user_recommendation_profile(db: Session, user: Optional[User]) -> dict:
    if user is None:
        return {
            "authenticated": False,
            "tier": None,
            "tier_label": None,
            "discount_pct": 0.0,
            "lot_visits": {},
            "lot_type_affinity": {},
            "activity_lots": {},
            "has_history": False,
        }

    tier = normalize_tier(user.membership_tier)
    discount_pct = get_tier_discount_pct(tier)

    booking_rows = (
        db.query(Booking.lot_id, ParkingLot.lot_type)
        .join(ParkingLot, ParkingLot.id == Booking.lot_id)
        .filter(
            Booking.user_id == user.id,
            Booking.status.in_(("confirmed", "checked_in", "completed")),
        )
        .all()
    )

    lot_visits: dict[int, int] = {}
    lot_type_affinity: dict[str, int] = {}
    for lid, ltype in booking_rows:
        lot_visits[int(lid)] = lot_visits.get(int(lid), 0) + 1
        if ltype:
            lot_type_affinity[str(ltype)] = lot_type_affinity.get(str(ltype), 0) + 1

    cutoff_90d = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=90)
    act_rows = (
        db.query(ParkingActivity.lot_id, func.count(ParkingActivity.id))
        .filter(
            ParkingActivity.user_id == user.id,
            ParkingActivity.created_at >= cutoff_90d,
        )
        .group_by(ParkingActivity.lot_id)
        .all()
    )
    activity_lots = {int(lid): int(cnt or 0) for lid, cnt in act_rows}

    return {
        "authenticated": True,
        "tier": tier,
        "tier_label": TIER_LABELS.get(tier, tier.title()),
        "discount_pct": round(float(discount_pct), 2),
        "lot_visits": lot_visits,
        "lot_type_affinity": lot_type_affinity,
        "activity_lots": activity_lots,
        "has_history": bool(lot_visits or activity_lots),
    }


def _compute_demand_metrics(
    occ_rate: Optional[float],
    mid_occ_rate: Optional[float],
    hist_avg_rate: Optional[float],
    confidence: Optional[float],
) -> tuple[str, str, float]:
    """Return (demand_level, occupancy_trend, demand_stability_score[0..1])."""
    if occ_rate is None:
        return "unknown", "unknown", 0.45

    delta = (mid_occ_rate - occ_rate) if mid_occ_rate is not None else None
    if delta is None:
        trend = "unknown"
    elif delta >= 0.08:
        trend = "filling_fast"
    elif delta <= -0.08:
        trend = "easing"
    else:
        trend = "steady"

    surge_vs_hist = (occ_rate - hist_avg_rate) if hist_avg_rate is not None else 0.0
    if occ_rate >= 0.85 or surge_vs_hist >= 0.12:
        demand_level = "surging"
    elif occ_rate >= 0.65:
        demand_level = "high"
    elif occ_rate >= 0.40:
        demand_level = "moderate"
    else:
        demand_level = "low"

    peak_rate = max(occ_rate, mid_occ_rate if mid_occ_rate is not None else occ_rate)
    base_headroom = max(0.0, min(1.0, 1.0 - peak_rate))
    conf_factor = max(0.3, min(1.0, float(confidence if confidence is not None else 0.75)))
    trend_adj = 0.08 if trend == "easing" else (-0.12 if trend == "filling_fast" else 0.02)
    stability = max(0.0, min(1.0, (0.65 * base_headroom + 0.35 * conf_factor) + trend_adj))
    return demand_level, trend, round(stability, 4)


def _compute_recommendation_scores(
    item: dict,
    *,
    max_distance_m: int,
    max_effective_cost: float,
    max_free: int,
    preference: str,
    user_profile: dict,
) -> dict:
    dist_score = 1.0 - min(1.0, item["distance_m"] / max(max_distance_m, 1))
    effective_cost = (
        item["member_estimated_total_cost"]
        if item.get("member_estimated_total_cost") is not None
        else item["estimated_total_cost"]
    )
    price_score = 1.0 - min(1.0, effective_cost / max(max_effective_cost, 1.0))

    free_slots = item["latest_free_slots"]
    occ_rate = item["latest_occupancy_rate"]
    if free_slots is not None and max_free > 0:
        slot_ratio = free_slots / max_free
        headroom_ratio = 1.0 - (occ_rate if occ_rate is not None else 0.5)
        avail_raw = 0.65 * slot_ratio + 0.35 * max(0.0, min(1.0, headroom_ratio))
    else:
        avail_raw = 0.25 if item["availability_source"] == "Unknown" else 0.0

    # Availability-aware safety penalties
    if occ_rate is not None and occ_rate >= 0.85:
        avail_raw *= 0.55
    if item["closes_before_departure"]:
        avail_raw *= 0.35
    if item["high_uncertainty"]:
        avail_raw *= 0.80
    if item.get("bookable_capacity", 0) > 0 and item.get("estimated_bookable_free") == 0:
        avail_raw *= 0.65
    avail_score = max(0.0, min(1.0, avail_raw))

    demand_score = float(item.get("_demand_stability_score", 0.5))

    # Bounded personalization score strictly from real past user bookings / activity
    visits = user_profile["lot_visits"].get(item["id"], 0)
    type_hits = user_profile["lot_type_affinity"].get(item["lot_type"], 0)
    act_hits = user_profile["activity_lots"].get(item["id"], 0)
    pers_score = 0.0
    if user_profile["authenticated"]:
        if visits > 0:
            pers_score += min(0.60, 0.30 + 0.15 * (visits - 1))
        if type_hits > 0:
            pers_score += min(0.25, 0.15 + 0.05 * (type_hits - 1))
        if act_hits > 0:
            pers_score += min(0.15, 0.08 + 0.03 * (act_hits - 1))
        pers_score = min(1.0, pers_score)

    has_pers = user_profile["authenticated"] and user_profile["has_history"]
    if preference == "nearest":
        w_dist, w_avail, w_price, w_dem, w_pers = (
            (0.64, 0.14, 0.08, 0.06, 0.08) if has_pers else (0.70, 0.14, 0.08, 0.08, 0.0)
        )
    elif preference == "cheapest":
        w_dist, w_avail, w_price, w_dem, w_pers = (
            (0.16, 0.10, 0.60, 0.06, 0.08) if has_pers else (0.18, 0.10, 0.64, 0.08, 0.0)
        )
    elif preference == "best_availability":
        w_dist, w_avail, w_price, w_dem, w_pers = (
            (0.16, 0.56, 0.08, 0.12, 0.08) if has_pers else (0.18, 0.60, 0.08, 0.14, 0.0)
        )
    else:
        # best_match balanced AI recommendation weighting
        w_dist, w_avail, w_price, w_dem, w_pers = (
            (0.26, 0.32, 0.18, 0.14, 0.10) if has_pers else (0.30, 0.36, 0.18, 0.16, 0.0)
        )

    composite = round(
        w_avail * avail_score
        + w_dist * dist_score
        + w_price * price_score
        + w_dem * demand_score
        + w_pers * pers_score,
        4,
    )

    return {
        "score": composite,
        "overall_score_pct": round(composite * 100.0, 1),
        "availability_score": round(avail_score * 100.0, 1),
        "distance_score": round(dist_score * 100.0, 1),
        "price_score": round(price_score * 100.0, 1),
        "demand_stability_score": round(demand_score * 100.0, 1),
        "personalization_score": round(pers_score * 100.0, 1),
        "visits": visits,
        "type_hits": type_hits,
    }


def _build_reasons_and_badge(
    item: dict,
    *,
    is_top_pick: bool,
    user_profile: dict,
    median_cost: float,
    visits: int,
    type_hits: int,
) -> tuple[Optional[str], list[str]]:
    reasons: list[str] = []

    free_slots = item["latest_free_slots"]
    if free_slots is not None:
        if item["demand_level"] == "surging" or item["occupancy_trend"] == "filling_fast":
            reasons.append(
                f"{free_slots} free spaces at arrival, though demand rises mid-stay"
            )
        elif item["availability_status"] == "high":
            reasons.append(
                f"{free_slots} predicted free spaces ({round((1 - (item['latest_occupancy_rate'] or 0)) * 100)}% open)"
            )
        else:
            reasons.append(f"{free_slots} predicted free spaces at arrival")
    else:
        reasons.append("Limited historical data; live check advised")

    if item.get("price_delta_pct") is not None:
        delta_pct = item["price_delta_pct"]
        if delta_pct <= -10:
            reasons.append(
                f"{abs(delta_pct):.0f}% below area median (Rs {median_cost:.0f} avg stay)"
            )
        elif delta_pct >= 15:
            reasons.append(
                f"{delta_pct:.0f}% above area median cost (Rs {median_cost:.0f} avg)"
            )

    if item["is_nearest"]:
        reasons.append(f"Closest option at {item['distance_m']} m (~{item['estimated_walking_minutes']} min walk)")
    elif item["distance_m"] <= 500:
        reasons.append(f"Short {item['estimated_walking_minutes']} min walk ({item['distance_m']} m)")

    if visits > 0:
        tier_note = (
            f" · {user_profile['tier_label']} {user_profile['discount_pct']:g}% off"
            if user_profile["discount_pct"] > 0
            else ""
        )
        reasons.append(f"You parked here {visits}x previously{tier_note}")
    elif type_hits > 0:
        reasons.append(f"Matches your usual {item['lot_type']} parking preference")
    elif user_profile["authenticated"] and user_profile["discount_pct"] > 0:
        reasons.append(
            f"{user_profile['tier_label']} {user_profile['discount_pct']:g}% member discount applied"
        )

    if item["closes_before_departure"]:
        reasons.append(f"Closes at {item['closing_time']} before planned departure")
    elif item.get("bookable_capacity", 0) > 0 and item.get("estimated_bookable_free") is not None:
        reasons.append(f"{item['estimated_bookable_free']} reservable slots open in window")

    badge: Optional[str] = None
    if is_top_pick:
        badge = "Top AI Pick"
    elif visits >= 2:
        badge = "Your Usual Spot"
    elif item["is_cheapest"] and (item.get("price_delta_pct") or 0) <= -5:
        badge = "Best Value"
    elif item["is_nearest"]:
        badge = "Closest Walk"
    elif item["is_highest_availability"] and item["availability_status"] == "high":
        badge = "Most Open Spaces"
    elif item["demand_level"] == "low" and item["occupancy_trend"] in {"steady", "easing"}:
        badge = "Low Demand Surge"

    return badge, reasons[:4]


def run_discovery(
    db: Session,
    *,
    search_id: Optional[int] = None,
    destination: Optional[str] = None,
    destination_lat: Optional[float] = None,
    destination_lng: Optional[float] = None,
    arrival_date: Optional[str] = None,
    arrival_time: Optional[str] = None,
    vehicle_type: Optional[str] = None,
    max_walking_distance_m: Optional[int] = None,
    duration_minutes: Optional[int] = None,
    preference: Optional[str] = None,
    availability_filter: str = "all",
    sort_by: str = "preference",
    user: Optional[User] = None,
) -> dict:
    saved_search: Optional[Search] = None
    if search_id is not None:
        saved_search = db.query(Search).filter(Search.id == search_id).first()
        if not saved_search:
            raise HTTPException(status_code=404, detail=f"Search #{search_id} was not found.")

    resolved_destination = destination if destination is not None else (saved_search.destination if saved_search else None)
    resolved_lat = destination_lat if destination_lat is not None else (
        saved_search.destination_lat if (saved_search and destination is None) else None
    )
    resolved_lng = destination_lng if destination_lng is not None else (
        saved_search.destination_lng if (saved_search and destination is None) else None
    )

    if arrival_date is not None or arrival_time is not None:
        base_dt = saved_search.arrival_time if saved_search else (datetime.now() + timedelta(minutes=30))
        date_str = arrival_date or base_dt.strftime("%Y-%m-%d")
        time_str = arrival_time or base_dt.strftime("%H:%M")
        try:
            resolved_arrival = datetime.strptime(f"{date_str} {time_str}", "%Y-%m-%d %H:%M")
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail="Please provide a valid arrival_date (YYYY-MM-DD) and arrival_time (HH:MM).",
            ) from exc
        if resolved_arrival < datetime.now() - timedelta(minutes=15):
            raise HTTPException(status_code=422, detail="Arrival date and time cannot be in the past.")
        if resolved_arrival > datetime.now() + timedelta(days=30):
            raise HTTPException(status_code=422, detail="Arrival date cannot be more than 30 days ahead.")
    elif saved_search is not None:
        resolved_arrival = saved_search.arrival_time
    else:
        resolved_arrival = (datetime.now() + timedelta(minutes=30)).replace(second=0, microsecond=0)

    resolved_vehicle = (vehicle_type or (saved_search.vehicle_type if saved_search else "car")).strip().lower()
    if resolved_vehicle not in VALID_VEHICLES:
        raise HTTPException(status_code=422, detail="vehicle_type must be 'car', 'bike', or 'all'.")

    resolved_walk = max_walking_distance_m if max_walking_distance_m is not None else (
        saved_search.max_walking_distance_m if saved_search else 800
    )
    if not (100 <= resolved_walk <= 5000):
        raise HTTPException(status_code=422, detail="max_walking_distance_m must be between 100 and 5000.")

    resolved_duration = duration_minutes if duration_minutes is not None else (
        saved_search.duration_minutes if saved_search else 120
    )
    if not (15 <= resolved_duration <= 1440):
        raise HTTPException(status_code=422, detail="duration_minutes must be between 15 and 1440.")

    resolved_preference = (preference or (saved_search.preference if saved_search else "best_match")).strip().lower()
    if resolved_preference not in VALID_PREFERENCES:
        raise HTTPException(
            status_code=422,
            detail="preference must be one of: best_match, cheapest, nearest, best_availability.",
        )

    avail_filter = availability_filter.strip().lower()
    if avail_filter not in VALID_AVAILABILITY_FILTERS:
        raise HTTPException(status_code=422, detail="availability_filter must be 'all', 'high', or 'moderate'.")

    sort_mode = sort_by.strip().lower()
    if sort_mode not in VALID_SORT_BY:
        raise HTTPException(status_code=422, detail="sort_by must be preference, distance, price, or availability.")

    # Geocode destination (or use explicit coordinates)
    try:
        geo = geocode_destination(resolved_destination, lat=resolved_lat, lng=resolved_lng)
    except InvalidDestinationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": str(exc),
                "errors": [{"field": "destination", "message": str(exc)}],
            },
        ) from exc

    lots = (
        db.query(ParkingLot)
        .filter(ParkingLot.is_active.is_(True))
        .order_by(ParkingLot.id.asc())
        .all()
    )
    ml_artifacts = ensure_models_loaded(db)
    user_profile = _load_user_recommendation_profile(db, user)

    floor_counts = dict(
        db.query(ParkingFloor.lot_id, func.count(ParkingFloor.id))
        .group_by(ParkingFloor.lot_id)
        .all()
    )
    zone_counts = dict(
        db.query(ParkingZone.lot_id, func.count(ParkingZone.id))
        .group_by(ParkingZone.lot_id)
        .all()
    )

    # Historical occupancy baseline for arrival weekday/hour across lots
    arr_dow = resolved_arrival.weekday()
    arr_hour = resolved_arrival.hour
    hist_dow_hour_map = {
        int(lid): round(float(avg_r), 4)
        for lid, avg_r in db.query(
            HistoricalOccupancy.lot_id, func.avg(HistoricalOccupancy.occupancy_rate)
        )
        .filter(
            HistoricalOccupancy.day_of_week == arr_dow,
            HistoricalOccupancy.hour == arr_hour,
        )
        .group_by(HistoricalOccupancy.lot_id)
        .all()
        if avg_r is not None
    }
    hist_hour_map = {
        int(lid): round(float(avg_r), 4)
        for lid, avg_r in db.query(
            HistoricalOccupancy.lot_id, func.avg(HistoricalOccupancy.occupancy_rate)
        )
        .filter(HistoricalOccupancy.hour == arr_hour)
        .group_by(HistoricalOccupancy.lot_id)
        .all()
        if avg_r is not None
    }

    # Active overlapping bookings per lot during the requested stay window
    dep_dt = resolved_arrival + timedelta(minutes=resolved_duration)
    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    overlap_rows = (
        db.query(Booking.lot_id, func.coalesce(func.sum(Booking.spaces_reserved), 0))
        .filter(
            Booking.start_time < dep_dt,
            Booking.end_time > resolved_arrival,
            or_(
                Booking.status.in_(("confirmed", "checked_in")),
                and_(
                    Booking.status == "held",
                    or_(Booking.hold_expires_at.is_(None), Booking.hold_expires_at > now_utc),
                ),
            ),
        )
        .group_by(Booking.lot_id)
        .all()
    )
    overlapping_reserved_map = {int(lid): int(cnt or 0) for lid, cnt in overlap_rows}

    mid_dt = resolved_arrival + timedelta(minutes=min(max(30, resolved_duration // 2), 120))

    excluded_vehicle_count = 0
    excluded_closed_count = 0
    excluded_availability_count = 0
    eligible_lots: list[dict] = []

    for lot in lots:
        if resolved_vehicle in {"car", "bike"} and lot.supported_vehicles not in {resolved_vehicle, "both"}:
            excluded_vehicle_count += 1
            continue

        is_open, _ = _is_lot_open_at(lot, resolved_arrival)
        if not is_open:
            excluded_closed_count += 1
            continue

        pred = predict_for_lot(db, lot, resolved_arrival, persist=False, artifacts=ml_artifacts)
        occ_slots = pred["predicted_occupied_slots"]
        free_slots = pred["predicted_free_slots"]
        occ_rate = pred["predicted_occupancy_rate"]
        avail_source = pred["availability_source"]
        data_label = pred["data_label"]
        latest_ts = datetime.fromisoformat(pred["last_updated"]) if pred["last_updated"] else None

        status = _availability_status(occ_rate)
        if avail_filter == "high" and status != "high":
            excluded_availability_count += 1
            continue
        if avail_filter == "moderate" and status not in {"high", "moderate"}:
            excluded_availability_count += 1
            continue

        mid_pred = predict_for_lot(db, lot, mid_dt, persist=False, artifacts=ml_artifacts)
        mid_occ_rate = mid_pred["predicted_occupancy_rate"]
        hist_avg_rate = hist_dow_hour_map.get(lot.id, hist_hour_map.get(lot.id))
        demand_level, occ_trend, demand_stability = _compute_demand_metrics(
            occ_rate, mid_occ_rate, hist_avg_rate, pred["confidence"]
        )

        distance_m = int(
            round(haversine_meters(geo["latitude"], geo["longitude"], lot.latitude, lot.longitude))
        )
        walking_min = max(1, int(round(distance_m / 78.0))) if distance_m > 0 else 1
        est_cost = round(float(lot.price_per_hour) * (resolved_duration / 60.0), 2)
        member_disc = user_profile["discount_pct"] if user_profile["authenticated"] else 0.0
        member_est_cost = (
            round(est_cost * (1.0 - member_disc / 100.0), 2)
            if user_profile["authenticated"]
            else None
        )
        closes_early = _closes_during_stay(lot, resolved_arrival, resolved_duration)

        bookable_cap = int(lot.bookable_capacity or 0)
        est_bookable_free = (
            max(0, bookable_cap - overlapping_reserved_map.get(lot.id, 0))
            if bookable_cap > 0
            else None
        )

        eligible_lots.append(
            {
                "id": lot.id,
                "name": lot.name,
                "address": lot.address,
                "area": lot.area,
                "lot_type": lot.lot_type,
                "latitude": lot.latitude,
                "longitude": lot.longitude,
                "capacity": lot.capacity,
                "bookable_capacity": bookable_cap,
                "estimated_bookable_free": est_bookable_free,
                "price_per_hour": lot.price_per_hour,
                "estimated_total_cost": est_cost,
                "member_discount_pct": member_disc,
                "member_estimated_total_cost": member_est_cost,
                "supported_vehicles": lot.supported_vehicles,
                "opening_time": lot.opening_time,
                "closing_time": lot.closing_time,
                "is_24_hours": lot.is_24_hours,
                "closes_before_departure": closes_early,
                "distance_m": distance_m,
                "estimated_walking_minutes": walking_min,
                "latest_occupied_slots": occ_slots,
                "latest_free_slots": free_slots,
                "latest_occupancy_rate": occ_rate,
                "mid_stay_occupancy_rate": mid_occ_rate,
                "historical_avg_occupancy_rate": hist_avg_rate,
                "demand_level": demand_level,
                "occupancy_trend": occ_trend,
                "_demand_stability_score": demand_stability,
                "availability_status": status,
                "availability_source": avail_source,
                "data_label": data_label,
                "latest_timestamp": latest_ts,
                "confidence": pred["confidence"],
                "lower_bound_free_slots": pred["lower_bound_free_slots"],
                "upper_bound_free_slots": pred["upper_bound_free_slots"],
                "high_uncertainty": pred["high_uncertainty"],
                "uncertainty_warning": pred["uncertainty_warning"],
                "floors_count": int(floor_counts.get(lot.id, 0) or 0),
                "zones_count": int(zone_counts.get(lot.id, 0) or 0),
            }
        )

    # 3. Distance filter with gradual radius expansion
    within_requested = [item for item in eligible_lots if item["distance_m"] <= resolved_walk]
    effective_radius = resolved_walk
    radius_expanded = False
    matched_lots = within_requested

    if not matched_lots and eligible_lots:
        expansion_steps = sorted(
            {
                s
                for s in [
                    int(round(resolved_walk * 1.5)),
                    int(round(resolved_walk * 2.0)),
                    resolved_walk + 1000,
                    3000,
                    5000,
                    10000,
                ]
                if s > resolved_walk
            }
        )
        for step_m in expansion_steps:
            candidates = [item for item in eligible_lots if item["distance_m"] <= step_m]
            if candidates:
                matched_lots = candidates
                effective_radius = step_m
                radius_expanded = True
                break

    recommendation_summary = None

    # 4. Compare, Score, Explain & Sort matched lots
    if matched_lots:
        eff_costs = [
            item["member_estimated_total_cost"]
            if item["member_estimated_total_cost"] is not None
            else item["estimated_total_cost"]
            for item in matched_lots
        ]
        median_cost = round(float(median(eff_costs)), 2)
        min_cost = min(eff_costs)
        max_cost = max(eff_costs) or 1.0
        min_dist = min(item["distance_m"] for item in matched_lots)
        max_dist = max(item["distance_m"] for item in matched_lots) or 1
        max_free = max((item["latest_free_slots"] or 0) for item in matched_lots)

        score_details_by_id: dict[int, dict] = {}
        for item in matched_lots:
            eff_cost = (
                item["member_estimated_total_cost"]
                if item["member_estimated_total_cost"] is not None
                else item["estimated_total_cost"]
            )
            item["price_vs_median_inr"] = round(eff_cost - median_cost, 2)
            item["price_delta_pct"] = (
                round(((eff_cost - median_cost) / median_cost) * 100.0, 1)
                if median_cost > 0
                else 0.0
            )
            item["distance_vs_nearest_m"] = item["distance_m"] - min_dist
            item["is_cheapest"] = abs(eff_cost - min_cost) < 0.01
            item["is_nearest"] = item["distance_m"] == min_dist
            item["is_highest_availability"] = (
                max_free > 0 and item["latest_free_slots"] == max_free
            )

            sdata = _compute_recommendation_scores(
                item,
                max_distance_m=max(effective_radius, max_dist),
                max_effective_cost=max_cost,
                max_free=max_free,
                preference=resolved_preference,
                user_profile=user_profile,
            )
            item["score"] = sdata["score"]
            score_details_by_id[item["id"]] = sdata

        top_lot = max(matched_lots, key=lambda x: (x["score"], -x["distance_m"], -x["id"]))
        best_val_lot = min(
            matched_lots,
            key=lambda x: (
                x["member_estimated_total_cost"]
                if x["member_estimated_total_cost"] is not None
                else x["estimated_total_cost"],
                x["distance_m"],
                x["id"],
            ),
        )
        nearest_lot = min(matched_lots, key=lambda x: (x["distance_m"], x["estimated_total_cost"], x["id"]))

        for item in matched_lots:
            sdata = score_details_by_id[item["id"]]
            badge, reasons = _build_reasons_and_badge(
                item,
                is_top_pick=(item["id"] == top_lot["id"]),
                user_profile=user_profile,
                median_cost=median_cost,
                visits=sdata["visits"],
                type_hits=sdata["type_hits"],
            )
            item["recommendation"] = {
                "overall_score_pct": sdata["overall_score_pct"],
                "availability_score": sdata["availability_score"],
                "distance_score": sdata["distance_score"],
                "price_score": sdata["price_score"],
                "demand_stability_score": sdata["demand_stability_score"],
                "personalization_score": sdata["personalization_score"],
                "badge": badge,
                "reasons": reasons,
            }
            item.pop("_demand_stability_score", None)

        effective_sort = sort_mode
        if effective_sort == "preference":
            if resolved_preference == "nearest":
                effective_sort = "distance"
            elif resolved_preference == "cheapest":
                effective_sort = "price"
            elif resolved_preference == "best_availability":
                effective_sort = "availability"

        if effective_sort == "distance":
            matched_lots.sort(key=lambda x: (x["distance_m"], x["estimated_total_cost"], x["id"]))
        elif effective_sort == "price":
            matched_lots.sort(
                key=lambda x: (
                    x["member_estimated_total_cost"]
                    if x["member_estimated_total_cost"] is not None
                    else x["estimated_total_cost"],
                    x["distance_m"],
                    x["id"],
                )
            )
        elif effective_sort == "availability":
            matched_lots.sort(
                key=lambda x: (
                    -(x["latest_free_slots"] if x["latest_free_slots"] is not None else -1),
                    x["distance_m"],
                    x["id"],
                )
            )
        else:
            matched_lots.sort(key=lambda x: (-x["score"], x["distance_m"], x["id"]))

        pers_active = bool(user_profile["authenticated"] and (user_profile["has_history"] or user_profile["discount_pct"] > 0))
        tier_msg = (
            f" ({user_profile['tier_label']} {user_profile['discount_pct']:g}% discount applied)"
            if user_profile["authenticated"] and user_profile["discount_pct"] > 0
            else ""
        )
        recommendation_summary = {
            "personalized_for_user": pers_active,
            "driver_tier": user_profile["tier"],
            "member_discount_pct": user_profile["discount_pct"],
            "median_estimated_cost_inr": median_cost,
            "top_recommended_lot_id": top_lot["id"],
            "top_recommended_lot_name": top_lot["name"],
            "best_value_lot_id": best_val_lot["id"],
            "best_value_lot_name": best_val_lot["name"],
            "nearest_lot_id": nearest_lot["id"],
            "nearest_lot_name": nearest_lot["name"],
            "summary_text": (
                f"Top AI Pick: {top_lot['name']} ({score_details_by_id[top_lot['id']]['overall_score_pct']:.0f}% match). "
                f"Area median stay cost is Rs {median_cost:.0f}{tier_msg}."
            ),
        }

    if not matched_lots:
        message = (
            f"No compatible parking lots are open at {resolved_arrival.strftime('%H:%M')} "
            f"for {resolved_vehicle.upper()} in Greater Noida."
        )
    elif radius_expanded:
        message = (
            f"No eligible parking found within {resolved_walk} m. "
            f"Expanded search radius to {effective_radius:,} m and found {len(matched_lots)} lot(s)."
        )
    else:
        message = (
            f"Found {len(matched_lots)} eligible parking lot(s) within {effective_radius:,} m "
            f"of {geo['display_name']}."
        )

    return {
        "search_id": search_id,
        "query": {
            "destination": geo["query"],
            "arrival_time": resolved_arrival.isoformat(),
            "vehicle_type": resolved_vehicle,
            "duration_minutes": resolved_duration,
            "max_walking_distance_m": resolved_walk,
            "preference": resolved_preference,
            "availability_filter": avail_filter,
            "sort_by": sort_mode,
        },
        "geocoding": geo,
        "radius_expanded": radius_expanded,
        "requested_radius_m": resolved_walk,
        "effective_radius_m": effective_radius,
        "total_results": len(matched_lots),
        "excluded_closed_count": excluded_closed_count,
        "excluded_vehicle_count": excluded_vehicle_count,
        "excluded_availability_count": excluded_availability_count,
        "message": message,
        "recommendation_summary": recommendation_summary,
        "results": matched_lots,
    }
