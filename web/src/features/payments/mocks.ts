import { http, HttpResponse } from 'msw';
import { mockLedgerStore, resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockErrorJson, paginateMockItems } from '@/features/properties/mocks';
import type { CancelPaymentValues, PaymentCreatePayload, PaymentUpdatePayload } from './schemas';

export { resetLedgerMocks as resetPaymentsMocks };

const BASE = '*/api/v1';

export const paymentsHandlers = [
  http.get(`${BASE}/payments`, ({ request }) => {
    const url = new URL(request.url);
    const tenancyId = url.searchParams.get('tenancy_id');
    const propertyId = url.searchParams.get('property_id');
    const mode = url.searchParams.get('mode');
    const includeCancelled = url.searchParams.get('include_cancelled') === 'true';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const items = mockLedgerStore.payments
      .filter((p) => {
        if (tenancyId && p.tenancy_id !== tenancyId) return false;
        if (propertyId && p.property_id !== propertyId) return false;
        if (mode && p.mode !== mode) return false;
        if (!includeCancelled && p.cancelled_at) return false;
        return true;
      })
      .map((p) => mockLedgerStore.toPaymentOut(p))
      .sort(
        (a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at)
      );

    return HttpResponse.json(paginateMockItems(items, cursor, limitParam));
  }),

  http.post(`${BASE}/payments`, async ({ request }) => {
    const body = (await request.json()) as PaymentCreatePayload;
    const idemKey = request.headers.get('Idempotency-Key')?.trim();
    const payloadHash = JSON.stringify(body);

    if (idemKey) {
      const existing = mockLedgerStore.idempotency.get(idemKey);
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          return mockErrorJson(
            409,
            'idempotency_key_reused',
            'Idempotency-Key cannot be reused with a different payload.'
          );
        }
        const replayed = mockLedgerStore.payments.find((p) => p.id === existing.paymentId);
        if (replayed) {
          return HttpResponse.json(mockLedgerStore.toPaymentOut(replayed), { status: 201 });
        }
      }
    }

    const tenancy = mockLedgerStore.getTenancy(body.tenancy_id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.archived_at) {
      return mockErrorJson(409, 'conflict', 'Cannot record payment on an archived tenancy.');
    }

    const result = mockLedgerStore.createPayment(tenancy, body);
    if (result.error) {
      return mockErrorJson(result.error.status, result.error.code, result.error.message);
    }

    if (idemKey && result.payment) {
      mockLedgerStore.idempotency.set(idemKey, {
        payloadHash,
        paymentId: result.payment.id,
      });
    }

    return HttpResponse.json(result.payment, { status: 201 });
  }),

  http.get(`${BASE}/payments/:id`, ({ params }) => {
    const id = String(params.id);
    const payment = mockLedgerStore.payments.find((p) => p.id === id);
    if (!payment) {
      return mockErrorJson(404, 'not_found', 'Payment not found.');
    }
    return HttpResponse.json(mockLedgerStore.toPaymentOut(payment));
  }),

  http.patch(`${BASE}/payments/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const payment = mockLedgerStore.payments.find((p) => p.id === id);
    if (!payment) {
      return mockErrorJson(404, 'not_found', 'Payment not found.');
    }
    if (payment.cancelled_at) {
      return mockErrorJson(409, 'conflict', 'Cancelled payment cannot be edited.');
    }

    const body = (await request.json()) as PaymentUpdatePayload;
    const before = {
      amount_paise: payment.amount_paise,
      paid_on: payment.paid_on,
      mode: payment.mode,
      reference: payment.reference,
      notes: payment.notes,
    };

    if (body.amount_paise !== undefined && body.amount_paise !== null) {
      payment.amount_paise = body.amount_paise;
    }
    if (body.paid_on !== undefined && body.paid_on !== null) payment.paid_on = body.paid_on;
    if (body.mode !== undefined && body.mode !== null) payment.mode = body.mode;
    if (body.reference !== undefined) payment.reference = body.reference;
    if (body.notes !== undefined) payment.notes = body.notes;
    if (body.proof_document_id !== undefined) payment.proof_document_id = body.proof_document_id;

    const now = new Date().toISOString();
    payment.is_edited = true;
    payment.last_edited_at = now;
    payment.updated_at = now;

    mockLedgerStore.reallocateAllForTenancy(payment.tenancy_id);
    mockLedgerStore.recordAudit('payment', payment.id, 'update', before, {
      amount_paise: payment.amount_paise,
      paid_on: payment.paid_on,
      mode: payment.mode,
      reference: payment.reference,
      notes: payment.notes,
    });

    return HttpResponse.json(mockLedgerStore.toPaymentOut(payment));
  }),

  http.post(`${BASE}/payments/:id/cancel`, async ({ params, request }) => {
    const id = String(params.id);
    const payment = mockLedgerStore.payments.find((p) => p.id === id);
    if (!payment) {
      return mockErrorJson(404, 'not_found', 'Payment not found.');
    }
    if (payment.cancelled_at) {
      return mockErrorJson(409, 'conflict', 'Payment is already cancelled.');
    }
    const body = (await request.json()) as CancelPaymentValues;
    if (!body.reason?.trim()) {
      return mockErrorJson(422, 'validation_error', 'Cancellation reason is required.');
    }

    const now = new Date().toISOString();
    const before = { cancelled_at: null, cancel_reason: null };
    payment.cancelled_at = now;
    payment.cancel_reason = body.reason.trim();
    payment.is_edited = true;
    payment.last_edited_at = now;
    payment.updated_at = now;

    mockLedgerStore.reallocateAllForTenancy(payment.tenancy_id);
    mockLedgerStore.recordAudit('payment', payment.id, 'cancel', before, {
      cancelled_at: payment.cancelled_at,
      cancel_reason: payment.cancel_reason,
    });

    return HttpResponse.json(mockLedgerStore.toPaymentOut(payment));
  }),
];
