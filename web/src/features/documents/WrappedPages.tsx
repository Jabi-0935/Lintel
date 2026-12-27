import { useParams } from 'react-router-dom';
import { BillDetailPage } from '@/features/bills/BillDetailPage';
import { BillsListPage } from '@/features/bills/BillsListPage';
import { TenancyDetailWithSettlementPage } from '@/features/deposits/TenancyDetailWithSettlementPage';
import { PropertyDetailPage } from '@/features/properties/PropertyDetailPage';
import { usePropertyQuery } from '@/features/properties/api';
import { UnitDetailWithTenanciesPage } from '@/features/tenancies/UnitDetailWithTenanciesPage';
import { getTenancyTenantName, getTenancyUnitName } from '@/features/tenancies/schemas';
import { TenantDetailPage } from '@/features/tenants/TenantDetailPage';
import { useUnitQuery } from '@/features/units/api';
import { BillDetailDocumentCard, BillDocumentAttachment } from './BillDocumentAttachment';
import { DocumentsSection } from './DocumentsSection';
import { KycChecklistCard } from './KycChecklistCard';
import { PaymentProofAttachment } from './PaymentProofAttachment';

/**
 * Wraps `TenantDetailPage` with Phase 7 `KycChecklistCard` and `DocumentsSection`.
 */
export function TenantDetailWithDocumentsPage() {
  return (
    <TenantDetailPage
      slots={{
        renderDocumentsSlot: (tenant) => (
          <div className="space-y-4">
            <KycChecklistCard tenantId={tenant.id} tenantName={tenant.full_name} />
            <DocumentsSection
              refKind="tenant"
              refId={tenant.id}
              refLabel={tenant.full_name}
              title="Tenant Documents"
            />
          </div>
        ),
      }}
    />
  );
}

/**
 * Wraps `TenancyDetailWithSettlementPage` with Phase 7 `DocumentsSection`
 * while preserving Phase 4 ledger & Phase 6 deposit slots.
 */
export function TenancyDetailWithDocumentsPage() {
  return (
    <TenancyDetailWithSettlementPage
      renderPaymentProofSlot={(ctx) => <PaymentProofAttachment {...ctx} />}
      slots={{
        renderDocumentsSlot: (tenancy) => (
          <DocumentsSection
            refKind="tenancy"
            refId={tenancy.id}
            refLabel={`${getTenancyUnitName(tenancy)} · ${getTenancyTenantName(tenancy)}`}
            title="Agreement & Documents"
            defaultCategory="agreement"
          />
        ),
      }}
    />
  );
}

/**
 * Wraps `BillsListPage` with Phase 7 `BillDocumentAttachment` inside `AddBillSheet`.
 */
export function BillsListWithDocumentsPage() {
  return <BillsListPage renderBillDocumentSlot={(ctx) => <BillDocumentAttachment {...ctx} />} />;
}

/**
 * Wraps `BillDetailPage` with Phase 7 `BillDetailDocumentCard` and `BillDocumentAttachment`.
 */
export function BillDetailWithDocumentsPage() {
  return (
    <BillDetailPage
      renderBillDocumentSlot={(bill) => <BillDetailDocumentCard bill={bill} />}
      renderEditDocumentSlot={(ctx) => <BillDocumentAttachment {...ctx} />}
    />
  );
}

/**
 * Wraps `PropertyDetailPage` with Phase 7 `DocumentsSection` without modifying `properties/`.
 */
export function PropertyDetailWithDocumentsPage() {
  const { id } = useParams<{ id: string }>();
  const propertyQuery = usePropertyQuery(id);
  const property = propertyQuery.data;

  return (
    <>
      <PropertyDetailPage />
      {property && (
        <div className="mx-auto max-w-[1160px] px-4 pb-gutter-xl lg:px-page-margin">
          <DocumentsSection
            refKind="property"
            refId={property.id}
            refLabel={property.name}
            title="Property Documents"
            defaultCategory="other"
          />
        </div>
      )}
    </>
  );
}

/**
 * Wraps `UnitDetailWithTenanciesPage` with Phase 7 `DocumentsSection` without modifying `units/`.
 */
export function UnitDetailWithDocumentsPage() {
  const { id } = useParams<{ id: string }>();
  const unitQuery = useUnitQuery(id);
  const unit = unitQuery.data;

  return (
    <>
      <UnitDetailWithTenanciesPage />
      {unit && (
        <div className="mx-auto max-w-[1160px] px-4 pb-gutter-xl lg:px-page-margin">
          <DocumentsSection
            refKind="unit"
            refId={unit.id}
            refLabel={unit.name}
            title="Flat Documents"
            defaultCategory="photo"
          />
        </div>
      )}
    </>
  );
}
