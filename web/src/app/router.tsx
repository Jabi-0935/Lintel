import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { PageSkeleton } from '@/components/Skeletons';
import { AppShell } from './AppShell';
import { GuestRoute, ProtectedRoute } from './RouteGuard';
import { NotFoundPage } from './RoutePlaceholder';

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('@/features/auth/RegisterPage').then((m) => ({ default: m.RegisterPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('@/features/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import('@/features/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const DashboardPage = lazy(() =>
  import('@/features/documents/DashboardWithDocumentsPage').then((m) => ({
    default: m.DashboardWithDocumentsPage,
  }))
);
const MenuPage = lazy(() =>
  import('@/features/menu/MenuPage').then((m) => ({ default: m.MenuPage }))
);
const PropertiesListPage = lazy(() =>
  import('@/features/properties/PropertiesListPage').then((m) => ({
    default: m.PropertiesListPage,
  }))
);
const PropertyDetailPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.PropertyDetailWithDocumentsPage,
  }))
);
const UnitsListPage = lazy(() =>
  import('@/features/units/UnitsListPage').then((m) => ({ default: m.UnitsListPage }))
);
const UnitDetailWithTenanciesPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.UnitDetailWithDocumentsPage,
  }))
);
const TenantsListPage = lazy(() =>
  import('@/features/tenants/TenantsListPage').then((m) => ({ default: m.TenantsListPage }))
);
const TenantDetailPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.TenantDetailWithDocumentsPage,
  }))
);
const CreateTenancyWizard = lazy(() =>
  import('@/features/tenancies/CreateTenancyWizard').then((m) => ({
    default: m.CreateTenancyWizard,
  }))
);
const TenancyDetailWithSettlementPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.TenancyDetailWithDocumentsPage,
  }))
);
const MoveOutWizardPage = lazy(() =>
  import('@/features/moveout/MoveOutWizardPage').then((m) => ({
    default: m.MoveOutWizardPage,
  }))
);
const SettlementSummaryPage = lazy(() =>
  import('@/features/moveout/SettlementSummaryPage').then((m) => ({
    default: m.SettlementSummaryPage,
  }))
);
const TenancyLedgerPage = lazy(() =>
  import('@/features/documents/TenancyLedgerWithDocumentsPage').then((m) => ({
    default: m.TenancyLedgerWithDocumentsPage,
  }))
);
const MoneyTabWithBills = lazy(() =>
  import('@/features/documents/MoneyTabWithDocumentsPage').then((m) => ({
    default: m.MoneyTabWithDocumentsPage,
  }))
);
const BillsListPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.BillsListWithDocumentsPage,
  }))
);
const BillDetailPage = lazy(() =>
  import('@/features/documents/WrappedPages').then((m) => ({
    default: m.BillDetailWithDocumentsPage,
  }))
);
const DocumentsCenterPage = lazy(() =>
  import('@/features/documents/DocumentsCenterPage').then((m) => ({
    default: m.DocumentsCenterPage,
  }))
);

function LazyScreen({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1200px] p-4 lg:p-7">
          <PageSkeleton />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

const router = createBrowserRouter([
  {
    element: <GuestRoute />,
    children: [
      {
        path: '/login',
        element: (
          <LazyScreen>
            <LoginPage />
          </LazyScreen>
        ),
      },
      {
        path: '/register',
        element: (
          <LazyScreen>
            <RegisterPage />
          </LazyScreen>
        ),
      },
      {
        path: '/forgot-password',
        element: (
          <LazyScreen>
            <ForgotPasswordPage />
          </LazyScreen>
        ),
      },
      {
        path: '/reset-password',
        element: (
          <LazyScreen>
            <ResetPasswordPage />
          </LazyScreen>
        ),
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <AppShell />,
        children: [
          {
            path: '/',
            element: (
              <LazyScreen>
                <DashboardPage />
              </LazyScreen>
            ),
          },
          {
            path: '/menu',
            element: (
              <LazyScreen>
                <MenuPage />
              </LazyScreen>
            ),
          },
          // Append-only Wave 2+ routes: replace placeholders or append sub-routes below.
          {
            path: '/properties',
            element: (
              <LazyScreen>
                <PropertiesListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/properties/:id',
            element: (
              <LazyScreen>
                <PropertyDetailPage />
              </LazyScreen>
            ),
          },
          {
            path: '/units',
            element: (
              <LazyScreen>
                <UnitsListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/units/:id',
            element: (
              <LazyScreen>
                <UnitDetailWithTenanciesPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenants',
            element: (
              <LazyScreen>
                <TenantsListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenants/:id',
            element: (
              <LazyScreen>
                <TenantDetailPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/new',
            element: (
              <LazyScreen>
                <CreateTenancyWizard />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id',
            element: (
              <LazyScreen>
                <TenancyDetailWithSettlementPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id/move-out',
            element: (
              <LazyScreen>
                <MoveOutWizardPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id/settlement',
            element: (
              <LazyScreen>
                <SettlementSummaryPage />
              </LazyScreen>
            ),
          },
          {
            path: '/tenancies/:id/ledger',
            element: (
              <LazyScreen>
                <TenancyLedgerPage />
              </LazyScreen>
            ),
          },
          {
            path: '/money',
            element: (
              <LazyScreen>
                <MoneyTabWithBills />
              </LazyScreen>
            ),
          },
          {
            path: '/bills',
            element: (
              <LazyScreen>
                <BillsListPage />
              </LazyScreen>
            ),
          },
          {
            path: '/bills/:id',
            element: (
              <LazyScreen>
                <BillDetailPage />
              </LazyScreen>
            ),
          },
          {
            path: '/documents',
            element: (
              <LazyScreen>
                <DocumentsCenterPage />
              </LazyScreen>
            ),
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
