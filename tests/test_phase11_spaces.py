import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
_TEST_DB_PATH = os.path.join(_TMP_DIR.name, "test_phase11.db")
_OUTBOX_DIR = Path(_TMP_DIR.name) / "outbox"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["PARK_DB_PATH"] = _TEST_DB_PATH
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase11-suite-only"
os.environ["ENVIRONMENT"] = "development"
os.environ["NODE_ENV"] = "development"
os.environ["PARK_ENV"] = "development"
os.environ["K_SERVICE"] = ""
os.environ["PARK_EMAIL_OUTBOX_DIR"] = str(_OUTBOX_DIR)

from fastapi.testclient import TestClient  # noqa: E402
from backend.main import app  # noqa: E402
from backend.security import rate_limiter  # noqa: E402


def _verify_email(client: TestClient, email: str) -> None:
    for p in sorted(_OUTBOX_DIR.glob("verify_*.json"), reverse=True):
        data = json.loads(p.read_text(encoding="utf-8"))
        if data.get("to") == email and data.get("token"):
            res = client.post("/api/auth/verify-email", json={"token": data["token"]})
            assert res.status_code == 200, res.text
            return
    raise AssertionError(f"Missing outbox token for {email}")


def _future_window(hours_ahead: int = 4, duration_hours: int = 2) -> tuple[str, str]:
    start = (datetime.now() + timedelta(hours=hours_ahead)).replace(minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=duration_hours)
    return start.strftime("%Y-%m-%dT%H:%M:%S"), end.strftime("%Y-%m-%dT%H:%M:%S")


