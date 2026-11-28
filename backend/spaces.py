from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.bookings import (
    ACTIVE_CAPACITY_STATUSES,
    expire_stale_holds,
    is_window_within_operating_hours,
    process_no_shows,
)
from backend.database import DB_ENGINE_NAME, run_atomic_tx
from backend.models import Booking, ParkingFloor, ParkingLot, ParkingSpace, ParkingZone, User
from backend.schemas import (
    LotSpacesMapResponse,
    OwnerSpaceBookingSummary,
    ParkingSpaceBulkCreateRequest,
    ParkingSpaceCreateRequest,
    ParkingSpaceSlotResponse,
    ParkingSpaceStatusUpdateRequest,
    ParkingSpaceUpdateRequest,
)
from backend.zones import is_zone_window_within_operating_hours


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _as_utc_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _get_owned_lot(db: Session, lot_id: int, owner_id: int) -> ParkingLot:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
    if lot.owner_id != owner_id:
        raise HTTPException(status_code=403, detail="You do not have permission to manage this parking facility.")
    return lot


def _get_owned_space(db: Session, space_id: int, owner_id: int) -> tuple[ParkingSpace, ParkingLot]:
    space = db.query(ParkingSpace).filter(ParkingSpace.id == space_id).first()
    if not space:
        raise HTTPException(status_code=404, detail=f"Parking space #{space_id} was not found.")
    lot = _get_owned_lot(db, space.lot_id, owner_id)
    return space, lot


def _resolve_and_validate_parent_refs(
    db: Session,
    lot: ParkingLot,
    floor_id: Optional[int],
    zone_id: Optional[int],
) -> tuple[Optional[ParkingFloor], Optional[ParkingZone]]:
    floor_obj: Optional[ParkingFloor] = None
    zone_obj: Optional[ParkingZone] = None

    if floor_id is not None:
        floor_obj = (
            db.query(ParkingFloor)
            .filter(ParkingFloor.id == floor_id, ParkingFloor.lot_id == lot.id)
            .first()
        )
        if not floor_obj:
            raise HTTPException(
                status_code=404,
                detail=f"Parking floor #{floor_id} was not found in {lot.name}.",
            )

    if zone_id is not None:
        zone_obj = (
            db.query(ParkingZone)
            .filter(ParkingZone.id == zone_id, ParkingZone.lot_id == lot.id)
            .first()
        )
        if not zone_obj:
            raise HTTPException(
                status_code=404,
                detail=f"Parking zone #{zone_id} was not found in {lot.name}.",
            )
        if floor_obj is not None and zone_obj.floor_id != floor_obj.id:
            raise HTTPException(
                status_code=422,
                detail=f"Zone '{zone_obj.name}' does not belong to floor '{floor_obj.name}'.",
            )
        if floor_obj is None:
            floor_obj = (
                db.query(ParkingFloor)
                .filter(ParkingFloor.id == zone_obj.floor_id, ParkingFloor.lot_id == lot.id)
                .first()
            )

    return floor_obj, zone_obj


def _validate_space_capacity_limits(
    db: Session,
    lot: ParkingLot,
    zone_obj: Optional[ParkingZone],
    adding_count: int,
    *,
    exclude_space_id: Optional[int] = None,
) -> None:
    if adding_count <= 0:
        return
    lot_q = db.query(func.count(ParkingSpace.id)).filter(ParkingSpace.lot_id == lot.id)
    if exclude_space_id is not None:
        lot_q = lot_q.filter(ParkingSpace.id != exclude_space_id)
    existing_lot_spaces = int(lot_q.scalar() or 0)
    if existing_lot_spaces + adding_count > int(lot.capacity):
        raise HTTPException(
            status_code=422,
            detail=(
                f"Cannot configure {existing_lot_spaces + adding_count} numbered spaces; "
                f"facility capacity is {lot.capacity}."
            ),
        )

    if zone_obj is not None:
        zone_q = db.query(func.count(ParkingSpace.id)).filter(ParkingSpace.zone_id == zone_obj.id)
        if exclude_space_id is not None:
            zone_q = zone_q.filter(ParkingSpace.id != exclude_space_id)
        existing_zone_spaces = int(zone_q.scalar() or 0)
        if existing_zone_spaces + adding_count > int(zone_obj.total_capacity):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Cannot configure {existing_zone_spaces + adding_count} spaces in zone '{zone_obj.name}'; "
                    f"zone total capacity is {zone_obj.total_capacity}."
                ),
            )


