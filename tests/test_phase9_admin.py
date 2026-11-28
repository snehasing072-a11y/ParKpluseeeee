import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
_TEST_DB_PATH = os.path.join(_TMP_DIR.name, "test_phase9.db")
_OUTBOX_DIR = Path(_TMP_DIR.name) / "outbox"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["PARK_DB_PATH"] = _TEST_DB_PATH
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase9-suite-only"
os.environ["PARK_ADMIN_EMAIL"] = "admin_p9@parkpulse.test"
os.environ["PARK_ADMIN_PASSWORD"] = "AdminStrongPass99!"
os.environ["ENVIRONMENT"] = "development"
os.environ["NODE_ENV"] = "development"
os.environ["PARK_ENV"] = "development"
os.environ["K_SERVICE"] = ""
os.environ["PARK_EMAIL_OUTBOX_DIR"] = str(_OUTBOX_DIR)

from fastapi.testclient import TestClient  # noqa: E402
from backend.main import app  # noqa: E402


def _verify_email(client: TestClient, email: str) -> None:
    for p in sorted(_OUTBOX_DIR.glob("verify_*.json"), reverse=True):
        data = json.loads(p.read_text(encoding="utf-8"))
        if data.get("to") == email and data.get("token"):
            res = client.post("/api/auth/verify-email", json={"token": data["token"]})
            assert res.status_code == 200, res.text
            return
    raise AssertionError(f"Missing outbox token for {email}")


