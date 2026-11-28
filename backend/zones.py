from datetime import datetime, timedelta, timezone
import json
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.database import DB_ENGINE_NAME, run_atomic_tx
from backend.ml import predict_for_zone, summarize_zone_demand_insights
from backend.models import (
    Booking,
    ParkingFloor,
    ParkingLot,
    ParkingZone,
    User,
    ZoneHistoricalOccupancy,
)
from backend.schemas import (
    FacilityEntranceItem,
    FacilityEntrancesUpdateRequest,
    LotZonesExplorerResponse,
    ParkingFloorCreate,
    ParkingFloorDetailResponse,
    ParkingFloorUpdate,
    ParkingZoneCreate,
    ParkingZoneDetailResponse,
    ParkingZoneUpdate,
    ZoneAiInsightsSummary,
    ZoneAvailabilityToggleRequest,
    ZoneForecastInfo,
    ZoneTelemetryIngestRequest,
)

ACTIVE_CAPACITY_STATUSES = ("held", "confirmed", "checked_in")
VALID_AVAILABILITY_STATUSES = {"available", "temporarily_unavailable", "maintenance"}


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def parse_lot_entrances(lot: ParkingLot) -> list[FacilityEntranceItem]:
    raw = getattr(lot, "entrances_json", None)
    if not raw:
        return []
    try:
        data = json.loads(raw)
        if not isinstance(data, list):
            return []
        items: list[FacilityEntranceItem] = []
        for entry in data:
            if isinstance(entry, dict) and entry.get("name"):
                items.append(
                    FacilityEntranceItem(
                        name=str(entry["name"])[:100],
                        gate_type=entry.get("gate_type") if entry.get("gate_type") in {"entry", "exit", "entry_exit"} else "entry_exit",
                        notes=str(entry["notes"])[:200] if entry.get("notes") else None,
                    )
                )
        return items
    except Exception:
        return []


def dump_lot_entrances(entrances: list[FacilityEntranceItem]) -> str:
    return json.dumps(
        [
            {
                "name": e.name.strip(),
                "gate_type": e.gate_type,
                "notes": e.notes.strip() if e.notes else None,
            }
            for e in entrances
        ]
    )


def _hhmm_to_minutes(hhmm: str) -> int:
    parts = hhmm.strip().split(":")
    return int(parts[0]) * 60 + int(parts[1])


def effective_zone_hours(lot: ParkingLot, zone: ParkingZone) -> tuple[str, str, bool]:
    if zone.is_24_hours is True:
        return "00:00", "24:00", True
    if zone.opening_time and zone.closing_time:
        return zone.opening_time, zone.closing_time, bool(zone.is_24_hours) if zone.is_24_hours is not None else False
    if zone.is_24_hours is False and lot.is_24_hours:
        return lot.opening_time, lot.closing_time, False
    return lot.opening_time, lot.closing_time, bool(lot.is_24_hours)


def is_zone_window_within_operating_hours(
    lot: ParkingLot,
    zone: ParkingZone,
    start_dt: datetime,
    end_dt: datetime,
) -> tuple[bool, Optional[str]]:
    open_t, close_t, is_24h = effective_zone_hours(lot, zone)
    if is_24h:
        return True, None

    open_m = _hhmm_to_minutes(open_t)
    close_m = _hhmm_to_minutes(close_t)
    if close_m <= open_m:
        return True, None

    same_day = start_dt.date() == end_dt.date()
    midnight_end = (
        end_dt.date() == start_dt.date() + timedelta(days=1)
        and end_dt.hour == 0
        and end_dt.minute == 0
    )
    if not same_day and not (midnight_end and close_m == 1440):
        return (
            False,
            f"Zone {zone.name} operates {open_t}–{close_t} and does not support overnight stays.",
        )

    arr_m = start_dt.hour * 60 + start_dt.minute
    dep_m = 1440 if midnight_end else (end_dt.hour * 60 + end_dt.minute)
    if arr_m < open_m or dep_m > close_m:
        return (
            False,
            f"Requested window falls outside zone {zone.name} operating hours ({open_t}–{close_t}).",
        )
    return True, None


def sweep_line_max_overlap(
    bookings: list[Booking],
    start_dt: Optional[datetime],
    end_dt: Optional[datetime],
    now_utc: datetime,
) -> tuple[int, int]:
    """Return (max_overlapping_spaces, counted_bookings_count) over [start_dt, end_dt] or unbounded future."""
    events: list[tuple[datetime, int]] = []
    counted = 0
    for item in bookings:
        if item.status not in ACTIVE_CAPACITY_STATUSES:
            continue
        if item.status == "held" and (item.hold_expires_at is None or item.hold_expires_at <= now_utc):
            continue
        clip_start = max(item.start_time, start_dt) if start_dt is not None else item.start_time
        clip_end = min(item.end_time, end_dt) if end_dt is not None else item.end_time
        if clip_start < clip_end:
            counted += 1
            events.append((clip_start, int(item.spaces_reserved)))
            events.append((clip_end, -int(item.spaces_reserved)))

    events.sort(key=lambda pair: (pair[0], pair[1]))
    active = 0
    peak = 0
    for _ts, delta in events:
        active += delta
        if active > peak:
            peak = active
    return peak, counted