def _evaluate_lot_spaces_map(
    db: Session,
    lot: ParkingLot,
    *,
    start_dt: Optional[datetime] = None,
    end_dt: Optional[datetime] = None,
    vehicle_type: str = "all",
    floor_id: Optional[int] = None,
    zone_id: Optional[int] = None,
    include_booking_details: bool = False,
) -> LotSpacesMapResponse:
    now_utc = _utc_now_naive()
    expire_stale_holds(db, lot_id=lot.id, now_utc=now_utc)
    process_no_shows(db, lot_id=lot.id, now_utc=now_utc, now_local=datetime.now())
    db.flush()

    win_start = start_dt or datetime.now()
    win_end = end_dt or (win_start + timedelta(hours=2))
    norm_vt = (vehicle_type or "all").strip().lower()

    all_spaces = (
        db.query(ParkingSpace)
        .filter(ParkingSpace.lot_id == lot.id)
        .order_by(ParkingSpace.display_order.asc(), ParkingSpace.space_code.asc(), ParkingSpace.id.asc())
        .all()
    )
    has_numbered_spaces = len(all_spaces) > 0

    floors_by_id = {
        f.id: f
        for f in db.query(ParkingFloor).filter(ParkingFloor.lot_id == lot.id).all()
    }
    zones_by_id = {
        z.id: z
        for z in db.query(ParkingZone).filter(ParkingZone.lot_id == lot.id).all()
    }

    overlapping_bookings = (
        db.query(Booking)
        .filter(
            Booking.lot_id == lot.id,
            Booking.space_id.isnot(None),
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.start_time < win_end,
            Booking.end_time > win_start,
        )
        .order_by(Booking.id.asc())
        .all()
    )

    booking_by_space: dict[int, Booking] = {}
    for b in overlapping_bookings:
        if b.status == "held" and (b.hold_expires_at is None or b.hold_expires_at <= now_utc):
            continue
        if b.space_id is None:
            continue
        existing = booking_by_space.get(b.space_id)
        # Prefer confirmed/checked_in over held if any edge case ever occurred
        if existing is None or (existing.status == "held" and b.status in {"confirmed", "checked_in"}):
            booking_by_space[b.space_id] = b

    # Also track any upcoming/active booking for owner monitoring view when no narrow window was requested
    owner_next_booking_by_space: dict[int, Booking] = {}
    if include_booking_details and start_dt is None and end_dt is None:
        future_rows = (
            db.query(Booking)
            .filter(
                Booking.lot_id == lot.id,
                Booking.space_id.isnot(None),
                Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
                Booking.end_time > datetime.now() - timedelta(minutes=30),
            )
            .order_by(Booking.start_time.asc(), Booking.id.asc())
            .all()
        )
        for fb in future_rows:
            if fb.status == "held" and (fb.hold_expires_at is None or fb.hold_expires_at <= now_utc):
                continue
            if fb.space_id is not None and fb.space_id not in owner_next_booking_by_space:
                owner_next_booking_by_space[fb.space_id] = fb

    lot_hours_ok, lot_hours_msg = is_window_within_operating_hours(lot, win_start, win_end)

    filtered_spaces = [
        sp
        for sp in all_spaces
        if (floor_id is None or sp.floor_id == floor_id)
        and (zone_id is None or sp.zone_id == zone_id)
    ]

    available_count = 0
    booked_count = 0
    locked_count = 0
    unavailable_count = 0
    slot_items: list[ParkingSpaceSlotResponse] = []

    for sp in filtered_spaces:
        fl = floors_by_id.get(sp.floor_id) if sp.floor_id else None
        zn = zones_by_id.get(sp.zone_id) if sp.zone_id else None

        eff_price = float(lot.price_per_hour)
        if zn is not None and zn.price_per_hour_override is not None:
            eff_price = float(zn.price_per_hour_override)
        if sp.price_per_hour_override is not None:
            eff_price = float(sp.price_per_hour_override)

        unavail_reason: Optional[str] = None
        if not lot.is_active:
            unavail_reason = "Facility is currently paused."
        elif not sp.is_active:
            unavail_reason = f"Space {sp.space_code} is deactivated by owner."
        elif sp.availability_status != "available":
            unavail_reason = f"Space {sp.space_code} is marked {sp.availability_status}."
        elif fl is not None and not fl.is_active:
            unavail_reason = f"Floor {fl.name} is inactive."
        elif zn is not None and not zn.is_active:
            unavail_reason = f"Zone {zn.name} is inactive."
        elif zn is not None and zn.availability_status != "available":
            unavail_reason = f"Zone {zn.name} is {zn.availability_status.replace('_', ' ')}."
        elif norm_vt in {"car", "bike"} and sp.vehicle_type not in {norm_vt, "both"}:
            unavail_reason = f"Space {sp.space_code} supports {sp.vehicle_type} only."
        elif norm_vt in {"car", "bike"} and lot.supported_vehicles not in {norm_vt, "both"}:
            unavail_reason = f"{lot.name} supports {lot.supported_vehicles} only."
        elif norm_vt in {"car", "bike"} and zn is not None and zn.supported_vehicles not in {norm_vt, "both"}:
            unavail_reason = f"Zone {zn.name} supports {zn.supported_vehicles} only."
        elif zn is not None:
            z_hours_ok, z_hours_msg = is_zone_window_within_operating_hours(lot, zn, win_start, win_end)
            if not z_hours_ok:
                unavail_reason = z_hours_msg
        elif not lot_hours_ok:
            unavail_reason = lot_hours_msg

        active_booking = booking_by_space.get(sp.id)
        hold_expires_at: Optional[datetime] = None

        if active_booking is not None:
            if active_booking.status in {"confirmed", "checked_in"}:
                slot_state = "booked"
                state_reason = f"Booked during selected window ({active_booking.status.replace('_', ' ')})"
                booked_count += 1
            else:
                slot_state = "locked"
                hold_expires_at = _as_utc_aware(active_booking.hold_expires_at)
                state_reason = "Temporarily locked by an active checkout hold"
                locked_count += 1
        elif unavail_reason is not None:
            slot_state = "unavailable"
            state_reason = unavail_reason
            unavailable_count += 1
        else:
            slot_state = "available"
            state_reason = "Ready for reservation"
            available_count += 1

        monitor_booking = active_booking or owner_next_booking_by_space.get(sp.id)
        booking_summary = (
            OwnerSpaceBookingSummary(
                booking_id=monitor_booking.id,
                booking_reference=monitor_booking.booking_reference,
                status=monitor_booking.status,
                vehicle_type=monitor_booking.vehicle_type,
                vehicle_number=monitor_booking.vehicle_number,
                start_time=monitor_booking.start_time,
                end_time=monitor_booking.end_time,
                hold_expires_at=_as_utc_aware(monitor_booking.hold_expires_at),
            )
            if (include_booking_details and monitor_booking is not None)
            else None
        )

        slot_items.append(
            ParkingSpaceSlotResponse(
                id=sp.id,
                lot_id=sp.lot_id,
                floor_id=sp.floor_id,
                floor_name=fl.name if fl else None,
                zone_id=sp.zone_id,
                zone_name=zn.name if zn else None,
                space_code=sp.space_code,
                row_label=sp.row_label,
                display_order=int(sp.display_order or 0),
                vehicle_type=sp.vehicle_type,
                price_per_hour_override=sp.price_per_hour_override,
                effective_price_per_hour=round(eff_price, 2),
                is_active=bool(sp.is_active),
                availability_status=sp.availability_status,
                slot_state=slot_state,
                state_reason=state_reason,
                hold_expires_at=hold_expires_at,
                active_booking=booking_summary,
                created_at=sp.created_at,
                updated_at=sp.updated_at,
            )
        )

    return LotSpacesMapResponse(
        lot_id=lot.id,
        lot_name=lot.name,
        has_numbered_spaces=has_numbered_spaces,
        total_spaces=len(slot_items),
        available_count=available_count,
        booked_count=booked_count,
        locked_count=locked_count,
        unavailable_count=unavailable_count,
        facility_capacity=int(lot.capacity),
        facility_bookable_capacity=int(lot.bookable_capacity),
        start_time=win_start.isoformat() if start_dt else None,
        end_time=win_end.isoformat() if end_dt else None,
        vehicle_type=norm_vt,
        spaces=slot_items,
    )