class Phase11NumberedSpacesTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        rate_limiter.reset()
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        r_owner1 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase11 Owner One",
                "email": "p11_owner1@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_owner1.status_code == 201, r_owner1.text
        _verify_email(cls.client, "p11_owner1@example.com")
        cls.owner1_headers = {"Authorization": f"Bearer {r_owner1.json()['access_token']}"}

        r_owner2 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase11 Owner Two",
                "email": "p11_owner2@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_owner2.status_code == 201, r_owner2.text
        _verify_email(cls.client, "p11_owner2@example.com")
        cls.owner2_headers = {"Authorization": f"Bearer {r_owner2.json()['access_token']}"}

        r_drv1 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase11 Driver One",
                "email": "p11_driver1@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv1.status_code == 201, r_drv1.text
        _verify_email(cls.client, "p11_driver1@example.com")
        cls.drv1_headers = {"Authorization": f"Bearer {r_drv1.json()['access_token']}"}

        r_drv2 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase11 Driver Two",
                "email": "p11_driver2@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv2.status_code == 201, r_drv2.text
        _verify_email(cls.client, "p11_driver2@example.com")
        cls.drv2_headers = {"Authorization": f"Bearer {r_drv2.json()['access_token']}"}

        # General-capacity facility (no numbered spaces)
        f_gen = cls.client.post(
            "/api/owner/facilities",
            headers=cls.owner1_headers,
            json={
                "name": "Phase11 General Capacity Lot",
                "address": "Alpha 1, Greater Noida",
                "area": "Alpha 1",
                "lot_type": "market",
                "latitude": 28.475,
                "longitude": 77.504,
                "capacity": 12,
                "bookable_capacity": 8,
                "price_per_hour": 40,
                "supported_vehicles": "both",
                "opening_time": "00:00",
                "closing_time": "24:00",
                "is_24_hours": True,
                "is_active": True,
            },
        )
        assert f_gen.status_code == 201, f_gen.text
        cls.general_lot_id = f_gen.json()["id"]

        # Numbered-spaces facility (capacity 6)
        f_num = cls.client.post(
            "/api/owner/facilities",
            headers=cls.owner1_headers,
            json={
                "name": "Phase11 Visual Bay Plaza",
                "address": "Knowledge Park III, Greater Noida",
                "area": "Knowledge Park III",
                "lot_type": "mall",
                "latitude": 28.468,
                "longitude": 77.498,
                "capacity": 6,
                "bookable_capacity": 6,
                "price_per_hour": 50,
                "supported_vehicles": "both",
                "opening_time": "00:00",
                "closing_time": "24:00",
                "is_24_hours": True,
                "is_active": True,
            },
        )
        assert f_num.status_code == 201, f_num.text
        cls.numbered_lot_id = f_num.json()["id"]

        # Floor & Zone inside numbered facility
        fl_res = cls.client.post(
            f"/api/owner/facilities/{cls.numbered_lot_id}/floors",
            headers=cls.owner1_headers,
            json={"name": "Level 1", "level_order": 1, "is_active": True},
        )
        assert fl_res.status_code == 201, fl_res.text
        cls.floor_id = fl_res.json()["floors"][0]["id"]

        zn_res = cls.client.post(
            f"/api/owner/floors/{cls.floor_id}/zones",
            headers=cls.owner1_headers,
            json={
                "name": "Zone A EV & Premium",
                "total_capacity": 4,
                "bookable_capacity": 4,
                "supported_vehicles": "both",
                "price_per_hour_override": 70,
                "is_24_hours": True,
                "opening_time": "00:00",
                "closing_time": "24:00",
                "availability_status": "available",
                "is_active": True,
            },
        )
        assert zn_res.status_code == 201, zn_res.text
        cls.zone_id = zn_res.json()["floors"][0]["zones"][0]["id"]

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def test_01_general_capacity_facility_has_no_fake_slots_and_books_normally(self) -> None:
        st, en = _future_window(4, 2)
        map_res = self.client.get(
            f"/api/lots/{self.general_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        )
        self.assertEqual(map_res.status_code, 200, map_res.text)
        body = map_res.json()
        self.assertFalse(body["has_numbered_spaces"])
        self.assertEqual(body["total_spaces"], 0)
        self.assertEqual(body["spaces"], [])

        # Standard general-capacity hold without space_id works as before
        hold_res = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.general_lot_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 2,
            },
        )
        self.assertEqual(hold_res.status_code, 201, hold_res.text)
        self.assertIsNone(hold_res.json()["space_id"])
        self.assertEqual(hold_res.json()["spaces_reserved"], 2)

    def test_02_owner_space_crud_bulk_capacity_and_security_guards(self) -> None:
        # Cross-owner cannot manage owner1's facility spaces
        forbidden = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces",
            headers=self.owner2_headers,
            json={"space_code": "HACK1", "vehicle_type": "car"},
        )
        self.assertEqual(forbidden.status_code, 403)

        # Create 1 space with space-level price override (90 > zone 70 > lot 50)
        c1 = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces",
            headers=self.owner1_headers,
            json={
                "floor_id": self.floor_id,
                "zone_id": self.zone_id,
                "space_code": "A-01",
                "row_label": "Row A",
                "display_order": 1,
                "vehicle_type": "car",
                "price_per_hour_override": 90,
                "is_active": True,
                "availability_status": "available",
            },
        )
        self.assertEqual(c1.status_code, 201, c1.text)
        self.assertTrue(c1.json()["has_numbered_spaces"])
        self.assertEqual(c1.json()["total_spaces"], 1)
        self.assertEqual(c1.json()["spaces"][0]["effective_price_per_hour"], 90.0)

        # Duplicate code fails with 409
        dup = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces",
            headers=self.owner1_headers,
            json={"space_code": "a-01", "vehicle_type": "car"},
        )
        self.assertEqual(dup.status_code, 409)

        # Bulk create 2 more bays in Zone A (zone total_capacity=4, now 3/4 used)
        bulk = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces/bulk",
            headers=self.owner1_headers,
            json={
                "floor_id": self.floor_id,
                "zone_id": self.zone_id,
                "prefix": "A-",
                "start_number": 2,
                "count": 2,
                "pad_width": 2,
                "row_label": "Row A",
                "vehicle_type": "both",
            },
        )
        self.assertEqual(bulk.status_code, 201, bulk.text)
        self.assertEqual(bulk.json()["total_spaces"], 3)
        codes = {s["space_code"]: s for s in bulk.json()["spaces"]}
        # Inherits zone override (70.0) when space override is omitted
        self.assertEqual(codes["A-02"]["effective_price_per_hour"], 70.0)

        # Exceeding zone capacity (3 + 2 > 4) must fail 422
        over_zone = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces/bulk",
            headers=self.owner1_headers,
            json={
                "floor_id": self.floor_id,
                "zone_id": self.zone_id,
                "prefix": "A-",
                "start_number": 10,
                "count": 2,
                "pad_width": 2,
                "vehicle_type": "car",
            },
        )
        self.assertEqual(over_zone.status_code, 422)

        # Add 1 bike-only space directly at lot level (no zone -> inherits lot price 50.0)
        bike_res = self.client.post(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces",
            headers=self.owner1_headers,
            json={
                "space_code": "B-01",
                "row_label": "Bike Bay",
                "display_order": 10,
                "vehicle_type": "bike",
                "is_active": True,
                "availability_status": "available",
            },
        )
        self.assertEqual(bike_res.status_code, 201, bike_res.text)
        b01 = next(s for s in bike_res.json()["spaces"] if s["space_code"] == "B-01")
        self.assertEqual(b01["effective_price_per_hour"], 50.0)

    def test_03_slot_states_lifecycle_concurrency_and_compatibility(self) -> None:
        st, en = _future_window(6, 2)
        map1 = self.client.get(
            f"/api/lots/{self.numbered_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        ).json()
        slots = {s["space_code"]: s for s in map1["spaces"]}
        self.assertEqual(slots["A-01"]["slot_state"], "available")
        self.assertEqual(slots["B-01"]["slot_state"], "unavailable")

        a01_id = slots["A-01"]["id"]
        a02_id = slots["A-02"]["id"]
        b01_id = slots["B-01"]["id"]

        # Incompatible vehicle type -> 422
        incompat = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": b01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(incompat.status_code, 422)

        # Multi-space hold with single space_id -> 422
        multi_err = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 2,
            },
        )
        self.assertEqual(multi_err.status_code, 422)

        # Driver 1 holds A-01 -> becomes "locked" (Yellow) and charges 2h * 90 = 180
        hold1 = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "vehicle_number": "UP16AB1234",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(hold1.status_code, 201, hold1.text)
        bk = hold1.json()
        self.assertEqual(bk["space_id"], a01_id)
        self.assertEqual(bk["space_code"], "A-01")
        self.assertEqual(bk["allocation_mode"], "numbered_space")
        self.assertAlmostEqual(bk["base_parking_amount_inr"], 180.0, places=2)

        map_locked = self.client.get(
            f"/api/lots/{self.numbered_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        ).json()
        locked_a01 = next(s for s in map_locked["spaces"] if s["space_code"] == "A-01")
        self.assertEqual(locked_a01["slot_state"], "locked")

        # Driver 2 tries to hold locked A-01 -> 409 Conflict
        hold_dup = self.client.post(
            "/api/bookings/hold",
            headers=self.drv2_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(hold_dup.status_code, 409)

        # Confirm payment -> A-01 becomes "booked" (Red)
        pay_res = self.client.post(
            f"/api/bookings/{bk['id']}/pay",
            headers=self.drv1_headers,
            json={"payment_method": "test_upi", "simulate_outcome": "success"},
        )
        self.assertEqual(pay_res.status_code, 200, pay_res.text)
        self.assertEqual(pay_res.json()["status"], "confirmed")

        map_booked = self.client.get(
            f"/api/lots/{self.numbered_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        ).json()
        booked_a01 = next(s for s in map_booked["spaces"] if s["space_code"] == "A-01")
        self.assertEqual(booked_a01["slot_state"], "booked")

        # Owner monitor endpoint includes active booking reference
        owner_map = self.client.get(
            f"/api/owner/facilities/{self.numbered_lot_id}/spaces",
            headers=self.owner1_headers,
        ).json()
        mon_a01 = next(s for s in owner_map["spaces"] if s["space_code"] == "A-01")
        self.assertIsNotNone(mon_a01["active_booking"])
        self.assertEqual(mon_a01["active_booking"]["booking_reference"], bk["booking_reference"])

        # Cannot delete space with active booking -> 409
        del_busy = self.client.delete(
            f"/api/owner/spaces/{a01_id}",
            headers=self.owner1_headers,
        )
        self.assertEqual(del_busy.status_code, 409)

        # Cancel booking -> A-01 returns to "available" (Green)
        can_res = self.client.post(
            f"/api/bookings/{bk['id']}/cancel",
            headers=self.drv1_headers,
            json={"reason": "Plan changed"},
        )
        self.assertEqual(can_res.status_code, 200, can_res.text)

        map_free = self.client.get(
            f"/api/lots/{self.numbered_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        ).json()
        free_a01 = next(s for s in map_free["spaces"] if s["space_code"] == "A-01")
        self.assertEqual(free_a01["slot_state"], "available")

        # Owner toggles A-02 to maintenance -> "unavailable" (Grey) & blocks hold with 422
        maint = self.client.patch(
            f"/api/owner/spaces/{a02_id}/status",
            headers=self.owner1_headers,
            json={"availability_status": "maintenance"},
        )
        self.assertEqual(maint.status_code, 200, maint.text)
        maint_a02 = next(s for s in maint.json()["spaces"] if s["space_code"] == "A-02")
        self.assertEqual(maint_a02["slot_state"], "unavailable")

        hold_maint = self.client.post(
            "/api/bookings/hold",
            headers=self.drv2_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a02_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(hold_maint.status_code, 422)

    def test_04_payment_failure_hold_expiration_and_overlap_safety(self) -> None:
        from backend.database import SessionLocal
        from backend.models import Booking

        st, en = _future_window(10, 2)
        st_overlap, en_overlap = _future_window(11, 2)
        map_res = self.client.get(
            f"/api/lots/{self.numbered_lot_id}/spaces",
            params={"start_time": st, "end_time": en, "vehicle_type": "car"},
        ).json()
        a01_id = next(s["id"] for s in map_res["spaces"] if s["space_code"] == "A-01")

        # Hold A-01 -> payment failure releases lock & issues no QR
        h1 = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(h1.status_code, 201)
        bk1 = h1.json()
        self.assertIsNone(bk1["qr_token"])

        overlap_fail = self.client.post(
            "/api/bookings/hold",
            headers=self.drv2_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st_overlap,
                "end_time": en_overlap,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(overlap_fail.status_code, 409)

        fail_pay = self.client.post(
            f"/api/bookings/{bk1['id']}/pay",
            headers=self.drv1_headers,
            json={"payment_method": "test_upi", "simulate_outcome": "fail"},
        )
        self.assertEqual(fail_pay.status_code, 200)
        self.assertEqual(fail_pay.json()["status"], "failed")
        self.assertIsNone(fail_pay.json()["qr_token"])

        # Expired hold automatically frees slot
        h2 = self.client.post(
            "/api/bookings/hold",
            headers=self.drv2_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(h2.status_code, 201)
        bk2_id = h2.json()["id"]
        with SessionLocal() as db:
            row = db.query(Booking).filter(Booking.id == bk2_id).first()
            row.hold_expires_at = datetime(2020, 1, 1, 0, 0, 0)
            db.commit()

        h3 = self.client.post(
            "/api/bookings/hold",
            headers=self.drv1_headers,
            json={
                "lot_id": self.numbered_lot_id,
                "space_id": a01_id,
                "start_time": st,
                "end_time": en,
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(h3.status_code, 201)


if __name__ == "__main__":
    unittest.main(verbosity=2)