def compute_zone_window_capacity(
    db: Session,
    zone: ParkingZone,
    start_dt: datetime,
    end_dt: datetime,
    *,
    now_utc: Optional[datetime] = None,
) -> dict:
    current_utc = now_utc or _utc_now_naive()
    overlapping = (
        db.query(Booking)
        .filter(
            Booking.zone_id == zone.id,
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.start_time < end_dt,
            Booking.end_time > start_dt,
        )
        .all()
    )
    peak, counted = sweep_line_max_overlap(overlapping, start_dt, end_dt, current_utc)
    cap = max(0, int(zone.bookable_capacity or 0))
    return {
        "bookable_capacity": cap,
        "max_overlapping_reserved": peak,
        "available_bookable_spaces": max(0, cap - peak),
        "overlapping_active_bookings": counted,
    }


def compute_zone_peak_reserved_from_now(
    db: Session,
    zone_id: int,
    *,
    now_utc: Optional[datetime] = None,
) -> int:
    current_utc = now_utc or _utc_now_naive()
    horizon_floor = datetime.now() - timedelta(hours=1)
    rows = (
        db.query(Booking)
        .filter(
            Booking.zone_id == zone_id,
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.end_time > horizon_floor,
        )
        .all()
    )
    peak, _ = sweep_line_max_overlap(rows, None, None, current_utc)
    return peak


def compute_lot_peak_reserved_from_now(
    db: Session,
    lot_id: int,
    *,
    now_utc: Optional[datetime] = None,
) -> int:
    current_utc = now_utc or _utc_now_naive()
    horizon_floor = datetime.now() - timedelta(hours=1)
    rows = (
        db.query(Booking)
        .filter(
            Booking.lot_id == lot_id,
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.end_time > horizon_floor,
        )
        .all()
    )
    peak, _ = sweep_line_max_overlap(rows, None, None, current_utc)
    return peak


def check_lot_capacity_reduction_allowed(
    db: Session,
    lot: ParkingLot,
    new_capacity: int,
    new_bookable_capacity: int,
) -> None:
    zones = db.query(ParkingZone).filter(ParkingZone.lot_id == lot.id).all()
    if zones:
        sum_total = sum(int(z.total_capacity) for z in zones)
        sum_bookable = sum(int(z.bookable_capacity) for z in zones)
        if new_capacity < sum_total:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot reduce facility total capacity to {new_capacity} because existing zones "
                    f"allocate {sum_total} spaces. Reduce zone capacities first."
                ),
            )
        if new_bookable_capacity < sum_bookable:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot reduce facility bookable capacity to {new_bookable_capacity} because existing zones "
                    f"allocate {sum_bookable} bookable spaces. Reduce zone bookable capacities first."
                ),
            )

    peak_reserved = compute_lot_peak_reserved_from_now(db, lot.id)
    if new_bookable_capacity < peak_reserved:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Cannot reduce bookable capacity to {new_bookable_capacity}; there are {peak_reserved} "
                f"peak overlapping active reservations scheduled."
            ),
        )


