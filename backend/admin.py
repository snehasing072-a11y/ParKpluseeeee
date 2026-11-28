from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.models import (
    Booking,
    CancellationIncident,
    HistoricalOccupancy,
    LedgerEntry,
    ParkingFloor,
    ParkingLot,
    ParkingZone,
    PaymentTransaction,
    User,
)
from backend.schemas import (
    AdminAreaDemandRow,
    AdminBookingMonitorRow,
    AdminBookingTrendPoint,
    AdminCancellationAnalytics,
    AdminCancellationBreakdownItem,
    AdminDemandInsights,
    AdminFacilityPerformanceRow,
    AdminFloorZoneUtilRow,
    AdminHourlyOccupancyPoint,
    AdminOverviewResponse,
    AdminPaymentStatusItem,
    AdminPeriodTrendPoint,
    AdminPlatformSummary,
    AdminReportedIssueRow,
    AdminSuspiciousActivityRow,
    AdminUserRow,
)


def _as_utc(dt: Optional[datetime]) -> datetime:
    if dt is None:
        return datetime.now(timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def get_admin_overview(db: Session) -> AdminOverviewResponse:
    users = db.query(User).all()
    lots = db.query(ParkingLot).order_by(ParkingLot.id.asc()).all()
    bookings = db.query(Booking).order_by(Booking.created_at.desc(), Booking.id.desc()).all()
    ledger_rows = db.query(LedgerEntry).all()
    payment_rows = db.query(PaymentTransaction).all()
    incidents = (
        db.query(CancellationIncident)
        .order_by(CancellationIncident.created_at.desc(), CancellationIncident.id.desc())
        .all()
    )
    floors = db.query(ParkingFloor).all()
    zones = db.query(ParkingZone).all()

    user_map = {u.id: u for u in users}
    lot_map = {l.id: l for l in lots}
    booking_map = {b.id: b for b in bookings}

    drivers = [u for u in users if u.role in {"driver", "user"}]
    owners = [u for u in users if u.role == "owner"]
    admins = [u for u in users if u.role == "admin"]

    active_drivers = sum(1 for u in drivers if getattr(u, "is_active", True))
    active_owners = sum(1 for u in owners if getattr(u, "is_active", True))

    active_facilities = sum(1 for l in lots if l.is_active)
    total_capacity = sum(int(l.capacity or 0) for l in lots)

    total_bookings = len(bookings)
    active_bookings = sum(1 for b in bookings if b.status in {"held", "confirmed", "checked_in"})
    completed_bookings = sum(1 for b in bookings if b.status == "completed")
    cancelled_bookings = sum(1 for b in bookings if b.status == "cancelled")
    no_show_bookings = sum(1 for b in bookings if b.status == "no_show")
    expired_or_failed = sum(1 for b in bookings if b.status in {"expired", "failed"})

    paid_statuses = {"confirmed", "checked_in", "completed"}
    gross_volume = round(
        sum(float(b.total_amount_inr or 0.0) for b in bookings if b.status in paid_statuses), 2
    )
    total_refunded = round(
        sum(float(b.refund_amount_inr or 0.0) for b in bookings if b.status in {"cancelled", "no_show"}),
        2,
    )

    platform_fee_net = round(
        sum(
            float(e.amount_inr or 0.0)
            for e in ledger_rows
            if e.beneficiary_type == "parkpulse_platform"
        ),
        2,
    )
    owner_payout_net = round(
        sum(
            float(e.amount_inr or 0.0)
            for e in ledger_rows
            if e.beneficiary_type == "facility_owner"
        ),
        2,
    )

    summary = AdminPlatformSummary(
        total_bookings=total_bookings,
        active_bookings=active_bookings,
        completed_bookings=completed_bookings,
        cancelled_bookings=cancelled_bookings,
        no_show_bookings=no_show_bookings,
        expired_or_failed_bookings=expired_or_failed,
        gross_booking_volume_inr=gross_volume,
        platform_convenience_fee_inr=platform_fee_net,
        owner_payout_net_inr=owner_payout_net,
        total_refunded_inr=total_refunded,
        active_drivers_count=active_drivers,
        total_drivers_count=len(drivers),
        active_owners_count=active_owners,
        total_owners_count=len(owners),
        total_admins_count=len(admins),
        total_facilities=len(lots),
        active_facilities=active_facilities,
        total_capacity_slots=total_capacity,
    )

    # Booking trends: daily (last 14 days), weekly (last 8 weeks), monthly (last 6 months)
    today = datetime.now(timezone.utc).date()
    trend_buckets: dict[str, dict] = {}
    for offset in range(13, -1, -1):
        d_str = (today - timedelta(days=offset)).isoformat()
        trend_buckets[d_str] = {
            "date": d_str,
            "total_bookings": 0,
            "completed_bookings": 0,
            "cancelled_bookings": 0,
            "revenue_inr": 0.0,
            "refunds_inr": 0.0,
        }

    weekly_buckets: dict[str, dict] = {}
    for w_off in range(7, -1, -1):
        wk_start = today - timedelta(days=today.weekday() + w_off * 7)
        wk_key = wk_start.isoformat()
        weekly_buckets[wk_key] = {
            "period": wk_key,
            "total_bookings": 0,
            "completed_bookings": 0,
            "cancelled_bookings": 0,
            "revenue_inr": 0.0,
            "refunds_inr": 0.0,
        }

    monthly_buckets: dict[str, dict] = {}
    cur_y, cur_m = today.year, today.month
    for m_off in range(5, -1, -1):
        m_idx = (cur_y * 12 + (cur_m - 1)) - m_off
        yr, mo = divmod(m_idx, 12)
        m_key = f"{yr:04d}-{mo + 1:02d}"
        monthly_buckets[m_key] = {
            "period": m_key,
            "total_bookings": 0,
            "completed_bookings": 0,
            "cancelled_bookings": 0,
            "revenue_inr": 0.0,
            "refunds_inr": 0.0,
        }

    for b in bookings:
        b_dt = (b.created_at or datetime.now(timezone.utc).replace(tzinfo=None)).date()
        b_date = b_dt.isoformat()
        b_week = (b_dt - timedelta(days=b_dt.weekday())).isoformat()
        b_month = f"{b_dt.year:04d}-{b_dt.month:02d}"
        for target_map, k in ((trend_buckets, b_date), (weekly_buckets, b_week), (monthly_buckets, b_month)):
            bucket = target_map.get(k)
            if not bucket:
                continue
            bucket["total_bookings"] += 1
            if b.status == "completed":
                bucket["completed_bookings"] += 1
            if b.status == "cancelled":
                bucket["cancelled_bookings"] += 1
            if b.status in paid_statuses:
                bucket["revenue_inr"] = round(bucket["revenue_inr"] + float(b.total_amount_inr or 0.0), 2)
            if b.refund_amount_inr:
                bucket["refunds_inr"] = round(bucket["refunds_inr"] + float(b.refund_amount_inr or 0.0), 2)

    booking_trends = [AdminBookingTrendPoint(**row) for row in trend_buckets.values()]
    weekly_trends = [AdminPeriodTrendPoint(**row) for row in weekly_buckets.values()]
    monthly_trends = [AdminPeriodTrendPoint(**row) for row in monthly_buckets.values()]

    # Payment status breakdown
    pay_map: dict[tuple[str, str], dict] = {}
    for pt in payment_rows:
        key = (str(pt.status), str(pt.gateway or "internal_test"))
        entry = pay_map.setdefault(
            key,
            {"status": key[0], "gateway": key[1], "count": 0, "total_amount_inr": 0.0},
        )
        entry["count"] += 1
        entry["total_amount_inr"] = round(entry["total_amount_inr"] + float(pt.total_amount_inr or 0.0), 2)
    payment_status_breakdown = [
        AdminPaymentStatusItem(**v)
        for v in sorted(pay_map.values(), key=lambda x: (-x["count"], x["status"]))
    ]

    # Cancellation & refund analytics
    total_cancellations = cancelled_bookings
    total_no_shows = no_show_bookings
    canc_rate = round((total_cancellations / total_bookings) * 100.0, 1) if total_bookings > 0 else 0.0
    no_show_rate = round((total_no_shows / total_bookings) * 100.0, 1) if total_bookings > 0 else 0.0
    total_canc_fees = round(
        sum(float(b.cancellation_fee_inr or 0.0) for b in bookings if b.status in {"cancelled", "no_show"}),
        2,
    )

    breakdown_map: dict[str, dict] = {}
    for b in bookings:
        if b.status in {"cancelled", "no_show"} or b.cancellation_type:
            ctype = b.cancellation_type or ("no_show" if b.status == "no_show" else "other")
            entry = breakdown_map.setdefault(
                ctype,
                {
                    "cancellation_type": ctype,
                    "count": 0,
                    "refund_amount_inr": 0.0,
                    "fee_amount_inr": 0.0,
                },
            )
            entry["count"] += 1
            entry["refund_amount_inr"] = round(entry["refund_amount_inr"] + float(b.refund_amount_inr or 0.0), 2)
            entry["fee_amount_inr"] = round(entry["fee_amount_inr"] + float(b.cancellation_fee_inr or 0.0), 2)

    breakdown_items = [
        AdminCancellationBreakdownItem(**v)
        for v in sorted(breakdown_map.values(), key=lambda x: (-x["count"], x["cancellation_type"]))
    ]

    cancellation_analytics = AdminCancellationAnalytics(
        total_cancellations=total_cancellations,
        total_no_shows=total_no_shows,
        cancellation_rate_pct=canc_rate,
        no_show_rate_pct=no_show_rate,
        total_refunds_inr=total_refunded,
        total_cancellation_fees_inr=total_canc_fees,
        incidents_count=len(incidents),
        breakdown_by_type=breakdown_items,
    )

    # Historical occupancy aggregates for demand insights & facility performance
    hist_total_count = int(db.query(func.count(HistoricalOccupancy.id)).scalar() or 0)
    lot_hist_stats = {
        int(lid): (round(float(avg_r) * 100.0, 1), round(float(max_r) * 100.0, 1))
        for lid, avg_r, max_r in db.query(
            HistoricalOccupancy.lot_id,
            func.avg(HistoricalOccupancy.occupancy_rate),
            func.max(HistoricalOccupancy.occupancy_rate),
        )
        .group_by(HistoricalOccupancy.lot_id)
        .all()
        if avg_r is not None
    }

    hourly_rows = (
        db.query(HistoricalOccupancy.hour, func.avg(HistoricalOccupancy.occupancy_rate))
        .group_by(HistoricalOccupancy.hour)
        .order_by(HistoricalOccupancy.hour.asc())
        .all()
    )
    hourly_profile = [
        AdminHourlyOccupancyPoint(
            hour=int(h),
            hour_label=f"{int(h):02d}:00",
            avg_occupancy_pct=round(float(avg_r) * 100.0, 1),
        )
        for h, avg_r in hourly_rows
        if avg_r is not None
    ]

    platform_avg_occ = (
        round(sum(p.avg_occupancy_pct for p in hourly_profile) / len(hourly_profile), 1)
        if hourly_profile
        else None
    )
    peak_hour = max(hourly_profile, key=lambda x: x.avg_occupancy_pct) if hourly_profile else None

    bookings_by_lot: dict[int, list[Booking]] = {}
    for b in bookings:
        bookings_by_lot.setdefault(b.lot_id, []).append(b)

    owner_net_by_lot: dict[int, float] = {}
    for e in ledger_rows:
        if e.beneficiary_type == "facility_owner":
            owner_net_by_lot[e.lot_id] = round(
                owner_net_by_lot.get(e.lot_id, 0.0) + float(e.amount_inr or 0.0), 2
            )

    floors_by_lot: dict[int, int] = {}
    for fl in floors:
        floors_by_lot[fl.lot_id] = floors_by_lot.get(fl.lot_id, 0) + 1
    zones_by_lot: dict[int, list[ParkingZone]] = {}
    for z in zones:
        zones_by_lot.setdefault(z.lot_id, []).append(z)

    facility_rows: list[AdminFacilityPerformanceRow] = []
    floor_zone_rows: list[AdminFloorZoneUtilRow] = []
    area_agg: dict[str, dict] = {}
    for lot in lots:
        l_bookings = bookings_by_lot.get(lot.id, [])
        l_total = len(l_bookings)
        l_completed = sum(1 for b in l_bookings if b.status == "completed")
        l_cancelled = sum(1 for b in l_bookings if b.status == "cancelled")
        l_gross = round(
            sum(float(b.total_amount_inr or 0.0) for b in l_bookings if b.status in paid_statuses),
            2,
        )
        avg_occ, peak_occ = lot_hist_stats.get(lot.id, (None, None))
        owner_u = user_map.get(lot.owner_id) if lot.owner_id else None
        facility_rows.append(
            AdminFacilityPerformanceRow(
                lot_id=lot.id,
                lot_name=lot.name,
                area=lot.area,
                lot_type=lot.lot_type,
                owner_id=lot.owner_id,
                owner_name=owner_u.name if owner_u else "Platform Seeded",
                is_active=bool(lot.is_active),
                capacity=int(lot.capacity),
                price_per_hour=float(lot.price_per_hour),
                total_bookings=l_total,
                completed_bookings=l_completed,
                cancelled_bookings=l_cancelled,
                gross_revenue_inr=l_gross,
                net_owner_earning_inr=owner_net_by_lot.get(lot.id, 0.0),
                avg_occupancy_pct=avg_occ,
                peak_occupancy_pct=peak_occ,
            )
        )

        l_zones = zones_by_lot.get(lot.id, [])
        l_floors_cnt = floors_by_lot.get(lot.id, 0)
        if l_floors_cnt > 0 or l_zones:
            floor_zone_rows.append(
                AdminFloorZoneUtilRow(
                    lot_id=lot.id,
                    lot_name=lot.name,
                    floors_count=l_floors_cnt,
                    zones_count=len(l_zones),
                    active_zones_count=sum(1 for z in l_zones if z.is_active and z.availability_status == "available"),
                    zone_total_capacity=sum(int(z.total_capacity or 0) for z in l_zones),
                    zone_bookable_capacity=sum(int(z.bookable_capacity or 0) for z in l_zones),
                    active_zone_bookings=sum(
                        1 for b in l_bookings if b.zone_id is not None and b.status in {"held", "confirmed", "checked_in"}
                    ),
                )
            )

        a_entry = area_agg.setdefault(
            lot.area,
            {"area": lot.area, "facilities_count": 0, "total_capacity": 0, "occ_vals": [], "total_bookings": 0},
        )
        a_entry["facilities_count"] += 1
        a_entry["total_capacity"] += int(lot.capacity or 0)
        a_entry["total_bookings"] += l_total
        if avg_occ is not None:
            a_entry["occ_vals"].append(avg_occ)

    facility_rows.sort(key=lambda r: (-r.gross_revenue_inr, -r.total_bookings, r.lot_id))

    area_demand = [
        AdminAreaDemandRow(
            area=v["area"],
            facilities_count=v["facilities_count"],
            total_capacity=v["total_capacity"],
            avg_occupancy_pct=round(sum(v["occ_vals"]) / len(v["occ_vals"]), 1) if v["occ_vals"] else None,
            total_bookings=v["total_bookings"],
        )
        for v in sorted(
            area_agg.values(),
            key=lambda x: (-(sum(x["occ_vals"]) / len(x["occ_vals"]) if x["occ_vals"] else -1), -x["total_bookings"], x["area"]),
        )
    ]

    demand_insights = AdminDemandInsights(
        platform_avg_occupancy_pct=platform_avg_occ,
        peak_hour_label=peak_hour.hour_label if peak_hour else None,
        peak_hour_occupancy_pct=peak_hour.avg_occupancy_pct if peak_hour else None,
        total_historical_records=hist_total_count,
        hourly_occupancy_profile=hourly_profile,
        area_demand=area_demand,
    )

    recent_bookings = []
    for b in bookings[:25]:
        u = user_map.get(b.user_id)
        lot = lot_map.get(b.lot_id)
        recent_bookings.append(
            AdminBookingMonitorRow(
                id=b.id,
                booking_reference=b.booking_reference,
                driver_name=u.name if u else f"User #{b.user_id}",
                driver_email=u.email if u else "",
                lot_id=b.lot_id,
                lot_name=lot.name if lot else f"Facility #{b.lot_id}",
                vehicle_type=b.vehicle_type,
                status=b.status,
                total_amount_inr=round(float(b.total_amount_inr or 0.0), 2),
                refund_amount_inr=round(float(b.refund_amount_inr or 0.0), 2),
                start_time=_as_utc(b.start_time),
                end_time=_as_utc(b.end_time),
                created_at=_as_utc(b.created_at),
            )
        )

    reported_issues = []
    for inc in incidents[:30]:
        b = booking_map.get(inc.booking_id)
        lot = lot_map.get(inc.lot_id)
        reported_issues.append(
            AdminReportedIssueRow(
                id=inc.id,
                booking_id=inc.booking_id,
                booking_reference=b.booking_reference if b else None,
                lot_id=inc.lot_id,
                lot_name=lot.name if lot else f"Facility #{inc.lot_id}",
                incident_type=inc.incident_type,
                reason=inc.reason,
                refund_amount_inr=round(float(inc.refund_amount_inr or 0.0), 2),
                status=inc.status,
                created_at=_as_utc(inc.created_at),
            )
        )

    # Suspicious activity signals derived strictly from real user booking & payment behavior
    suspicious_activities: list[AdminSuspiciousActivityRow] = []
    fail_counts_by_user: dict[int, int] = {}
    for pt in payment_rows:
        if pt.status in {"simulated_failed", "razorpay_failed"}:
            fail_counts_by_user[pt.user_id] = fail_counts_by_user.get(pt.user_id, 0) + 1
    no_show_by_user: dict[int, int] = {}
    cancel_by_user: dict[int, int] = {}
    for b in bookings:
        if b.status == "no_show":
            no_show_by_user[b.user_id] = no_show_by_user.get(b.user_id, 0) + 1
        elif b.status == "cancelled":
            cancel_by_user[b.user_id] = cancel_by_user.get(b.user_id, 0) + 1

    for uid, cnt in fail_counts_by_user.items():
        if cnt >= 2:
            u = user_map.get(uid)
            if u:
                suspicious_activities.append(
                    AdminSuspiciousActivityRow(
                        user_id=uid,
                        user_name=u.name,
                        user_email=u.email,
                        signal_type="repeated_payment_failures",
                        severity="high" if cnt >= 4 else "medium",
                        detail=f"{cnt} failed payment attempts recorded",
                        event_count=cnt,
                    )
                )
    for uid, cnt in no_show_by_user.items():
        if cnt >= 2:
            u = user_map.get(uid)
            if u:
                suspicious_activities.append(
                    AdminSuspiciousActivityRow(
                        user_id=uid,
                        user_name=u.name,
                        user_email=u.email,
                        signal_type="frequent_no_shows",
                        severity="high" if cnt >= 3 else "medium",
                        detail=f"{cnt} no-show reservations recorded",
                        event_count=cnt,
                    )
                )
    for uid, cnt in cancel_by_user.items():
        if cnt >= 4:
            u = user_map.get(uid)
            if u:
                suspicious_activities.append(
                    AdminSuspiciousActivityRow(
                        user_id=uid,
                        user_name=u.name,
                        user_email=u.email,
                        signal_type="high_cancellation_frequency",
                        severity="medium",
                        detail=f"{cnt} cancelled reservations recorded",
                        event_count=cnt,
                    )
                )
    suspicious_activities.sort(key=lambda s: (-s.event_count, s.user_id))

    return AdminOverviewResponse(
        summary=summary,
        booking_trends=booking_trends,
        weekly_trends=weekly_trends,
        monthly_trends=monthly_trends,
        payment_status_breakdown=payment_status_breakdown,
        cancellation_analytics=cancellation_analytics,
        facility_performance=facility_rows,
        floor_zone_utilization=floor_zone_rows,
        demand_insights=demand_insights,
        recent_bookings=recent_bookings,
        reported_issues=reported_issues,
        suspicious_activities=suspicious_activities,
    )


def list_admin_users(
    db: Session,
    *,
    role: Optional[str] = None,
    status: str = "all",
    search: Optional[str] = None,
) -> list[AdminUserRow]:
    query = db.query(User)
    if role and role != "all":
        clean_role = role.strip().lower()
        if clean_role == "driver":
            query = query.filter(User.role.in_(("driver", "user")))
        else:
            query = query.filter(User.role == clean_role)

    clean_status = status.strip().lower()
    if clean_status == "active":
        query = query.filter(User.is_active.is_(True))
    elif clean_status == "suspended":
        query = query.filter(User.is_active.is_(False))

    users = query.order_by(User.created_at.desc(), User.id.desc()).all()
    if search and search.strip():
        needle = search.strip().lower()
        users = [
            u
            for u in users
            if needle in (u.name or "").lower() or needle in (u.email or "").lower()
        ]

    booking_stats = {
        int(uid): (int(cnt or 0), round(float(spent or 0.0), 2))
        for uid, cnt, spent in db.query(
            Booking.user_id,
            func.count(Booking.id),
            func.coalesce(func.sum(Booking.total_amount_inr), 0.0),
        )
        .group_by(Booking.user_id)
        .all()
    }
    owned_counts = {
        int(oid): int(cnt or 0)
        for oid, cnt in db.query(ParkingLot.owner_id, func.count(ParkingLot.id))
        .filter(ParkingLot.owner_id.isnot(None))
        .group_by(ParkingLot.owner_id)
        .all()
    }

    rows: list[AdminUserRow] = []
    for u in users:
        b_cnt, b_spent = booking_stats.get(u.id, (0, 0.0))
        rows.append(
            AdminUserRow(
                id=u.id,
                name=u.name,
                email=u.email,
                role=u.role,
                is_active=bool(getattr(u, "is_active", True)),
                email_verified=bool(getattr(u, "email_verified", False)),
                email_verified_at=_as_utc(getattr(u, "email_verified_at", None)),
                membership_tier=u.membership_tier or "bronze",
                reward_points_balance=int(u.reward_points_balance or 0),
                bookings_count=b_cnt,
                owned_lots_count=owned_counts.get(u.id, 0),
                total_spent_inr=b_spent,
                created_at=_as_utc(u.created_at),
            )
        )
    return rows


def update_admin_user(
    db: Session,
    *,
    admin_user: User,
    target_user_id: int,
    is_active: Optional[bool] = None,
    role: Optional[str] = None,
) -> AdminUserRow:
    target = db.query(User).filter(User.id == target_user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail=f"User #{target_user_id} was not found.")
    if target.id == admin_user.id:
        if is_active is False:
            raise HTTPException(status_code=400, detail="You cannot suspend your own administrator account.")
        if role is not None and role != "admin":
            raise HTTPException(status_code=400, detail="You cannot remove your own administrator role.")

    if is_active is not None:
        target.is_active = bool(is_active)
    if role is not None:
        target.role = role

    db.commit()
    db.refresh(target)

    b_cnt, b_spent = (
        db.query(
            func.count(Booking.id),
            func.coalesce(func.sum(Booking.total_amount_inr), 0.0),
        )
        .filter(Booking.user_id == target.id)
        .first()
        or (0, 0.0)
    )
    o_cnt = (
        db.query(func.count(ParkingLot.id))
        .filter(ParkingLot.owner_id == target.id)
        .scalar()
        or 0
    )
    return AdminUserRow(
        id=target.id,
        name=target.name,
        email=target.email,
        role=target.role,
        is_active=bool(getattr(target, "is_active", True)),
        email_verified=bool(getattr(target, "email_verified", False)),
        email_verified_at=_as_utc(getattr(target, "email_verified_at", None)),
        membership_tier=target.membership_tier or "bronze",
        reward_points_balance=int(target.reward_points_balance or 0),
        bookings_count=int(b_cnt or 0),
        owned_lots_count=int(o_cnt or 0),
        total_spent_inr=round(float(b_spent or 0.0), 2),
        created_at=_as_utc(target.created_at),
    )


def update_admin_facility_status(db: Session, *, lot_id: int, is_active: bool) -> dict:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
    lot.is_active = bool(is_active)
    db.commit()
    db.refresh(lot)
    return {
        "lot_id": lot.id,
        "lot_name": lot.name,
        "is_active": bool(lot.is_active),
        "message": f"Facility '{lot.name}' is now {'active' if lot.is_active else 'suspended'}.",
    }


def update_admin_incident_status(db: Session, *, incident_id: int, status: str) -> dict:
    inc = db.query(CancellationIncident).filter(CancellationIncident.id == incident_id).first()
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident #{incident_id} was not found.")
    inc.status = status
    db.commit()
    db.refresh(inc)
    return {
        "incident_id": inc.id,
        "status": inc.status,
        "message": f"Incident #{inc.id} marked as {inc.status.replace('_', ' ')}.",
    }
