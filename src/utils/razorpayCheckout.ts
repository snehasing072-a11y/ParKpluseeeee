import {
  createRazorpayOrder,
  recordRazorpayFailure,
  verifyRazorpayPayment,
} from '../api/client';
import type { BookingRecord } from '../types/parking';

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayFailureEvent {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', cb: (response: RazorpayFailureEvent) => void) => void;
}

interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let razorpayScriptPromise: Promise<void> | null = null;

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }
  razorpayScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          razorpayScriptPromise = null;
          reject(new Error('Failed to load Razorpay Checkout SDK.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout SDK. Check network access or use Simulated Test Mode.'));
    };
    document.body.appendChild(script);
  });
  return razorpayScriptPromise;
}

export type RazorpayCheckoutResult =
  | { status: 'confirmed'; booking: BookingRecord }
  | { status: 'failed'; booking: BookingRecord | null; message: string }
  | { status: 'dismissed' };

export async function runRazorpayCheckoutFlow(bookingId: number): Promise<RazorpayCheckoutResult> {
  await loadRazorpayCheckoutScript();
  const order = await createRazorpayOrder(bookingId);
  const RazorpayCtor = window.Razorpay;
  if (!RazorpayCtor) {
    throw new Error('Razorpay Checkout SDK did not initialize.');
  }

  return new Promise<RazorpayCheckoutResult>((resolve) => {
    let settled = false;

    const rzp = new RazorpayCtor({
      key: order.key_id,
      amount: order.amount_paise,
      currency: order.currency,
      name: 'ParkPulse',
      description: order.description,
      order_id: order.order_id,
      prefill: {
        name: order.customer_name,
        email: order.customer_email,
      },
      notes: {
        booking_reference: order.booking_reference,
        facility: order.facility_name,
      },
      theme: {
        color: '#101828',
      },
      handler: async (response: RazorpaySuccessResponse) => {
        if (settled) return;
        settled = true;
        try {
          const verified = await verifyRazorpayPayment({
            booking_id: bookingId,
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
          });
          resolve({ status: 'confirmed', booking: verified });
        } catch (err) {
          resolve({
            status: 'failed',
            booking: null,
            message: err instanceof Error ? err.message : 'Razorpay payment verification failed.',
          });
        }
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          settled = true;
          resolve({ status: 'dismissed' });
        },
      },
    });

    rzp.on('payment.failed', async (event: RazorpayFailureEvent) => {
      if (settled) return;
      settled = true;
      const errInfo = event?.error;
      const msg = errInfo?.description || errInfo?.reason || 'Razorpay test payment declined.';
      try {
        const updated = await recordRazorpayFailure({
          booking_id: bookingId,
          razorpay_order_id: errInfo?.metadata?.order_id || order.order_id,
          razorpay_payment_id: errInfo?.metadata?.payment_id || null,
          error_code: errInfo?.code || null,
          error_description: msg,
          release_hold: false,
        });
        resolve({ status: 'failed', booking: updated, message: msg });
      } catch {
        resolve({ status: 'failed', booking: null, message: msg });
      }
    });

    rzp.open();
  });
}