def _score_eligible_zones(
    candidates: list[dict],
    *,
    preference: str,
    entrance: Optional[str],
) -> None:
    if not candidates:
        return
    max_avail = max((c["available_bookable_spaces"] for c in candidates), default=1) or 1
    prices = [c["effective_price_per_hour"] for c in candidates]
    min_price = min(prices)
    max_price = max(prices)
    price_span = max(1.0, max_price - min_price)

    walks = [c["effective_walk_m"] for c in candidates]
    min_walk = min(walks)
    max_walk = max(walks)
    walk_span = max(1.0, float(max_walk - min_walk))

    norm_entrance = (entrance or "").strip().lower()

    for c in candidates:
        avail_norm = c["available_bookable_spaces"] / max_avail
        price_norm = 1.0 - ((c["effective_price_per_hour"] - min_price) / price_span) if max_price > min_price else 1.0
        walk_norm = 1.0 - ((c["effective_walk_m"] - min_walk) / walk_span) if max_walk > min_walk else 1.0
        pred_rate = c["forecast"]["predicted_occupancy_rate"]
        ai_free_norm = (1.0 - pred_rate) if pred_rate is not None else 0.5

        if preference == "cheapest":
            score = 0.55 * price_norm + 0.25 * avail_norm + 0.15 * walk_norm + 0.05 * ai_free_norm
        elif preference == "nearest":
            score = 0.55 * walk_norm + 0.25 * avail_norm + 0.15 * price_norm + 0.05 * ai_free_norm
        elif preference == "best_availability":
            score = 0.60 * avail_norm + 0.15 * ai_free_norm + 0.15 * walk_norm + 0.10 * price_norm
        else:
            score = 0.40 * avail_norm + 0.25 * walk_norm + 0.20 * price_norm + 0.15 * ai_free_norm

        if norm_entrance and c.get("entrance_name") and norm_entrance in c["entrance_name"].lower():
            score += 0.12

        reasons: list[str] = [f"{c['available_bookable_spaces']} confirmed bookable spaces"]
        if c["walking_distance_m"] is not None:
            gate_txt = f" via {c['entrance_name']}" if c.get("entrance_name") else ""
            reasons.append(f"{c['walking_distance_m']}m walk{gate_txt}")
        elif c.get("entrance_name"):
            reasons.append(f"Near {c['entrance_name']}")
        if c["price_per_hour_override"] is not None:
            reasons.append(f"₹{c['effective_price_per_hour']:.0f}/hr zone rate")
        if pred_rate is not None:
            reasons.append(f"AI forecast {round(pred_rate * 100)}% occupied")

        c["recommendation_score"] = round(score, 4)
        c["recommendation_reasons"] = reasons

    candidates.sort(
        key=lambda c: (
            -c["recommendation_score"],
            -c["available_bookable_spaces"],
            c["effective_price_per_hour"],
            c["effective_walk_m"],
            c["id"],
        )
    )


