import hashlib
import hmac
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Configure an isolated temporary SQLite database before importing backend modules
_TMP_DIR = tempfile.TemporaryDirectory()
_OUTBOX_DIR = Path(_TMP_DIR.name) / "outbox"
os.environ["PARK_DB_PATH"] = os.path.join(_TMP_DIR.name, "test_phase7.db")
os.environ["PARK_AUTH_SECRET"] = "test-secret-key-for-phase7-suite-only"
os.environ["ENVIRONMENT"] = "development"
os.environ["NODE_ENV"] = "development"
os.environ["PARK_ENV"] = "development"
os.environ["K_SERVICE"] = ""
os.environ["PARK_EMAIL_OUTBOX_DIR"] = str(_OUTBOX_DIR)

from fastapi.testclient import TestClient  # noqa: E402
import backend.bookings as bookings_mod  # noqa: E402
from backend.main import app  # noqa: E402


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


def _sign_checkout(order_id: str, payment_id: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), f"{order_id}|{payment_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def _sign_webhook(raw_body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


class Phase7RazorpayTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()

        # Register owner and two drivers
        r_owner = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Phase7 Owner",
                "email": "p7_owner@example.com",
                "password": "Password123!",
                "role": "owner",
            },
        )
        assert r_owner.status_code == 201, r_owner.text
        _verify_email(cls.client, "p7_owner@example.com")
        cls.owner_headers = {"Authorization": f"Bearer {r_owner.json()['access_token']}"}

        r_fac = cls.client.post(
            "/api/owner/facilities",
            headers=cls.owner_headers,
            json={
                "name": "Phase7 Test Plaza",
                "address": "Plot 9, Knowledge Park II, Greater Noida",
                "area": "Knowledge Park II",
                "lot_type": "office",
                "latitude": 28.4622,
                "longitude": 77.4956,
                "capacity": 40,
                "bookable_capacity": 20,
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

        r_drv1 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Driver One",
                "email": "p7_driver1@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv1.status_code == 201, r_drv1.text
        _verify_email(cls.client, "p7_driver1@example.com")
        cls.drv1_headers = {"Authorization": f"Bearer {r_drv1.json()['access_token']}"}

        r_drv2 = cls.client.post(
            "/api/auth/register",
            json={
                "name": "Driver Two",
                "email": "p7_driver2@example.com",
                "password": "Password123!",
                "role": "driver",
            },
        )
        assert r_drv2.status_code == 201, r_drv2.text
        _verify_email(cls.client, "p7_driver2@example.com")
        cls.drv2_headers = {"Authorization": f"Bearer {r_drv2.json()['access_token']}"}

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client_cm.__exit__(None, None, None)
        _TMP_DIR.cleanup()

    def _create_hold(self, headers: dict, hours_ahead: int = 5) -> dict:
        start_s, end_s = _future_window(hours_ahead=hours_ahead, duration_hours=2)
        res = self.client.post(
            "/api/bookings/hold",
            headers=headers,
            json={
                "lot_id": self.lot_id,
                "start_time": start_s,
                "end_time": end_s,
                "vehicle_type": "car",
                "spaces_reserved": 1,
                "redeem_points": 0,
            },
        )
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()

    def test_01_live_key_blocked_and_prod_simulated_disabled(self) -> None:
        with patch.dict(
            os.environ,
            {
                "RAZORPAY_KEY_ID": "rzp_live_blocked123",
                "RAZORPAY_KEY_SECRET": "secret123",
                "ENVIRONMENT": "production",
                "PARK_ALLOW_SIMULATED_PAYMENTS": "",
            },
        ):
            cfg = self.client.get("/api/payments/config").json()
            self.assertFalse(cfg["razorpay_enabled"])
            self.assertEqual(cfg["razorpay_mode"], "blocked_live_key")
            self.assertFalse(cfg["fallback_simulated_enabled"])

            hold = self._create_hold(self.drv1_headers, hours_ahead=4)
            # Simulated payment must be 403 in production
            r_sim = self.client.post(
                f"/api/bookings/{hold['id']}/pay",
                headers=self.drv1_headers,
                json={"payment_method": "test_upi", "simulate_outcome": "success"},
            )
            self.assertEqual(r_sim.status_code, 403)

            # Live key order must fail with 503
            r_ord = self.client.post(
                "/api/payments/razorpay/order",
                headers=self.drv1_headers,
                json={"booking_id": hold["id"]},
            )
            self.assertEqual(r_ord.status_code, 503)

    def test_02_order_verify_idempotency_and_refund_flow(self) -> None:
        test_secret = "rzp_test_secret_abc123"
        with patch.dict(
            os.environ,
            {
                "RAZORPAY_KEY_ID": "rzp_test_parkpulse123",
                "RAZORPAY_KEY_SECRET": test_secret,
                "RAZORPAY_WEBHOOK_SECRET": "whsec_test_123",
                "ENVIRONMENT": "development",
            },
        ):
            cfg = self.client.get("/api/payments/config").json()
            self.assertTrue(cfg["razorpay_enabled"])
            self.assertEqual(cfg["razorpay_mode"], "razorpay_test")
            self.assertTrue(cfg["webhook_configured"])

            hold = self._create_hold(self.drv1_headers, hours_ahead=6)
            expected_paise = int(round(hold["total_amount_inr"] * 100))

            with patch.object(
                bookings_mod,
                "create_razorpay_order",
                return_value={"id": "order_test_001", "status": "created", "amount": expected_paise},
            ) as mock_create_order:
                # Wrong driver cannot create order
                r_forbidden = self.client.post(
                    "/api/payments/razorpay/order",
                    headers=self.drv2_headers,
                    json={"booking_id": hold["id"]},
                )
                self.assertEqual(r_forbidden.status_code, 403)

                r_ord1 = self.client.post(
                    "/api/payments/razorpay/order",
                    headers=self.drv1_headers,
                    json={"booking_id": hold["id"]},
                )
                self.assertEqual(r_ord1.status_code, 200, r_ord1.text)
                self.assertEqual(r_ord1.json()["order_id"], "order_test_001")
                self.assertEqual(r_ord1.json()["amount_paise"], expected_paise)

                # Idempotent order reuse on retry
                r_ord2 = self.client.post(
                    "/api/payments/razorpay/order",
                    headers=self.drv1_headers,
                    json={"booking_id": hold["id"]},
                )
                self.assertEqual(r_ord2.status_code, 200)
                self.assertEqual(r_ord2.json()["order_id"], "order_test_001")
                self.assertEqual(mock_create_order.call_count, 1)

            # Tampered signature must return 400 and record razorpay_failed
            r_bad_sig = self.client.post(
                "/api/payments/razorpay/verify",
                headers=self.drv1_headers,
                json={
                    "booking_id": hold["id"],
                    "razorpay_order_id": "order_test_001",
                    "razorpay_payment_id": "pay_bad_001",
                    "razorpay_signature": "0" * 64,
                },
            )
            self.assertEqual(r_bad_sig.status_code, 400)

            valid_sig = _sign_checkout("order_test_001", "pay_test_001", test_secret)
            with patch.object(
                bookings_mod,
                "fetch_razorpay_payment",
                return_value={
                    "id": "pay_test_001",
                    "order_id": "order_test_001",
                    "status": "captured",
                    "method": "upi",
                    "amount": expected_paise,
                },
            ):
                r_ver1 = self.client.post(
                    "/api/payments/razorpay/verify",
                    headers=self.drv1_headers,
                    json={
                        "booking_id": hold["id"],
                        "razorpay_order_id": "order_test_001",
                        "razorpay_payment_id": "pay_test_001",
                        "razorpay_signature": valid_sig,
                    },
                )
                self.assertEqual(r_ver1.status_code, 200, r_ver1.text)
                bk = r_ver1.json()
                self.assertEqual(bk["status"], "confirmed")
                self.assertEqual(bk["payment_gateway"], "razorpay")
                self.assertEqual(bk["razorpay_order_id"], "order_test_001")
                self.assertEqual(bk["razorpay_payment_id"], "pay_test_001")
                self.assertTrue(bk["qr_token"])

                # Duplicate verify must be idempotent
                r_ver2 = self.client.post(
                    "/api/payments/razorpay/verify",
                    headers=self.drv1_headers,
                    json={
                        "booking_id": hold["id"],
                        "razorpay_order_id": "order_test_001",
                        "razorpay_payment_id": "pay_test_001",
                        "razorpay_signature": valid_sig,
                    },
                )
                self.assertEqual(r_ver2.status_code, 200)
                self.assertEqual(r_ver2.json()["qr_token"], bk["qr_token"])

            # Cancel booking (> 30 min ahead -> free 100% refund) triggers Razorpay refund
            with patch.object(
                bookings_mod,
                "refund_razorpay_payment",
                return_value={"id": "rfnd_test_001", "status": "processed", "amount": expected_paise},
            ) as mock_refund:
                r_can = self.client.post(
                    f"/api/bookings/{hold['id']}/cancel",
                    headers=self.drv1_headers,
                    json={"reason": "Trip cancelled"},
                )
                self.assertEqual(r_can.status_code, 200, r_can.text)
                cancelled = r_can.json()
                self.assertEqual(cancelled["status"], "cancelled")
                self.assertEqual(cancelled["refund_reference"], "rfnd_test_001")
                self.assertEqual(cancelled["razorpay_refund_id"], "rfnd_test_001")
                self.assertEqual(cancelled["payment_status"], "razorpay_refunded")
                self.assertEqual(mock_refund.call_count, 1)

    def test_03_failure_endpoint_and_webhook_and_payment_history(self) -> None:
        test_secret = "rzp_test_secret_abc123"
        wh_secret = "whsec_test_123"
        with patch.dict(
            os.environ,
            {
                "RAZORPAY_KEY_ID": "rzp_test_parkpulse123",
                "RAZORPAY_KEY_SECRET": test_secret,
                "RAZORPAY_WEBHOOK_SECRET": wh_secret,
                "ENVIRONMENT": "development",
            },
        ):
            hold_fail = self._create_hold(self.drv2_headers, hours_ahead=7)
            r_fail = self.client.post(
                "/api/payments/razorpay/fail",
                headers=self.drv2_headers,
                json={
                    "booking_id": hold_fail["id"],
                    "razorpay_order_id": "order_fail_002",
                    "razorpay_payment_id": "pay_fail_002",
                    "error_code": "BAD_REQUEST_ERROR",
                    "error_description": "Bank declined test transaction",
                    "release_hold": True,
                },
            )
            self.assertEqual(r_fail.status_code, 200, r_fail.text)
            self.assertEqual(r_fail.json()["status"], "failed")

            # Webhook confirmation flow on another hold
            hold_wh = self._create_hold(self.drv2_headers, hours_ahead=8)
            expected_paise = int(round(hold_wh["total_amount_inr"] * 100))
            with patch.object(
                bookings_mod,
                "create_razorpay_order",
                return_value={"id": "order_wh_003", "status": "created", "amount": expected_paise},
            ):
                r_ord = self.client.post(
                    "/api/payments/razorpay/order",
                    headers=self.drv2_headers,
                    json={"booking_id": hold_wh["id"]},
                )
                self.assertEqual(r_ord.status_code, 200)

            wh_body = json.dumps(
                {
                    "event": "payment.captured",
                    "payload": {
                        "payment": {
                            "entity": {
                                "id": "pay_wh_003",
                                "order_id": "order_wh_003",
                                "status": "captured",
                                "method": "card",
                                "amount": expected_paise,
                                "notes": {"booking_id": str(hold_wh["id"])},
                            }
                        }
                    },
                }
            ).encode("utf-8")

            # Bad webhook signature rejected
            r_wh_bad = self.client.post(
                "/api/payments/razorpay/webhook",
                content=wh_body,
                headers={"X-Razorpay-Signature": "deadbeef", "X-Razorpay-Event-Id": "evt_003"},
            )
            self.assertEqual(r_wh_bad.status_code, 400)

            good_wh_sig = _sign_webhook(wh_body, wh_secret)
            r_wh1 = self.client.post(
                "/api/payments/razorpay/webhook",
                content=wh_body,
                headers={"X-Razorpay-Signature": good_wh_sig, "X-Razorpay-Event-Id": "evt_003"},
            )
            self.assertEqual(r_wh1.status_code, 200, r_wh1.text)
            self.assertEqual(r_wh1.json()["status"], "confirmed_via_webhook")

            # Replay same event ID -> already_processed
            r_wh2 = self.client.post(
                "/api/payments/razorpay/webhook",
                content=wh_body,
                headers={"X-Razorpay-Signature": good_wh_sig, "X-Razorpay-Event-Id": "evt_003"},
            )
            self.assertEqual(r_wh2.status_code, 200)
            self.assertEqual(r_wh2.json()["status"], "already_processed")

            # Verify booking is now confirmed
            r_detail = self.client.get(f"/api/bookings/{hold_wh['id']}", headers=self.drv2_headers)
            self.assertEqual(r_detail.status_code, 200)
            self.assertEqual(r_detail.json()["status"], "confirmed")

            # Check GET /api/payments/my for driver 2
            r_hist = self.client.get("/api/payments/my", headers=self.drv2_headers)
            self.assertEqual(r_hist.status_code, 200, r_hist.text)
            hist = r_hist.json()
            self.assertEqual(hist["summary"]["succeeded_charges_count"], 1)
            self.assertEqual(hist["summary"]["failed_charges_count"], 1)
            self.assertAlmostEqual(hist["summary"]["net_paid_inr"], hold_wh["total_amount_inr"], places=2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