class Phase9AdminTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        # Register driver & owner
        r_drv = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase9 Driver",
                "email": "p9_driver@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv.status_code == 201, r_drv.text
        _verify_email(cls.client, "p9_driver@example.com")
        cls.driver_id = r_drv.json()["user"]["id"]
        cls.driver_token = r_drv.json()["access_token"]
        cls.driver_headers = {"Authorization": f"Bearer {cls.driver_token}"}

        r_own = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase9 Owner",
                "email": "p9_owner@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_own.status_code == 201, r_own.text
        _verify_email(cls.client, "p9_owner@example.com")
        cls.owner_id = r_own.json()["user"]["id"]
        cls.owner_headers = {"Authorization": f"Bearer {r_own.json()['access_token']}"}

        # Login seeded admin from env
        r_adm = cls.client.post(
            "/api/auth/login",
            json={
                "email": "admin_p9@parkpulse.test",
                "password": "AdminStrongPass99!",
            },
        )
        assert r_adm.status_code == 200, r_adm.text
        cls.admin_id = r_adm.json()["user"]["id"]
        cls.admin_headers = {"Authorization": f"Bearer {r_adm.json()['access_token']}"}

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def test_01_rbac_and_public_admin_registration_blocked(self) -> None:
        reg_admin = self.client.post(
            "/api/auth/register",
            json={
                "name": "Rogue Admin",
                "email": "rogue@example.com",
                "password": "Password123!",
                "role": "admin",
            },
        )
        self.assertEqual(reg_admin.status_code, 422)

        with TestClient(app) as anon_client:
            self.assertEqual(anon_client.get("/api/admin/overview").status_code, 401)
        self.assertEqual(self.client.get("/api/admin/overview", headers=self.driver_headers).status_code, 403)
        self.assertEqual(self.client.get("/api/admin/overview", headers=self.owner_headers).status_code, 403)
        self.assertEqual(self.client.get("/api/admin/users", headers=self.driver_headers).status_code, 403)

    def test_02_overview_analytics_suspicious_and_incidents(self) -> None:
        # Owner creates a facility and driver makes a confirmed booking + owner cancels as facility issue -> incident
        fac_res = self.client.post(
            "/api/owner/facilities",
            headers=self.owner_headers,
            json={
                "name": "Phase9 Governance Plaza",
                "address": "Alpha 2 Sector, Greater Noida",
                "area": "Alpha 2",
                "lot_type": "office",
                "latitude": 28.4744,
                "longitude": 77.504,
                "capacity": 40,
                "bookable_capacity": 20,
                "price_per_hour": 60,
                "supported_vehicles": "both",
                "opening_time": "00:00",
                "closing_time": "24:00",
                "is_24_hours": True,
                "is_active": True,
            },
        )
        self.assertEqual(fac_res.status_code, 201, fac_res.text)
        lot_id = fac_res.json()["id"]

        # Create 2 failed payment attempts to trigger suspicious_activities signal
        start_dt = (datetime.now() + timedelta(hours=5)).replace(minute=0, second=0, microsecond=0)
        for idx in range(2):
            st = start_dt + timedelta(hours=idx * 3)
            en = st + timedelta(hours=2)
            hold = self.client.post(
                "/api/bookings/hold",
                headers=self.driver_headers,
                json={
                    "lot_id": lot_id,
                    "start_time": st.isoformat(timespec="seconds"),
                    "end_time": en.isoformat(timespec="seconds"),
                    "vehicle_type": "car",
                    "spaces_reserved": 1,
                },
            )
            self.assertEqual(hold.status_code, 201, hold.text)
            fail_pay = self.client.post(
                f"/api/bookings/{hold.json()['id']}/pay",
                headers=self.driver_headers,
                json={"payment_method": "test_upi", "simulate_outcome": "fail"},
            )
            self.assertEqual(fail_pay.status_code, 200, fail_pay.text)

        # Create 1 successful booking and cancel by owner as facility issue -> generates incident
        st_ok = start_dt + timedelta(hours=10)
        en_ok = st_ok + timedelta(hours=2)
        hold_ok = self.client.post(
            "/api/bookings/hold",
            headers=self.driver_headers,
            json={
                "lot_id": lot_id,
                "start_time": st_ok.isoformat(timespec="seconds"),
                "end_time": en_ok.isoformat(timespec="seconds"),
                "vehicle_type": "car",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(hold_ok.status_code, 201, hold_ok.text)
        booking_id = hold_ok.json()["id"]
        pay_ok = self.client.post(
            f"/api/bookings/{booking_id}/pay",
            headers=self.driver_headers,
            json={"payment_method": "test_card", "simulate_outcome": "success"},
        )
        self.assertEqual(pay_ok.status_code, 200, pay_ok.text)

        owner_canc = self.client.post(
            f"/api/owner/bookings/{booking_id}/cancel",
            headers=self.owner_headers,
            json={"reason": "Gate maintenance emergency", "is_facility_issue": True},
        )
        self.assertEqual(owner_canc.status_code, 200, owner_canc.text)

        ov_res = self.client.get("/api/admin/overview", headers=self.admin_headers)
        self.assertEqual(ov_res.status_code, 200, ov_res.text)
        ov = ov_res.json()

        self.assertGreaterEqual(ov["summary"]["total_bookings"], 3)
        self.assertGreaterEqual(ov["summary"]["cancelled_bookings"], 1)
        self.assertGreaterEqual(ov["summary"]["total_refunded_inr"], 1.0)
        self.assertEqual(len(ov["booking_trends"]), 14)
        self.assertEqual(len(ov["weekly_trends"]), 8)
        self.assertEqual(len(ov["monthly_trends"]), 6)
        self.assertGreaterEqual(len(ov["payment_status_breakdown"]), 1)
        self.assertGreaterEqual(len(ov["recent_bookings"]), 3)
        self.assertGreaterEqual(len(ov["reported_issues"]), 1)
        self.assertTrue(
            any(
                s["user_id"] == self.driver_id and s["signal_type"] == "repeated_payment_failures"
                for s in ov["suspicious_activities"]
            )
        )

        # Update incident status
        inc_id = ov["reported_issues"][0]["id"]
        inc_patch = self.client.patch(
            f"/api/admin/incidents/{inc_id}",
            headers=self.admin_headers,
            json={"status": "resolved"},
        )
        self.assertEqual(inc_patch.status_code, 200, inc_patch.text)
        self.assertEqual(inc_patch.json()["status"], "resolved")

        # Toggle facility status
        fac_patch = self.client.patch(
            f"/api/admin/facilities/{lot_id}/status",
            headers=self.admin_headers,
            json={"is_active": False},
        )
        self.assertEqual(fac_patch.status_code, 200, fac_patch.text)
        self.assertFalse(fac_patch.json()["is_active"])

    def test_03_user_management_suspension_and_self_protection(self) -> None:
        # Cannot self-suspend or self-demote
        self_susp = self.client.patch(
            f"/api/admin/users/{self.admin_id}",
            headers=self.admin_headers,
            json={"is_active": False},
        )
        self.assertEqual(self_susp.status_code, 400)

        self_demote = self.client.patch(
            f"/api/admin/users/{self.admin_id}",
            headers=self.admin_headers,
            json={"role": "driver"},
        )
        self.assertEqual(self_demote.status_code, 400)

        # Suspend driver
        susp = self.client.patch(
            f"/api/admin/users/{self.driver_id}",
            headers=self.admin_headers,
            json={"is_active": False},
        )
        self.assertEqual(susp.status_code, 200, susp.text)
        self.assertFalse(susp.json()["is_active"])

        # Suspended user token and login are both rejected with 403
        me_blocked = self.client.get("/api/auth/me", headers=self.driver_headers)
        self.assertEqual(me_blocked.status_code, 403)
        login_blocked = self.client.post(
            "/api/auth/login",
            json={"email": "p9_driver@example.com", "password": "Password123!"},
        )
        self.assertEqual(login_blocked.status_code, 403)

        # Filter suspended users
        susp_list = self.client.get(
            "/api/admin/users",
            headers=self.admin_headers,
            params={"status": "suspended", "search": "p9_driver"},
        )
        self.assertEqual(susp_list.status_code, 200)
        self.assertEqual(len(susp_list.json()), 1)

        # Reactivate driver
        react = self.client.patch(
            f"/api/admin/users/{self.driver_id}",
            headers=self.admin_headers,
            json={"is_active": True},
        )
        self.assertEqual(react.status_code, 200)
        self.assertTrue(react.json()["is_active"])
        self.assertEqual(self.client.get("/api/auth/me", headers=self.driver_headers).status_code, 200)


if __name__ == "__main__":
    unittest.main()