def evaluate_facility_zones(
    db: Session,
    lot: ParkingLot,
    *,
    start_dt: Optional[datetime] = None,
    end_dt: Optional[datetime] = None,
    vehicle_type: str = "car",
    spaces: int = 1,
    preference: str = "best_match",
    entrance: Optional[str] = None,
    now_utc: Optional[datetime] = None,
) -> dict:
    current_utc = now_utc or _utc_now_naive()
    floors = (
        db.query(ParkingFloor)
        .filter(ParkingFloor.lot_id == lot.id)
        .order_by(ParkingFloor.level_order.asc(), ParkingFloor.id.asc())
        .all()
    )
    zones = (
        db.query(ParkingZone)
        .filter(ParkingZone.lot_id == lot.id)
        .order_by(ParkingZone.id.asc())
        .all()
    )

    if start_dt is not None and end_dt is not None:
        win_start, win_end = start_dt, end_dt
    else:
        win_start = datetime.now()
        win_end = win_start + timedelta(hours=2)

    bookings = (
        db.query(Booking)
        .filter(
            Booking.lot_id == lot.id,
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.start_time < win_end,
            Booking.end_time > win_start,
        )
        .all()
    )
    bookings_by_zone: dict[int, list[Booking]] = {}
    for b in bookings:
        if b.zone_id is not None:
            bookings_by_zone.setdefault(b.zone_id, []).append(b)

    lot_peak_reserved, _ = sweep_line_max_overlap(bookings, win_start, win_end, current_utc)
    lot_available_pool = max(0, int(lot.bookable_capacity or 0) - lot_peak_reserved)

    zones_by_floor: dict[int, list[ParkingZone]] = {}
    for z in zones:
        zones_by_floor.setdefault(z.floor_id, []).append(z)

    eligible_zone_dicts: list[dict] = []
    floor_rows: list[dict] = []
    norm_vehicle = (vehicle_type or "car").strip().lower()

    for fl in floors:
        fl_zones = zones_by_floor.get(fl.id, [])
        zone_dicts: list[dict] = []
        fl_total_cap = 0
        fl_bookable_cap = 0
        fl_active_res = 0
        fl_avail_sum = 0

        for z in fl_zones:
            z_bookings = bookings_by_zone.get(z.id, [])
            z_peak, z_counted = sweep_line_max_overlap(z_bookings, win_start, win_end, current_utc)
            z_avail_raw = max(0, int(z.bookable_capacity or 0) - z_peak)
            # Facility bookable ceiling cannot be exceeded by any zone
            z_avail_effective = min(z_avail_raw, lot_available_pool)

            open_t, close_t, is_24h = effective_zone_hours(lot, z)
            eff_price = float(z.price_per_hour_override) if z.price_per_hour_override is not None else float(lot.price_per_hour)

            ineligible_reason: Optional[str] = None
            if not lot.is_active:
                ineligible_reason = "Facility is currently paused."
            elif not fl.is_active:
                ineligible_reason = f"Floor {fl.name} is inactive."
            elif not z.is_active:
                ineligible_reason = f"Zone {z.name} is inactive."
            elif z.availability_status != "available":
                ineligible_reason = f"Zone {z.name} is marked {z.availability_status.replace('_', ' ')}."
            elif norm_vehicle in {"car", "bike"} and z.supported_vehicles not in {norm_vehicle, "both"}:
                ineligible_reason = f"Zone supports {z.supported_vehicles} only."
            else:
                hours_ok, hours_msg = is_zone_window_within_operating_hours(lot, z, win_start, win_end)
                if not hours_ok:
                    ineligible_reason = hours_msg
                elif z_avail_effective < spaces:
                    ineligible_reason = (
                        f"Only {z_avail_effective} space(s) available in this window ({spaces} requested)."
                    )

            forecast = predict_for_zone(db, lot, fl, z, win_start)
            eff_walk = (
                int(z.walking_distance_m)
                if z.walking_distance_m is not None
                else (abs(int(fl.level_order)) * 25 + 35)
            )

            z_dict = {
                "id": z.id,
                "lot_id": z.lot_id,
                "floor_id": z.floor_id,
                "floor_name": fl.name,
                "name": z.name,
                "zone_code": z.zone_code,
                "total_capacity": int(z.total_capacity),
                "bookable_capacity": int(z.bookable_capacity),
                "supported_vehicles": z.supported_vehicles,
                "price_per_hour_override": z.price_per_hour_override,
                "effective_price_per_hour": round(eff_price, 2),
                "is_active": bool(z.is_active),
                "availability_status": z.availability_status,
                "entrance_name": z.entrance_name or fl.entrance_gate,
                "exit_name": z.exit_name,
                "walking_distance_m": z.walking_distance_m,
                "effective_walk_m": eff_walk,
                "opening_time": z.opening_time,
                "closing_time": z.closing_time,
                "is_24_hours": z.is_24_hours,
                "effective_opening_time": open_t,
                "effective_closing_time": close_t,
                "effective_is_24_hours": is_24h,
                "sensor_external_id": z.sensor_external_id,
                "pms_zone_code": z.pms_zone_code,
                "active_reservations_count": z_counted,
                "reserved_spaces_now_or_window": z_peak,
                "available_bookable_spaces": z_avail_effective if (fl.is_active and z.is_active and z.availability_status == "available") else 0,
                "raw_available_bookable_spaces": z_avail_effective,
                "is_eligible_for_request": ineligible_reason is None,
                "ineligible_reason": ineligible_reason,
                "is_recommended": False,
                "recommendation_score": None,
                "recommendation_reasons": [],
                "forecast": forecast,
                "created_at": z.created_at,
                "updated_at": z.updated_at,
            }
            if z_dict["is_eligible_for_request"]:
                eligible_zone_dicts.append(z_dict)

            fl_total_cap += int(z.total_capacity)
            fl_bookable_cap += int(z.bookable_capacity)
            fl_active_res += z_counted
            if fl.is_active and z.is_active and z.availability_status == "available":
                fl_avail_sum += z_avail_effective
            zone_dicts.append(z_dict)

        fl_rates = [
            zd["forecast"]["predicted_occupancy_rate"]
            for zd in zone_dicts
            if zd["forecast"]["predicted_occupancy_rate"] is not None
        ]
        fl_pred_rate = round(sum(fl_rates) / len(fl_rates), 4) if fl_rates else None
        fl_pred_src = (
            zone_dicts[0]["forecast"]["availability_source"]
            if fl_rates and zone_dicts
            else "Unknown"
        )

        floor_rows.append(
            {
                "id": fl.id,
                "lot_id": fl.lot_id,
                "name": fl.name,
                "floor_code": fl.floor_code,
                "level_order": int(fl.level_order),
                "description": fl.description,
                "entrance_gate": fl.entrance_gate,
                "is_active": bool(fl.is_active),
                "total_capacity": fl_total_cap,
                "bookable_capacity": fl_bookable_cap,
                "active_reservations_count": fl_active_res,
                "available_bookable_spaces": min(fl_avail_sum, lot_available_pool) if fl.is_active else 0,
                "predicted_occupancy_rate": fl_pred_rate,
                "prediction_source": fl_pred_src if fl_pred_rate is not None else "Unknown",
                "zones": zone_dicts,
                "created_at": fl.created_at,
                "updated_at": fl.updated_at,
            }
        )

    _score_eligible_zones(eligible_zone_dicts, preference=preference, entrance=entrance)
    recommended = eligible_zone_dicts[0] if eligible_zone_dicts else None
    if recommended is not None:
        recommended["is_recommended"] = True

    ai_insights = summarize_zone_demand_insights(db, lot, floor_rows, win_start)

    allocated_total = sum(int(z.total_capacity) for z in zones)
    allocated_bookable = sum(int(z.bookable_capacity) for z in zones)
    active_zones_count = sum(
        1 for z in zones if z.is_active and z.availability_status == "available"
    )

    return {
        "lot_id": lot.id,
        "lot_name": lot.name,
        "has_floors_zones": len(zones) > 0,
        "total_floors": len(floors),
        "total_zones": len(zones),
        "active_zones": active_zones_count,
        "facility_capacity": int(lot.capacity),
        "facility_bookable_capacity": int(lot.bookable_capacity),
        "allocated_total_capacity": allocated_total,
        "allocated_bookable_capacity": allocated_bookable,
        "unallocated_total_capacity": max(0, int(lot.capacity) - allocated_total),
        "unallocated_bookable_capacity": max(0, int(lot.bookable_capacity) - allocated_bookable),
        "entrances": parse_lot_entrances(lot),
        "recommended_floor_id": recommended["floor_id"] if recommended else None,
        "recommended_zone_id": recommended["id"] if recommended else None,
        "recommended_zone_name": recommended["name"] if recommended else None,
        "recommended_floor_name": recommended["floor_name"] if recommended else None,
        "recommendation_reasons": recommended["recommendation_reasons"] if recommended else [],
        "ai_insights": ai_insights,
        "floors": floor_rows,
        "ranked_eligible_zones": eligible_zone_dicts,
    }


