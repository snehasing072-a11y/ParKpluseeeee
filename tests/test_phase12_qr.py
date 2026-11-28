import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

_TMP_DIR = tempfile.TemporaryDirectory()
_TEST_DB_PATH = os.path.join(_TMP_DIR.name, "test_phase12.db")
_OUTBOX_DIR = Path(_TMP_DIR.name) / "outbox"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["PARK_DB_PATH"] = _TEST_DB_PATH
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase12-suite-only"
os.environ["ENVIRONMENT"] = "development"
os.environ["NODE_ENV"] = "development"
os.environ["PARK_ENV"] = "development"
os.environ["K_SERVICE"] = ""
os.environ["PARK_EMAIL_OUTBOX_DIR"] = str(_OUTBOX_DIR)

from fastapi.testclient import TestClient  # noqa: E402
from backend.database import SessionLocal  # noqa: E402
from backend.main import app  # noqa: E402
from backend.models import Booking, PaymentTransaction  # noqa: E402
from backend.security import rate_limiter  # noqa: E402


def _verify_email(client: TestClient, email: str) -> None:
    for p in sorted(_OUTBOX_DIR.glob("verify_*.json"), reverse=True):
        data = json.loads(p.read_text(encoding="utf-8"))
        if data.get("to") == email and data.get("token"):
            res = client.post("/api/auth/verify-email", json={"token": data["token"]})
            assert res.status_code == 200, res.text
            return
    raise AssertionError(f"Missing outbox token for {email}")


def _active_window(duration_hours: int = 2) -> tuple[str, str]:
    start = (datetime.now() + timedelta(minutes=2)).replace(second=0, microsecond=0)
    end = start + timedelta(hours=duration_hours)
    return start.strftime("%Y-%m-%dT%H:%M:%S"), end.strftime("%Y-%m-%dT%H:%M:%S")


def _future_window(hours_ahead: int = 6, duration_hours: int = 2) -> tuple[str, str]:
    start = (datetime.now() + timedelta(hours=hours_ahead)).replace(minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=duration_hours)
    return start.strftime("%Y-%m-%dT%H:%M:%S"), end.strftime("%Y-%m-%dT%H:%M:%S")


