import { http, HttpResponse } from 'msw';
import { mockLedgerStore } from '@/features/ledger/mockStore';
import { mockErrorJson } from '@/features/properties/mocks';
import { mockTenancyStore } from '@/features/tenants/mocks';
import type { DepositStateRead, DepositUpsertPayload, TenancyWithSettlement } from './schemas';

const BASE = '*/api/v1';

export const depositsHandlers = [
  http.put(`${BASE}/tenancies/:id/deposit`, async ({ params, request }) => {
    const id = String(params.id);
    const tenancy: TenancyWithSettlement | undefined = mockTenancyStore.tenancies.find(
      (t) => t.id === id
    );
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.archived_at) {
      return mockErrorJson(409, 'conflict', 'Cannot modify deposit on an archived tenancy.');
    }
    if (tenancy.settlement) {
      return mockErrorJson(409, 'deposit_already_settled', 'Tenancy has already been settled.');
    }

    const body = (await request.json()) as DepositUpsertPayload;
    if (body.amount_paise < 0) {
      return mockErrorJson(422, 'validation_error', 'Deposit amount cannot be negative.');
    }
    if (body.received_on && body.amount_paise <= 0) {
      return mockErrorJson(
        422,
        'validation_error',
        'amount_paise must be greater than 0 when received_on is set.'
      );
    }

    const before = tenancy.deposit ? { ...tenancy.deposit } : null;
    const now = new Date().toISOString();
    tenancy.deposit = {
      amount_paise: body.amount_paise,
      received_on: body.received_on ?? null,
      mode: body.mode ?? null,
      notes: body.notes ?? null,
    };
    tenancy.is_edited = true;
    tenancy.last_edited_at = now;
    tenancy.updated_at = now;

    mockLedgerStore.auditLogs.unshift({
      id: mockLedgerStore.nextId('aud'),
      owner_id: tenancy.owner_id,
      actor_id: tenancy.owner_id,
      entity_type: 'tenancy',
      entity_id: tenancy.id,
      action: before ? 'update' : 'create',
      before,
      after: { ...tenancy.deposit },
      at: now,
      request_id: `req_mock_${mockLedgerStore.seq}`,
    });

    const response: DepositStateRead = {
      tenancy_id: tenancy.id,
      amount_paise: tenancy.deposit.amount_paise,
      received_on: tenancy.deposit.received_on ?? null,
      mode: tenancy.deposit.mode ?? null,
      notes: tenancy.deposit.notes ?? null,
      status: tenancy.deposit.received_on ? 'received' : 'expected',
      is_edited: Boolean(tenancy.is_edited),
      last_edited_at: tenancy.last_edited_at ?? null,
      updated_at: tenancy.updated_at,
    };

    return HttpResponse.json(response);
  }),
];