def serialize_explorer_response(evaluated: dict) -> LotZonesExplorerResponse:
    floors_out: list[ParkingFloorDetailResponse] = []
    for fl in evaluated["floors"]:
        zones_out = [
            ParkingZoneDetailResponse(
                id=z["id"],
                lot_id=z["lot_id"],
                floor_id=z["floor_id"],
                floor_name=z["floor_name"],
                name=z["name"],
                zone_code=z["zone_code"],
                total_capacity=z["total_capacity"],
                bookable_capacity=z["bookable_capacity"],
                supported_vehicles=z["supported_vehicles"],
                price_per_hour_override=z["price_per_hour_override"],
                effective_price_per_hour=z["effective_price_per_hour"],
                is_active=z["is_active"],
                availability_status=z["availability_status"],
                entrance_name=z["entrance_name"],
                exit_name=z["exit_name"],
                walking_distance_m=z["walking_distance_m"],
                opening_time=z["opening_time"],
                closing_time=z["closing_time"],
                is_24_hours=z["is_24_hours"],
                effective_opening_time=z["effective_opening_time"],
                effective_closing_time=z["effective_closing_time"],
                effective_is_24_hours=z["effective_is_24_hours"],
                sensor_external_id=z["sensor_external_id"],
                pms_zone_code=z["pms_zone_code"],
                active_reservations_count=z["active_reservations_count"],
                reserved_spaces_now_or_window=z["reserved_spaces_now_or_window"],
                available_bookable_spaces=z["available_bookable_spaces"],
                is_eligible_for_request=z["is_eligible_for_request"],
                ineligible_reason=z["ineligible_reason"],
                is_recommended=z["is_recommended"],
                recommendation_score=z["recommendation_score"],
                recommendation_reasons=z["recommendation_reasons"],
                forecast=ZoneForecastInfo(**z["forecast"]),
                created_at=z["created_at"],
                updated_at=z["updated_at"],
            )
            for z in fl["zones"]
        ]
        floors_out.append(
            ParkingFloorDetailResponse(
                id=fl["id"],
                lot_id=fl["lot_id"],
                name=fl["name"],
                floor_code=fl["floor_code"],
                level_order=fl["level_order"],
                description=fl["description"],
                entrance_gate=fl["entrance_gate"],
                is_active=fl["is_active"],
                total_capacity=fl["total_capacity"],
                bookable_capacity=fl["bookable_capacity"],
                active_reservations_count=fl["active_reservations_count"],
                available_bookable_spaces=fl["available_bookable_spaces"],
                predicted_occupancy_rate=fl["predicted_occupancy_rate"],
                prediction_source=fl["prediction_source"],
                zones=zones_out,
                created_at=fl["created_at"],
                updated_at=fl["updated_at"],
            )
        )

    return LotZonesExplorerResponse(
        lot_id=evaluated["lot_id"],
        lot_name=evaluated["lot_name"],
        has_floors_zones=evaluated["has_floors_zones"],
        total_floors=evaluated["total_floors"],
        total_zones=evaluated["total_zones"],
        active_zones=evaluated["active_zones"],
        facility_capacity=evaluated["facility_capacity"],
        facility_bookable_capacity=evaluated["facility_bookable_capacity"],
        allocated_total_capacity=evaluated["allocated_total_capacity"],
        allocated_bookable_capacity=evaluated["allocated_bookable_capacity"],
        unallocated_total_capacity=evaluated["unallocated_total_capacity"],
        unallocated_bookable_capacity=evaluated["unallocated_bookable_capacity"],
        entrances=evaluated["entrances"],
        recommended_floor_id=evaluated["recommended_floor_id"],
        recommended_zone_id=evaluated["recommended_zone_id"],
        recommended_zone_name=evaluated["recommended_zone_name"],
        recommended_floor_name=evaluated["recommended_floor_name"],
        recommendation_reasons=evaluated["recommendation_reasons"],
        ai_insights=ZoneAiInsightsSummary(**evaluated["ai_insights"]),
        floors=floors_out,
    )