class Phase12QrVerificationTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        rate_limiter.reset()
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        r_o1 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "P12 Owner 1",
                "email": "p12_py_owner1@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_o1.status_code == 201, r_o1.text
        _verify_email(cls.client, "p12_py_owner1@example.com")
        cls.owner1_headers = {"Authorization": f"Bearer {r_o1.json()['access_token']}"}

        r_o2 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "P12 Owner 2",
                "email": "p12_py_owner2@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_o2.status_code == 201, r_o2.text
        _verify_email(cls.client, "p12_py_owner2@example.com")
        cls.owner2_headers = {"Authorization": f"Bearer {r_o2.json()['access_token']}"}

        r_drv = cls.client.post(
            "/api/auth/register",
            json={
                "name": "P12 Driver PrivateName",
                "email": "p12_py_driver@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv.status_code == 201, r_drv.text
        _verify_email(cls.client, "p12_py_driver@example.com")
        cls.drv_headers = {"Authorization": f"Bearer {r_drv.json()['access_token']}"}

        r_fac = cls.client.post(
            "/api/owner/facilities",
            headers=cls.owner1_headers,
            json={
                "name": "Py QR Smart Plaza",
                "address": "Alpha 2, Greater Noida",
                "area": "Alpha 2",
                "lot_type": "mall",
                "latitude": 28.475,
                "longitude": 77.504,
                "capacity": 10,
                "bookable_capacity": 8,
                "price_per_hour": 50,
                "supported_vehicles": "both",
                "opening_time": "00:00",
                "closing_time": "24:00",
                "is_24_hours": True,
                "is_active": True,
            },
        )
        assert r_fac.status_code == 201, r_fac.text
        cls.lot_id = r_fac.json()["id"]

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def test_qr_entry_exit_security_and_logs(self) -> None:
        s_str, e_str = _active_window(2)
        r_hold = self.client.post(
            "/api/bookings/hold",
            headers=self.drv_headers,
            json={
                "lot_id": self.lot_id,
                "start_time": s_str,
                "end_time": e_str,
                "vehicle_type": "car",
                "vehicle_number": "UP16AB1234",
                "spaces_reserved": 1,
            },
        )
        self.assertEqual(r_hold.status_code, 201, r_hold.text)
        held = r_hold.json()
        self.assertIsNone(held["qr_token"])

        r_pay = self.client.post(
            f"/api/bookings/{held['id']}/pay",
            headers=self.drv_headers,
            json={"payment_method": "test_upi", "simulate_outcome": "success"},
        )
        self.assertEqual(r_pay.status_code, 200, r_pay.text)
        confirmed = r_pay.json()
        token = confirmed["qr_token"]
        self.assertTrue(token.startswith(f"PPQR1.{confirmed['id']}."))
        self.assertNotIn("p12_py_driver", token)
        self.assertNotIn("PrivateName", token)
        self.assertNotIn("UP16AB1234", token)

        # Tampered token rejected
        tampered = token[:-4] + ("1111" if token.endswith("0000") else "0000")
        r_tamper = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": tampered, "action": "check_in"},
        )
        self.assertEqual(r_tamper.status_code, 400)

        # Unauthorized owner rejected
        r_other = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner2_headers,
            json={"qr_token": token, "action": "check_in"},
        )
        self.assertEqual(r_other.status_code, 403)

        # Check-in succeeds
        r_in = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": token, "action": "check_in"},
        )
        self.assertEqual(r_in.status_code, 200, r_in.text)
        self.assertEqual(r_in.json()["booking"]["status"], "checked_in")
        self.assertIsNotNone(r_in.json()["booking"]["checked_in_at"])

        # Duplicate check-in rejected
        r_dup = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": token, "action": "check_in"},
        )
        self.assertEqual(r_dup.status_code, 409)

        # Same QR used for check-out succeeds & invalidates QR
        r_out = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": token, "action": "check_out"},
        )
        self.assertEqual(r_out.status_code, 200, r_out.text)
        self.assertEqual(r_out.json()["booking"]["status"], "completed")
        self.assertIsNotNone(r_out.json()["booking"]["checked_out_at"])

        # Reuse after exit fails
        r_reuse = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": token, "action": "check_out"},
        )
        self.assertEqual(r_reuse.status_code, 409)

        # Unpaid & future/expired bookings
        fs, fe = _future_window(6, 2)
        r_fh = self.client.post(
            "/api/bookings/hold",
            headers=self.drv_headers,
            json={"lot_id": self.lot_id, "start_time": fs, "end_time": fe, "vehicle_type": "car", "spaces_reserved": 1},
        )
        f_id = r_fh.json()["id"]
        f_conf = self.client.post(
            f"/api/bookings/{f_id}/pay",
            headers=self.drv_headers,
            json={"payment_method": "test_card", "simulate_outcome": "success"},
        ).json()

        r_early = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": f_conf["qr_token"], "action": "check_in"},
        )
        self.assertEqual(r_early.status_code, 409)

        db = SessionLocal()
        try:
            tx = db.query(PaymentTransaction).filter(PaymentTransaction.booking_id == f_id).first()
            tx.status = "simulated_failed"
            db.commit()
        finally:
            db.close()

        r_unpaid = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": f_conf["qr_token"], "action": "check_in"},
        )
        self.assertEqual(r_unpaid.status_code, 402)

        db = SessionLocal()
        try:
            tx = db.query(PaymentTransaction).filter(PaymentTransaction.booking_id == f_id).first()
            tx.status = "simulated_succeeded"
            bk = db.query(Booking).filter(Booking.id == f_id).first()
            bk.start_time = datetime.now() - timedelta(hours=5)
            bk.end_time = datetime.now() - timedelta(hours=3)
            db.commit()
        finally:
            db.close()

        r_expired = self.client.post(
            "/api/owner/bookings/verify-qr",
            headers=self.owner1_headers,
            json={"qr_token": f_conf["qr_token"], "action": "check_in"},
        )
        self.assertEqual(r_expired.status_code, 409)

        # Logs verify
        r_logs = self.client.get(f"/api/owner/qr-logs?lot_id={self.lot_id}", headers=self.owner1_headers)
        self.assertEqual(r_logs.status_code, 200)
        logs_data = r_logs.json()
        self.assertGreaterEqual(logs_data["accepted_count"], 2)
        self.assertGreaterEqual(logs_data["rejected_count"], 4)


if __name__ == "__main__":
    unittest.main()