def get_public_lot_spaces_map(
    db: Session,
    *,
    lot_id: int,
    start_dt: Optional[datetime] = None,
    end_dt: Optional[datetime] = None,
    vehicle_type: str = "car",
    floor_id: Optional[int] = None,
    zone_id: Optional[int] = None,
) -> LotSpacesMapResponse:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
    res = _evaluate_lot_spaces_map(
        db,
        lot,
        start_dt=start_dt,
        end_dt=end_dt,
        vehicle_type=vehicle_type,
        floor_id=floor_id,
        zone_id=zone_id,
        include_booking_details=False,
    )
    db.commit()
    return res


def list_owner_lot_spaces(
    db: Session,
    owner: User,
    lot_id: int,
    *,
    floor_id: Optional[int] = None,
    zone_id: Optional[int] = None,
) -> LotSpacesMapResponse:
    lot = _get_owned_lot(db, lot_id, owner.id)
    res = _evaluate_lot_spaces_map(
        db,
        lot,
        vehicle_type="all",
        floor_id=floor_id,
        zone_id=zone_id,
        include_booking_details=True,
    )
    db.commit()
    return res


def create_owner_space(
    owner: User,
    lot_id: int,
    payload: ParkingSpaceCreateRequest,
) -> LotSpacesMapResponse:
    def _tx(tx_db: Session) -> LotSpacesMapResponse:
        lot = _get_owned_lot(tx_db, lot_id, owner.id)
        floor_obj, zone_obj = _resolve_and_validate_parent_refs(
            tx_db, lot, payload.floor_id, payload.zone_id
        )
        dup = (
            tx_db.query(ParkingSpace.id)
            .filter(
                ParkingSpace.lot_id == lot.id,
                func.lower(ParkingSpace.space_code) == payload.space_code.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Parking space '{payload.space_code}' already exists in {lot.name}.",
            )
        _validate_space_capacity_limits(tx_db, lot, zone_obj, 1)
        now = _utc_now_naive()
        sp = ParkingSpace(
            lot_id=lot.id,
            floor_id=floor_obj.id if floor_obj else None,
            zone_id=zone_obj.id if zone_obj else None,
            space_code=payload.space_code,
            row_label=payload.row_label.strip() if payload.row_label else None,
            display_order=payload.display_order,
            vehicle_type=payload.vehicle_type,
            price_per_hour_override=round(float(payload.price_per_hour_override), 2)
            if payload.price_per_hour_override is not None
            else None,
            is_active=payload.is_active,
            availability_status=payload.availability_status,
            created_at=now,
            updated_at=now,
        )
        tx_db.add(sp)
        tx_db.flush()
        return _evaluate_lot_spaces_map(tx_db, lot, vehicle_type="all", include_booking_details=True)

    return run_atomic_tx(_tx)


def bulk_create_owner_spaces(
    owner: User,
    lot_id: int,
    payload: ParkingSpaceBulkCreateRequest,
) -> LotSpacesMapResponse:
    def _tx(tx_db: Session) -> LotSpacesMapResponse:
        lot = _get_owned_lot(tx_db, lot_id, owner.id)
        floor_obj, zone_obj = _resolve_and_validate_parent_refs(
            tx_db, lot, payload.floor_id, payload.zone_id
        )
        _validate_space_capacity_limits(tx_db, lot, zone_obj, payload.count)

        existing_codes = {
            row[0].upper()
            for row in tx_db.query(ParkingSpace.space_code)
            .filter(ParkingSpace.lot_id == lot.id)
            .all()
        }
        max_order = (
            tx_db.query(func.max(ParkingSpace.display_order))
            .filter(ParkingSpace.lot_id == lot.id)
            .scalar()
        )
        next_order = int(max_order or 0) + 1
        now = _utc_now_naive()
        new_codes: list[str] = []
        for idx in range(payload.count):
            num = payload.start_number + idx
            code = f"{payload.prefix}{str(num).zfill(payload.pad_width)}"
            if len(code) > 32:
                raise HTTPException(status_code=422, detail=f"Generated space code '{code}' exceeds 32 chars.")
            if code.upper() in existing_codes or code.upper() in new_codes:
                raise HTTPException(
                    status_code=409,
                    detail=f"Space code '{code}' already exists in {lot.name}. Choose a different prefix or start number.",
                )
            new_codes.append(code.upper())

        for offset, code in enumerate(new_codes):
            tx_db.add(
                ParkingSpace(
                    lot_id=lot.id,
                    floor_id=floor_obj.id if floor_obj else None,
                    zone_id=zone_obj.id if zone_obj else None,
                    space_code=code,
                    row_label=(payload.row_label.strip() if payload.row_label else f"Row {payload.prefix}"),
                    display_order=next_order + offset,
                    vehicle_type=payload.vehicle_type,
                    price_per_hour_override=round(float(payload.price_per_hour_override), 2)
                    if payload.price_per_hour_override is not None
                    else None,
                    is_active=payload.is_active,
                    availability_status=payload.availability_status,
                    created_at=now,
                    updated_at=now,
                )
            )
        tx_db.flush()
        return _evaluate_lot_spaces_map(tx_db, lot, vehicle_type="all", include_booking_details=True)

    return run_atomic_tx(_tx)


def update_owner_space(
    owner: User,
    space_id: int,
    payload: ParkingSpaceUpdateRequest,
) -> LotSpacesMapResponse:
    def _tx(tx_db: Session) -> LotSpacesMapResponse:
        space, lot = _get_owned_space(tx_db, space_id, owner.id)
        if DB_ENGINE_NAME != "sqlite":
            space = tx_db.query(ParkingSpace).filter(ParkingSpace.id == space_id).with_for_update().first()

        floor_obj, zone_obj = _resolve_and_validate_parent_refs(
            tx_db, lot, payload.floor_id, payload.zone_id
        )
        dup = (
            tx_db.query(ParkingSpace.id)
            .filter(
                ParkingSpace.lot_id == lot.id,
                ParkingSpace.id != space.id,
                func.lower(ParkingSpace.space_code) == payload.space_code.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail=f"Another space with code '{payload.space_code}' already exists in {lot.name}.",
            )
        _validate_space_capacity_limits(tx_db, lot, zone_obj, 1, exclude_space_id=space.id)

        space.floor_id = floor_obj.id if floor_obj else None
        space.zone_id = zone_obj.id if zone_obj else None
        space.space_code = payload.space_code
        space.row_label = payload.row_label.strip() if payload.row_label else None
        space.display_order = payload.display_order
        space.vehicle_type = payload.vehicle_type
        space.price_per_hour_override = (
            round(float(payload.price_per_hour_override), 2)
            if payload.price_per_hour_override is not None
            else None
        )
        space.is_active = payload.is_active
        space.availability_status = payload.availability_status
        space.updated_at = _utc_now_naive()
        tx_db.flush()
        return _evaluate_lot_spaces_map(tx_db, lot, vehicle_type="all", include_booking_details=True)

    return run_atomic_tx(_tx)


def update_owner_space_status(
    owner: User,
    space_id: int,
    payload: ParkingSpaceStatusUpdateRequest,
) -> LotSpacesMapResponse:
    def _tx(tx_db: Session) -> LotSpacesMapResponse:
        space, lot = _get_owned_space(tx_db, space_id, owner.id)
        if payload.availability_status is not None:
            space.availability_status = payload.availability_status
        if payload.is_active is not None:
            space.is_active = payload.is_active
        space.updated_at = _utc_now_naive()
        tx_db.flush()
        return _evaluate_lot_spaces_map(tx_db, lot, vehicle_type="all", include_booking_details=True)

    return run_atomic_tx(_tx)


def delete_owner_space(owner: User, space_id: int) -> LotSpacesMapResponse:
    def _tx(tx_db: Session) -> LotSpacesMapResponse:
        space, lot = _get_owned_space(tx_db, space_id, owner.id)
        now_utc = _utc_now_naive()
        expire_stale_holds(tx_db, lot_id=lot.id, now_utc=now_utc)
        active_booking = (
            tx_db.query(Booking)
            .filter(
                Booking.space_id == space.id,
                Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            )
            .first()
        )
        if active_booking:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot delete space '{space.space_code}' because booking "
                    f"{active_booking.booking_reference} ({active_booking.status}) references it."
                ),
            )
        tx_db.delete(space)
        tx_db.flush()
        return _evaluate_lot_spaces_map(tx_db, lot, vehicle_type="all", include_booking_details=True)

    return run_atomic_tx(_tx)