def _get_owned_lot(db: Session, lot_id: int, owner_id: int) -> ParkingLot:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
    if lot.owner_id != owner_id:
        raise HTTPException(status_code=403, detail="You do not have permission to manage this parking facility.")
    return lot


def _get_owned_floor(db: Session, floor_id: int, owner_id: int) -> tuple[ParkingFloor, ParkingLot]:
    floor = db.query(ParkingFloor).filter(ParkingFloor.id == floor_id).first()
    if not floor:
        raise HTTPException(status_code=404, detail=f"Parking floor #{floor_id} was not found.")
    lot = _get_owned_lot(db, floor.lot_id, owner_id)
    return floor, lot


def _get_owned_zone(db: Session, zone_id: int, owner_id: int) -> tuple[ParkingZone, ParkingFloor, ParkingLot]:
    zone = db.query(ParkingZone).filter(ParkingZone.id == zone_id).first()
    if not zone:
        raise HTTPException(status_code=404, detail=f"Parking zone #{zone_id} was not found.")
    floor = db.query(ParkingFloor).filter(ParkingFloor.id == zone.floor_id).first()
    if not floor:
        raise HTTPException(status_code=404, detail=f"Parent floor for zone #{zone_id} was not found.")
    lot = _get_owned_lot(db, zone.lot_id, owner_id)
    return zone, floor, lot


def get_owner_facility_structure(db: Session, owner: User, lot_id: int) -> LotZonesExplorerResponse:
    lot = _get_owned_lot(db, lot_id, owner.id)
    evaluated = evaluate_facility_zones(db, lot)
    return serialize_explorer_response(evaluated)


def update_owner_facility_entrances(
    owner: User,
    lot_id: int,
    payload: FacilityEntrancesUpdateRequest,
) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        lot = _get_owned_lot(tx_db, lot_id, owner.id)
        lot.entrances_json = dump_lot_entrances(payload.entrances)
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def create_owner_floor(owner: User, lot_id: int, payload: ParkingFloorCreate) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        lot = _get_owned_lot(tx_db, lot_id, owner.id)
        dup = (
            tx_db.query(ParkingFloor)
            .filter(
                ParkingFloor.lot_id == lot.id,
                func.lower(ParkingFloor.name) == payload.name.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"A floor named '{payload.name}' already exists in {lot.name}.",
            )
        now = _utc_now_naive()
        floor = ParkingFloor(
            lot_id=lot.id,
            name=payload.name,
            floor_code=payload.floor_code.strip().upper() if payload.floor_code else None,
            level_order=payload.level_order,
            description=payload.description.strip() if payload.description else None,
            entrance_gate=payload.entrance_gate.strip() if payload.entrance_gate else None,
            is_active=payload.is_active,
            created_at=now,
            updated_at=now,
        )
        tx_db.add(floor)
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def update_owner_floor(owner: User, floor_id: int, payload: ParkingFloorUpdate) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        floor, lot = _get_owned_floor(tx_db, floor_id, owner.id)
        dup = (
            tx_db.query(ParkingFloor)
            .filter(
                ParkingFloor.lot_id == lot.id,
                ParkingFloor.id != floor.id,
                func.lower(ParkingFloor.name) == payload.name.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Another floor named '{payload.name}' already exists in {lot.name}.",
            )
        floor.name = payload.name
        floor.floor_code = payload.floor_code.strip().upper() if payload.floor_code else None
        floor.level_order = payload.level_order
        floor.description = payload.description.strip() if payload.description else None
        floor.entrance_gate = payload.entrance_gate.strip() if payload.entrance_gate else None
        floor.is_active = payload.is_active
        floor.updated_at = _utc_now_naive()
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def delete_owner_floor(owner: User, floor_id: int) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        floor, lot = _get_owned_floor(tx_db, floor_id, owner.id)
        now_utc = _utc_now_naive()
        # Expire stale holds on this lot first so expired holds do not falsely block deletion
        stale_holds = (
            tx_db.query(Booking)
            .filter(
                Booking.lot_id == lot.id,
                Booking.status == "held",
                Booking.hold_expires_at.isnot(None),
                Booking.hold_expires_at <= now_utc,
            )
            .all()
        )
        for sh in stale_holds:
            sh.status = "expired"
            sh.updated_at = now_utc

        zone_ids = [z.id for z in tx_db.query(ParkingZone.id).filter(ParkingZone.floor_id == floor.id).all()]
        active_query = tx_db.query(Booking).filter(
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            (Booking.floor_id == floor.id) | (Booking.zone_id.in_(zone_ids) if zone_ids else False),
        )
        active_booking = active_query.first()
        if active_booking:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot delete floor '{floor.name}' because active or upcoming booking "
                    f"{active_booking.booking_reference} ({active_booking.status}) references it."
                ),
            )

        tx_db.delete(floor)
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def _validate_zone_capacity_sums(
    tx_db: Session,
    lot: ParkingLot,
    new_zone_total: int,
    new_zone_bookable: int,
    *,
    exclude_zone_id: Optional[int] = None,
) -> None:
    q = tx_db.query(ParkingZone).filter(ParkingZone.lot_id == lot.id)
    if exclude_zone_id is not None:
        q = q.filter(ParkingZone.id != exclude_zone_id)
    other_zones = q.all()
    other_total = sum(int(z.total_capacity) for z in other_zones)
    other_bookable = sum(int(z.bookable_capacity) for z in other_zones)

    remaining_total = max(0, int(lot.capacity) - other_total)
    remaining_bookable = max(0, int(lot.bookable_capacity) - other_bookable)

    if other_total + new_zone_total > int(lot.capacity):
        raise HTTPException(
            status_code=422,
            detail=(
                f"Zone total capacities ({other_total + new_zone_total}) exceed facility capacity ({lot.capacity}). "
                f"Unallocated remaining total capacity: {remaining_total} spaces."
            ),
        )
    if other_bookable + new_zone_bookable > int(lot.bookable_capacity):
        raise HTTPException(
            status_code=422,
            detail=(
                f"Zone bookable capacities ({other_bookable + new_zone_bookable}) exceed facility bookable capacity ({lot.bookable_capacity}). "
                f"Unallocated remaining bookable capacity: {remaining_bookable} spaces."
            ),
        )


