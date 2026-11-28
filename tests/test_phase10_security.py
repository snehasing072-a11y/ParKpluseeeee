import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
_TEST_DB_PATH = os.path.join(_TMP_DIR.name, "test_phase10.db")
_OUTBOX_DIR = Path(_TMP_DIR.name) / "outbox"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["PARK_DB_PATH"] = _TEST_DB_PATH
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase10-suite-only"
os.environ["PARK_RATE_LIMIT_AUTH_MAX"] = "4"
os.environ["PARK_RATE_LIMIT_WINDOW_SECONDS"] = "60"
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


class Phase10SecurityReadinessSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        rate_limiter.reset()
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        r_drv = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase10 Driver",
                "email": "p10_driver@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv.status_code == 201, r_drv.text
        _verify_email(cls.client, "p10_driver@example.com")
        cls.driver_headers = {"Authorization": f"Bearer {r_drv.json()['access_token']}"}

        r_own = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase10 Owner",
                "email": "p10_owner@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_own.status_code == 201, r_own.text
        _verify_email(cls.client, "p10_owner@example.com")
        cls.owner_headers = {"Authorization": f"Bearer {r_own.json()['access_token']}"}
        rate_limiter.reset()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def test_01_security_headers_and_health_readiness(self) -> None:
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(health.headers.get("referrer-policy"), "strict-origin-when-cross-origin")
        self.assertTrue(health.headers.get("x-request-id"))
        self.assertIsNotNone(health.headers.get("x-process-time-ms"))
        body = health.json()
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["auth_secret_configured"])

        sess = self.client.get("/api/auth/session")
        self.assertEqual(sess.status_code, 200)
        self.assertEqual(sess.headers.get("cache-control"), "no-store")

    def test_02_seed_endpoint_requires_admin_and_csrf_enforced(self) -> None:
        with TestClient(app) as anon_client:
            self.assertEqual(anon_client.post("/api/seed").status_code, 401)
            # Login via cookie on anon_client, then attempt POST without X-Requested-With or Origin
            login_res = anon_client.post(
                "/api/auth/login",
                json={"email": "p10_driver@example.com", "password": "Password123!"},
            )
            self.assertEqual(login_res.status_code, 200)
            csrf_fail = anon_client.post("/api/auth/logout")
            self.assertEqual(csrf_fail.status_code, 403)

            csrf_ok = anon_client.post(
                "/api/auth/logout",
                headers={"X-Requested-With": "XMLHttpRequest"},
            )
            self.assertEqual(csrf_ok.status_code, 200)

        self.assertEqual(
            self.client.post("/api/seed", headers=self.driver_headers).status_code,
            403,
        )

    def test_03_single_slot_booking_capacity_concurrency_safety_and_sqli_guard(self) -> None:
        # SQLi-like payload in discover destination should safely return 422 or clean results, never 500
        sqli_res = self.client.get(
            "/api/discover",
            params={"destination": "' OR 1=1; --", "arrival_date": "2027-01-15", "arrival_time": "10:00"},
        )
        self.assertIn(sqli_res.status_code, {200, 422})

        # Create 1-bookable-capacity facility and confirm second overlapping hold fails cleanly with 409
        fac = self.client.post(
            "/api/owner/facilities",
            headers=self.owner_headers,
            json={
                "name": "Phase10 Single Slot Bay",
                "address": "Beta 2, Greater Noida",
                "area": "Beta 2",
                "lot_type": "office",
                "latitude": 28.481,
                "longitude": 77.515,
                "capacity": 5,
                "bookable_capacity": 1,
                "price_per_hour": 40,
                "supported_vehicles": "car",
                "opening_time": "00:00",
                "closing_time": "24:00",
                "is_24_hours": True,
                "is_active": True,
            },
        )
        self.assertEqual(fac.status_code, 201, fac.text)
        lot_id = fac.json()["id"]

        st = (datetime.now() + timedelta(hours=6)).replace(minute=0, second=0, microsecond=0)
        en = st + timedelta(hours=2)
        payload = {
            "lot_id": lot_id,
            "start_time": st.isoformat(timespec="seconds"),
            "end_time": en.isoformat(timespec="seconds"),
            "vehicle_type": "car",
            "spaces_reserved": 1,
        }
        h1 = self.client.post("/api/bookings/hold", headers=self.driver_headers, json=payload)
        self.assertEqual(h1.status_code, 201, h1.text)
        h2 = self.client.post("/api/bookings/hold", headers=self.driver_headers, json=payload)
        self.assertEqual(h2.status_code, 409)

    def test_04_auth_rate_limiting_returns_429(self) -> None:
        rate_limiter.reset()
        headers = {"X-Forwarded-For": "203.0.113.77"}
        for idx in range(4):
            res = self.client.post(
                "/api/auth/login",
                headers=headers,
                json={"email": "p10_driver@example.com", "password": f"WrongPass{idx}!"},
            )
            self.assertEqual(res.status_code, 401)
            self.assertEqual(res.headers.get("x-ratelimit-limit"), "4")

        blocked = self.client.post(
            "/api/auth/login",
            headers=headers,
            json={"email": "p10_driver@example.com", "password": "Password123!"},
        )
        self.assertEqual(blocked.status_code, 429)
        self.assertTrue(int(blocked.headers.get("retry-after", "0")) >= 1)


if __name__ == "__main__":
    unittest.main()