def create_owner_zone(owner: User, floor_id: int, payload: ParkingZoneCreate) -> LotZonesExplorerResponse:
    try:
        payload.validate_business_rules()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        floor, lot = _get_owned_floor(tx_db, floor_id, owner.id)
        dup = (
            tx_db.query(ParkingZone)
            .filter(
                ParkingZone.floor_id == floor.id,
                func.lower(ParkingZone.name) == payload.name.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"A zone named '{payload.name}' already exists on floor '{floor.name}'.",
            )
        _validate_zone_capacity_sums(tx_db, lot, payload.total_capacity, payload.bookable_capacity)
        now = _utc_now_naive()
        zone = ParkingZone(
            lot_id=lot.id,
            floor_id=floor.id,
            name=payload.name,
            zone_code=payload.zone_code.strip().upper() if payload.zone_code else None,
            total_capacity=payload.total_capacity,
            bookable_capacity=payload.bookable_capacity,
            supported_vehicles=payload.supported_vehicles,
            price_per_hour_override=round(float(payload.price_per_hour_override), 2)
            if payload.price_per_hour_override is not None
            else None,
            is_active=payload.is_active,
            availability_status=payload.availability_status,
            entrance_name=payload.entrance_name.strip() if payload.entrance_name else None,
            exit_name=payload.exit_name.strip() if payload.exit_name else None,
            walking_distance_m=payload.walking_distance_m,
            opening_time=payload.opening_time,
            closing_time=payload.closing_time,
            is_24_hours=payload.is_24_hours,
            sensor_external_id=payload.sensor_external_id.strip() if payload.sensor_external_id else None,
            pms_zone_code=payload.pms_zone_code.strip() if payload.pms_zone_code else None,
            created_at=now,
            updated_at=now,
        )
        tx_db.add(zone)
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def update_owner_zone(owner: User, zone_id: int, payload: ParkingZoneUpdate) -> LotZonesExplorerResponse:
    try:
        payload.validate_business_rules()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        zone, floor, lot = _get_owned_zone(tx_db, zone_id, owner.id)
        if DB_ENGINE_NAME != "sqlite":
            zone = tx_db.query(ParkingZone).filter(ParkingZone.id == zone_id).with_for_update().first()
        dup = (
            tx_db.query(ParkingZone)
            .filter(
                ParkingZone.floor_id == floor.id,
                ParkingZone.id != zone.id,
                func.lower(ParkingZone.name) == payload.name.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Another zone named '{payload.name}' already exists on floor '{floor.name}'.",
            )

        _validate_zone_capacity_sums(
            tx_db,
            lot,
            payload.total_capacity,
            payload.bookable_capacity,
            exclude_zone_id=zone.id,
        )

        peak_reserved = compute_zone_peak_reserved_from_now(tx_db, zone.id)
        if payload.bookable_capacity < peak_reserved:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot reduce zone '{zone.name}' bookable capacity to {payload.bookable_capacity}; "
                    f"there are {peak_reserved} peak overlapping active/confirmed reservations."
                ),
            )

        zone.name = payload.name
        zone.zone_code = payload.zone_code.strip().upper() if payload.zone_code else None
        zone.total_capacity = payload.total_capacity
        zone.bookable_capacity = payload.bookable_capacity
        zone.supported_vehicles = payload.supported_vehicles
        zone.price_per_hour_override = (
            round(float(payload.price_per_hour_override), 2)
            if payload.price_per_hour_override is not None
            else None
        )
        zone.is_active = payload.is_active
        zone.availability_status = payload.availability_status
        zone.entrance_name = payload.entrance_name.strip() if payload.entrance_name else None
        zone.exit_name = payload.exit_name.strip() if payload.exit_name else None
        zone.walking_distance_m = payload.walking_distance_m
        zone.opening_time = payload.opening_time
        zone.closing_time = payload.closing_time
        zone.is_24_hours = payload.is_24_hours
        zone.sensor_external_id = payload.sensor_external_id.strip() if payload.sensor_external_id else None
        zone.pms_zone_code = payload.pms_zone_code.strip() if payload.pms_zone_code else None
        zone.updated_at = _utc_now_naive()
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def toggle_owner_zone_availability(
    owner: User,
    zone_id: int,
    payload: ZoneAvailabilityToggleRequest,
) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        zone, _floor, lot = _get_owned_zone(tx_db, zone_id, owner.id)
        if payload.is_active is not None:
            zone.is_active = payload.is_active
        if payload.availability_status is not None:
            zone.availability_status = payload.availability_status
        zone.updated_at = _utc_now_naive()
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def delete_owner_zone(owner: User, zone_id: int) -> LotZonesExplorerResponse:
    def _tx(tx_db: Session) -> LotZonesExplorerResponse:
        zone, _floor, lot = _get_owned_zone(tx_db, zone_id, owner.id)
        now_utc = _utc_now_naive()
        stale_holds = (
            tx_db.query(Booking)
            .filter(
                Booking.zone_id == zone.id,
                Booking.status == "held",
                Booking.hold_expires_at.isnot(None),
                Booking.hold_expires_at <= now_utc,
            )
            .all()
        )
        for sh in stale_holds:
            sh.status = "expired"
            sh.updated_at = now_utc

        active_booking = (
            tx_db.query(Booking)
            .filter(
                Booking.zone_id == zone.id,
                Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            )
            .first()
        )
        if active_booking:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot delete zone '{zone.name}' because active or upcoming booking "
                    f"{active_booking.booking_reference} ({active_booking.status}) references it."
                ),
            )

        tx_db.delete(zone)
        tx_db.flush()
        evaluated = evaluate_facility_zones(tx_db, lot)
        return serialize_explorer_response(evaluated)

    return run_atomic_tx(_tx)


def ingest_zone_telemetry(
    owner: User,
    zone_id: int,
    payload: ZoneTelemetryIngestRequest,
) -> dict:
    def _tx(tx_db: Session) -> dict:
        zone, floor, lot = _get_owned_zone(tx_db, zone_id, owner.id)
        inserted_or_updated = 0
        now_utc = _utc_now_naive()
        cap = max(1, int(zone.total_capacity))
        for rec in payload.records:
            cleaned = rec.timestamp.strip().replace("Z", "")
            try:
                ts = datetime.fromisoformat(cleaned).replace(tzinfo=None)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=f"Invalid telemetry timestamp: {rec.timestamp}") from exc
            occ = max(0, min(cap, int(rec.occupied_slots)))
            rate = round(occ / cap, 4)
            minute_bin = (ts.minute // 15) * 15
            ts_norm = ts.replace(minute=minute_bin, second=0, microsecond=0)
            dow = ts_norm.weekday()
            existing = (
                tx_db.query(ZoneHistoricalOccupancy)
                .filter(
                    ZoneHistoricalOccupancy.zone_id == zone.id,
                    ZoneHistoricalOccupancy.timestamp == ts_norm,
                    ZoneHistoricalOccupancy.source_type == rec.source_type,
                )
                .first()
            )
            if existing:
                existing.occupied_slots = occ
                existing.capacity = cap
                existing.occupancy_rate = rate
            else:
                tx_db.add(
                    ZoneHistoricalOccupancy(
                        lot_id=lot.id,
                        floor_id=floor.id,
                        zone_id=zone.id,
                        timestamp=ts_norm,
                        occupied_slots=occ,
                        capacity=cap,
                        occupancy_rate=rate,
                        hour=ts_norm.hour,
                        minute_bin=minute_bin,
                        day_of_week=dow,
                        is_weekend=dow >= 5,
                        source_type=rec.source_type,
                        created_at=now_utc,
                    )
                )
            inserted_or_updated += 1
        tx_db.flush()
        total_samples = (
            tx_db.query(func.count(ZoneHistoricalOccupancy.id))
            .filter(ZoneHistoricalOccupancy.zone_id == zone.id)
            .scalar()
            or 0
        )
        return {
            "zone_id": zone.id,
            "lot_id": lot.id,
            "records_processed": inserted_or_updated,
            "total_zone_telemetry_samples": int(total_samples),
        }

    return run_atomic_tx(_tx)
